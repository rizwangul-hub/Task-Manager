import {
  Notification,
  NOTIFICATION_TYPES,
  NOTIFICATION_CHANNELS,
  EMAIL_DELIVERY_STATUSES
} from '../models/notification.model.js';
import { NotificationOutbox, OUTBOX_STATUSES } from '../models/notificationOutbox.model.js';
import { User } from '../models/user.model.js';
import {
  emailService,
  resolveEmailRecipient,
  sendTaskNotificationEmail
} from './email.service.js';
import { socketService } from './socket.service.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { TASK_STATUSES } from '../models/task.model.js';
import { statusLabel } from '../models/taskStatus.model.js';
import { alertAddress, loginForContact, loginsAt } from './loginMatch.service.js';
import { Contact } from '../models/contact.model.js';
import { formatDay } from '../utils/day.js';
import { findMentions } from '../utils/mentions.js';
import { loginOfContact } from './access.service.js';
import { isAlertAllowed } from './alertPreferences.js';

const idOf = (value) => (value?._id || value)?.toString() || '';
export const taskUrl = (task, tab) => `${env.FRONTEND_URL}/all-tasks?task=${idOf(task)}${tab ? `&tab=${tab}` : ''}`;

/** Logins that follow a task: its assignees, and the login of the assigned contact. */
const responsibleUsers = async (task) => {
  const ids = new Set((task.assignees || []).map(idOf));
  if (task.assignedContact) {
    try {
      const login = await loginOfContact(task.assignedContact);
      if (login) ids.add(login);
    } catch (error) {
      logger.error('Could not find the login of the assigned contact:', error);
    }
  }
  return ids;
};

// The same email for several people who share a mailbox goes there once
const sharedMails = new Map();
const COPY_WINDOW = 60 * 1000;
const isCopyForSharedMailbox = (recipient, { subject, text }) => {
  const now = Date.now();
  for (const [key, { at }] of sharedMails) if (now - at > COPY_WINDOW) sharedMails.delete(key);
  const key = [alertAddress(recipient), subject, text].join('\n');
  const first = sharedMails.get(key);
  if (!first) sharedMails.set(key, { at: now, to: idOf(recipient) });
  return Boolean(first && first.to !== idOf(recipient));
};

const deliverEmail = (outboxEntry, notificationId) => {
  setImmediate(() => {
    void (async () => {
      try {
        const result = await emailService.sendEmail({
          to: outboxEntry.recipientEmail,
          subject: outboxEntry.subject,
          html: outboxEntry.htmlContent,
          text: outboxEntry.textContent
        });

        if (result.success) {
          outboxEntry.status = OUTBOX_STATUSES.SENT;
          outboxEntry.lastError = null;
          outboxEntry.attempts += 1;
          await outboxEntry.save();
          if (notificationId) {
            await Notification.updateOne(
              { _id: notificationId },
              { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.SENT } }
            );
          }
          return;
        }

        outboxEntry.status = OUTBOX_STATUSES.FAILED;
        outboxEntry.lastError = 'SMTP is not configured';
        outboxEntry.nextRetryAt = new Date(Date.now() + 5 * 60 * 1000);
        outboxEntry.attempts += 1;
        await outboxEntry.save();
        if (notificationId) {
          await Notification.updateOne(
            { _id: notificationId },
            { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.FAILED } }
          );
        }
      } catch (error) {
        logger.error('Asynchronous email notification delivery failed:', error);
        try {
          outboxEntry.status = OUTBOX_STATUSES.FAILED;
          outboxEntry.lastError = error.message || 'SMTP delivery failure';
          outboxEntry.nextRetryAt = new Date(Date.now() + 5 * 60 * 1000);
          outboxEntry.attempts += 1;
          await outboxEntry.save();
          if (notificationId) {
            await Notification.updateOne(
              { _id: notificationId },
              { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.FAILED } }
            );
          }
        } catch (persistenceError) {
          logger.error('Failed to persist asynchronous email delivery failure:', persistenceError);
        }
      }
    })().catch((error) => {
      logger.error('Unhandled asynchronous email delivery error:', error);
    });
  });
};

export const notificationService = {
  /**
   * Persist a notification, emit in-app events, and queue email without awaiting SMTP.
   */
  createAndSendNotification: async ({
    recipientId,
    type,
    title,
    message,
    taskId = null,
    projectId = null,
    dedupKey = null,
    metadata = {},
    emailTemplate = null,
    channel = NOTIFICATION_CHANNELS.BOTH
  }) => {
    if (!recipientId) return null;

    try {
      const recipient = await User.findById(recipientId);
      if (!recipient || !recipient.isActive) {
        return null; // Skip non-existent or deactivated users
      }

      const requestedChannel = Object.values(NOTIFICATION_CHANNELS).includes(channel)
        ? channel
        : NOTIFICATION_CHANNELS.BOTH;
      const wantsInApp = requestedChannel !== NOTIFICATION_CHANNELS.EMAIL;
      const wantsEmail = requestedChannel !== NOTIFICATION_CHANNELS.IN_APP;
      const allowInApp = wantsInApp && isAlertAllowed(recipient, type);
      const shouldSendEmail =
        wantsEmail &&
        isAlertAllowed(recipient, type, 'email') &&
        Boolean(recipient.email && emailTemplate);

      if (!allowInApp && !shouldSendEmail) return null;

      if (dedupKey) {
        const existing = await Notification.findOne({
          recipient: recipient._id,
          dedupKey
        });
        if (existing) {
          logger.info(`Notification duplicate suppressed: ${dedupKey}`);
          return existing;
        }
      }

      let createdNotification;
      try {
        createdNotification = await Notification.create({
          recipient: recipient._id,
          type,
          title,
          message,
          task: taskId,
          project: projectId,
          channel: allowInApp && shouldSendEmail
            ? NOTIFICATION_CHANNELS.BOTH
            : allowInApp
              ? NOTIFICATION_CHANNELS.IN_APP
              : NOTIFICATION_CHANNELS.EMAIL,
          emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.PENDING,
          dedupKey,
          metadata
        });
      } catch (error) {
        if (error.code === 11000 && dedupKey) {
          logger.info(`Notification race condition duplicate caught: ${dedupKey}`);
          return Notification.findOne({ recipient: recipient._id, dedupKey });
        }
        throw error;
      }

      if (allowInApp) {
        socketService.emitNotification(recipient._id.toString(), createdNotification.toJSON());
      }

      if (shouldSendEmail && !isCopyForSharedMailbox(recipient, emailTemplate)) {
        try {
          const outboxEntry = await NotificationOutbox.create({
            recipient: recipient._id,
            notification: createdNotification._id,
            recipientEmail: resolveEmailRecipient(alertAddress(recipient)),
            recipientName: recipient.name,
            notificationType: type,
            channel: 'email',
            subject: emailTemplate.subject,
            htmlContent: emailTemplate.html,
            textContent: emailTemplate.text,
            inAppPayload: { title, message, taskId, projectId },
            status: OUTBOX_STATUSES.PENDING,
            dedupKey: dedupKey ? `outbox-${dedupKey}` : null
          });
          deliverEmail(outboxEntry, createdNotification._id);
        } catch (error) {
          logger.error('Failed to stage notification email:', error);
          createdNotification.emailDeliveryStatus = EMAIL_DELIVERY_STATUSES.FAILED;
          await createdNotification.save();
        }
      }

      return createdNotification;
    } catch (error) {
      logger.error('[NOTIFICATION_SERVICE_ERROR] Error dispatching notification:', error);
      return null;
    }
  },

  dispatch: async (options) => notificationService.createAndSendNotification(options),

  /**
   * Trigger: Task Assigned / Reassigned
   */
  notifyTaskAssigned: async (task, assigner, newAssigneeIds = []) => {
    if (!task || !newAssigneeIds.length) return;

    const actionUrl = taskUrl(task);
    const projectName = task.project?.name || 'Project';
    const recipientsToNotify = newAssigneeIds.filter(
      (assigneeId) => assigneeId.toString() !== assigner?._id?.toString()
    );
    const contactEmail = task.assignedContact?.email?.toLowerCase() || '';
    const emailOf = (assigneeId) => (task.assignees || [])
      .find((assignee) => (assignee._id || assignee).toString() === assigneeId.toString())
      ?.email?.toLowerCase();

    for (const assigneeId of recipientsToNotify) {

      const dedupKey = `assign-${task._id}-${assigneeId}-${Date.now()}`;
      const emailTemplate = emailService.templates.taskAssigned({
        taskTitle: task.title,
        taskKey: task.taskKey,
        projectName,
        groupName: task.groupTitle || task.groupName || '',
        assignerName: assigner?.name || 'A team manager',
        dueDate: task.dueDate ? formatDay(task.dueDate) : 'None',
        priority: task.priority,
        actionUrl
      });

      await notificationService.dispatch({
        recipientId: assigneeId,
        type: NOTIFICATION_TYPES.TASK_ASSIGNED,
        title: `${assigner?.name || 'A manager'} assigned you a task`,
        message: task.title,
        taskId: task._id,
        projectId: task.project?._id || task.project,
        dedupKey,
        metadata: { assignerId: assigner?._id, actorName: assigner?.name },
        emailTemplate,
        // The assigned contact is emailed separately; do not email the same person twice.
        channel: contactEmail && emailOf(assigneeId) === contactEmail
          ? NOTIFICATION_CHANNELS.IN_APP
          : NOTIFICATION_CHANNELS.BOTH
      });
    }


  },

  /** Bell for an assigned contact who also has a login. Their email is sent by the contact email service. */
  notifyContactLogin: async (task, contact, actor) => {
    if (!contact?.email) return;
    try {
      const user = loginForContact(contact, await loginsAt(contact.email));
      if (!user || idOf(user) === idOf(actor) || (task.assignees || []).some((assignee) => idOf(assignee) === idOf(user))) return;
      await notificationService.dispatch({
        recipientId: user._id,
        type: NOTIFICATION_TYPES.TASK_ASSIGNED,
        title: actor?.name ? `${actor.name} assigned you a task` : 'You have a new task',
        message: task.title,
        taskId: task._id,
        projectId: task.project?._id || task.project,
        dedupKey: `contact-assign-${task._id}-${task.contactAssignmentId || Date.now()}-${user._id}`,
        metadata: { actorName: actor?.name },
        channel: NOTIFICATION_CHANNELS.IN_APP
      });
    } catch (error) {
      logger.error('Could not send the bell alert for an assigned contact:', error);
    }
  },

  /**
   * Trigger: User Unassigned from Task
   */
  notifyTaskUnassigned: async (task, assigner, removedAssigneeIds = []) => {
    if (!task || !removedAssigneeIds.length) return;

    for (const removedId of removedAssigneeIds) {
      if (removedId.toString() === assigner?._id?.toString()) continue;

      const dedupKey = `unassign-${task._id}-${removedId}-${Date.now()}`;
      await notificationService.dispatch({
        recipientId: removedId,
        type: NOTIFICATION_TYPES.TASK_UNASSIGNED,
        title: `${assigner?.name || 'A manager'} removed you from a task`,
        message: task.title,
        metadata: { actorName: assigner?.name },
        taskId: task._id,
        projectId: task.project?._id || task.project,
        dedupKey
      });
    }
  },

  /**
   * Trigger: Task Status Changed (Completed, In Review, Reopened)
   */
  notifyTaskStatusChanged: async (task, actor, previousStatus, newStatus) => {
    if (!task || previousStatus === newStatus) return;

    const recipients = await responsibleUsers(task);
    recipients.add(idOf(task.creator));
    if ([TASK_STATUSES.DONE, TASK_STATUSES.IN_REVIEW].includes(newStatus)) recipients.add(idOf(task.project?.manager));
    recipients.delete(idOf(actor));
    recipients.delete('');

    const actionUrl = taskUrl(task);
    const projectName = task.project?.name || 'Project';

    for (const recipientId of recipients) {
      const dedupKey = `status-${task._id}-${newStatus}-${Date.now()}`;
      const emailTemplate = emailService.templates.statusChanged({
        taskTitle: task.title,
        taskKey: task.taskKey,
        projectName,
        changerName: actor?.name || 'A team member',
        previousStatus: statusLabel(previousStatus),
        newStatus: statusLabel(newStatus),
        actionUrl
      });

      await notificationService.dispatch({
        recipientId,
        type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
        title: `${actor?.name || 'A teammate'} moved a task to ${statusLabel(newStatus)}`,
        message: task.title,
        taskId: task._id,
        projectId: task.project?._id || task.project,
        dedupKey,
        metadata: { previousStatus, newStatus, actorName: actor?.name },
        emailTemplate
      });
    }
  },

  /**
   * Trigger: Task Due Date Changed
   */
  notifyTaskDueDateChanged: async (task, actor, newDueDate) => {
    if (!task) return;
    const dueDate = newDueDate ? formatDay(newDueDate) : null;
    const recipients = await responsibleUsers(task);
    recipients.delete(idOf(actor));

    for (const recipientId of recipients) {
      await notificationService.dispatch({
        recipientId,
        type: NOTIFICATION_TYPES.TASK_DUE_DATE_CHANGED,
        title: dueDate ? `${actor?.name || 'A teammate'} moved a due date to ${dueDate}` : `${actor?.name || 'A teammate'} removed a due date`,
        message: task.title,
        taskId: task._id,
        projectId: task.project?._id || task.project,
        dedupKey: `due-${task._id}-${Date.now()}-${recipientId}`,
        metadata: { actorName: actor?.name },
        emailTemplate: emailService.templates.dueDateChanged({
          taskTitle: task.title, taskKey: task.taskKey, changerName: actor?.name || 'A teammate', dueDate, actionUrl: taskUrl(task)
        })
      });
    }
  },

  /**
   * Trigger: Comment Added. People named with @ get a mention, the rest of the task a comment alert.
   * Returns who was named and whether they could be told.
   */
  notifyTaskComment: async (task, commenter, commentContent, repliedTo = null) => {
    if (!task || !commentContent) return [];
    const commenterId = idOf(commenter);
    const commenterName = commenter?.name || 'A teammate';
    const snippet = commentContent.trim().substring(0, 500);

    let mentioned = [];
    if (commentContent.includes('@')) {
      const [users, contacts] = await Promise.all([
        User.find({ isActive: true }).select('name email alertEmail').lean(),
        Contact.find({ isActive: true }).select('fullName email user').lean()
      ]);
      const contactPeople = contacts.map((contact) => ({ ...contact, name: contact.fullName, isContact: true }));
      mentioned = findMentions(commentContent, [...users, ...contactPeople]).slice(0, 20);
      // A contact with a login is told through the login, so nobody hears twice
      mentioned = mentioned.map((person) => (person.isContact && loginForContact(person, users)) || person);
      mentioned = [...new Map(mentioned.map((person) => [idOf(person), person])).values()]
        .filter((person) => idOf(person) !== commenterId);
    }
    const mentionedIds = new Set(mentioned.map(idOf));

    const recipients = await responsibleUsers(task);
    recipients.add(idOf(task.creator));
    recipients.add(idOf(repliedTo));
    for (const id of [commenterId, '', ...mentionedIds]) recipients.delete(id);

    const details = {
      taskTitle: task.title,
      taskKey: task.taskKey,
      commenterName,
      commentSnippet: snippet
    };
    const actionUrl = taskUrl(task, 'comments');
    const send = (recipientId, type, title, emailTemplate) => notificationService.dispatch({
      recipientId,
      type,
      title,
      message: `${task.title}: "${snippet.substring(0, 160)}"`,
      taskId: task._id,
      projectId: task.project?._id || task.project,
      dedupKey: `comment-${task._id}-${Date.now()}-${recipientId}`,
      metadata: { actorName: commenter?.name },
      emailTemplate
    });

    for (const person of mentioned.filter(({ isContact }) => !isContact)) {
      await send(person._id, NOTIFICATION_TYPES.TASK_MENTION, `${commenterName} mentioned you`,
        emailService.templates.mentioned({ ...details, actionUrl }));
    }
    for (const person of mentioned.filter(({ isContact, email }) => isContact && email)) {
      void emailService.sendEmail({ to: person.email, ...emailService.templates.mentioned(details) })
        .catch((error) => logger.error('Mention email to a contact failed:', error));
    }
    for (const recipientId of recipients) {
      await send(recipientId, NOTIFICATION_TYPES.TASK_COMMENT_ADDED, `${commenterName} commented`,
        emailService.templates.commentAdded({ ...details, actionUrl }));
    }
    return mentioned.map(({ name, email, isContact }) => ({ name, told: !isContact || Boolean(email) }));
  },

  /**
   * Trigger: Project Member Added
   */
  notifyProjectMemberAdded: async (project, actor, newMemberIds = []) => {
    if (!project || !newMemberIds.length) return;

    for (const memberId of newMemberIds) {
      if (memberId.toString() === actor?._id?.toString()) continue;

      await notificationService.dispatch({
        recipientId: memberId,
        type: NOTIFICATION_TYPES.PROJECT_MEMBER_ADDED,
        title: `Added to project: ${project.name}`,
        message: `You were added as a team member to project "${project.name}" (${project.projectKey}).`,
        projectId: project._id,
        dedupKey: `proj-member-${project._id}-${memberId}`
      });
    }
  }
};

export default notificationService;
