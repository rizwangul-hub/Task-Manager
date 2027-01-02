import cron from 'node-cron';
import { Task, REMINDER_DAYS, TASK_STATUSES } from '../models/task.model.js';
import { NotificationOutbox, OUTBOX_STATUSES } from '../models/notificationOutbox.model.js';
import { Notification, NOTIFICATION_TYPES, EMAIL_DELIVERY_STATUSES } from '../models/notification.model.js';
import { emailService } from './email.service.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { taskAssignmentNotificationService } from './taskAssignmentNotification.service.js';
import { taskAssignmentEmailService } from './taskAssignmentEmail.service.js';
import { runDateAutomations, runOverdueAutomations } from './automation.service.js';
import { runRepeatSchedules } from './repeat.service.js';
import { runDateAlerts } from './dateAlert.service.js';
import { runUpdateReminders } from './updateReminder.service.js';
import { whatsappReminderService } from './whatsappReminder.service.js';
import { formatDay, startOfDay } from '../utils/day.js';
import { isAlertAllowed } from './alertPreferences.js';
import { notificationService, taskUrl } from './notification.service.js';
import { User } from '../models/user.model.js';
import { alertAddress, loginForContact } from './loginMatch.service.js';

let cronTask = null;
let taskWhatsAppOutboxTimer = null;
let updateReminderTimer = null;

const DAY = 24 * 60 * 60 * 1000;

/** Tasks whose own reminder day has come and whose due day has not passed. */
const reminderDue = (now) => {
  const today = startOfDay(now);
  return {
    dueDate: { $gte: today },
    $or: REMINDER_DAYS.filter((days) => days >= 0).map((days) => ({
      // Tasks from before this setting have no value and keep the standard one day
      reminderDays: days === 1 ? { $in: [1, null] } : days,
      dueDate: { $lt: new Date(today.getTime() + (days + 1) * DAY) }
    }))
  };
};

const lower = (email) => email?.trim().toLowerCase() || '';

/** Bell alerts for due tasks: the people doing the task, or its creator when none of them has a login. */
async function sendDueBells(tasks, users, { type, prefix, title }) {
  const alerts = tasks.flatMap((task) => {
    const contactUser = loginForContact(task.assignedContact, users)?._id.toString();
    const people = new Set([...(task.assignees || []).map((user) => (user._id || user).toString()), ...(contactUser ? [contactUser] : [])]);
    if (!people.size && task.creator) people.add((task.creator._id || task.creator).toString());
    const day = new Date(task.dueDate).toISOString().slice(0, 10);
    return [...people].map((recipientId) => ({ task, recipientId, dedupKey: `${prefix}-${task._id}-${recipientId}-${day}${prefix === 'deadline-near' ? `-${task.reminderDays ?? 1}` : ''}` }));
  });
  if (!alerts.length) return 0;
  const sent = await Notification.find({ dedupKey: { $in: alerts.map(({ dedupKey }) => dedupKey) } }).select('dedupKey').lean();
  const known = new Set(sent.map(({ dedupKey }) => dedupKey));
  let count = 0;
  for (const { task, recipientId, dedupKey } of alerts.filter((alert) => !known.has(alert.dedupKey))) {
    // The email reminder is sent by checkDeadlinesAndOverdue
    if (await notificationService.dispatch({
      recipientId,
      type,
      title: title(formatDay(task.dueDate)),
      message: task.title,
      taskId: task._id,
      projectId: task.project?._id || task.project,
      dedupKey,
      channel: 'IN_APP'
    })) count++;
  }
  return count;
}

export async function checkDeadlinesAndOverdue() {
  const now = new Date();
  const adminEmail = process.env.INITIAL_ADMIN_EMAIL || env.EMAIL.emailUser;
  let sentCount = 0;
  let mutedEmails = null;
  let logins = [];
  let mutedIds = null;

  for (const [alertType, query, isOverdue] of [
    [
      'deadlineAlertSent',
      {
        ...reminderDue(now),
        deadlineAlertSent: { $ne: true }
      },
      false
    ],
    [
      'overdueAlertSent',
      {
        dueDate: { $lt: startOfDay(now) },
        overdueAlertSent: { $ne: true },
        quietOverdue: { $ne: true }
      },
      true
    ]
  ]) {
    const tasks = await Task.find({
      ...query,
      isArchived: false,
      status: { $nin: [TASK_STATUSES.DONE, 'Completed'] }
    })
      .select('+alertEmailsSentTo')
      .populate('assignees', 'name email alertEmail isActive whatsappNumber')
      .populate('assignedContact', 'fullName email isActive whatsappNumber user')
      .populate('creator', 'name email alertEmail isActive whatsappNumber')
      .populate('project', 'name')
      .limit(500);

    if (tasks.length && !mutedEmails) {
      logins = await User.find({}).select('name email alertEmail isActive notificationPreferences').lean();
      const muted = logins.filter((user) => !isAlertAllowed(user, NOTIFICATION_TYPES.TASK_OVERDUE, 'email'));
      mutedIds = new Set(muted.map(({ _id }) => String(_id)));
      // A shared address is only quiet when everyone who uses it wants that
      const wanted = new Set(logins.filter((user) => user.isActive !== false && !mutedIds.has(String(user._id))).map(alertAddress));
      mutedEmails = new Set(muted.map(alertAddress).filter((email) => !wanted.has(email)));
    }

    // The same people also get it on WhatsApp, unless they switched these emails off
    const isMuted = (person, login) => person?.isActive === false || mutedIds.has(String(login?._id));
    await whatsappReminderService.collect(tasks.map((task) => ({
      key: `${alertType}-${task._id}-${new Date(task.dueDate).toISOString().slice(0, 10)}-${isOverdue ? '' : task.reminderDays ?? 1}`,
      text: `${isOverdue ? 'Overdue since' : 'Due'} ${formatDay(task.dueDate)}: ${task.title}${task.project?.name ? ` (${task.project.name})` : ''}`,
      users: [...(task.assignees || []), task.creator].filter((user) => user?._id && !isMuted(user, user)),
      contact: isMuted(task.assignedContact, loginForContact(task.assignedContact, logins)) ? null : task.assignedContact
    })));

    for (const task of tasks) {
      const contact = task.assignedContact?.isActive ? task.assignedContact : null;
      const contactEmail = contact?.email?.trim().toLowerCase();
      const recipients = [...new Set([
        contactEmail,
        ...(task.assignees || []).filter((assignee) => assignee.isActive !== false).map(alertAddress),
        alertAddress(task.creator),
        adminEmail,
        env.EMAIL?.emailUser
      ].map((email) => email?.trim().toLowerCase()).filter(Boolean))];

      if (!recipients.length) {
        logger.warn(`[SCHEDULER] No email recipient available for ${alertType} task ${task.taskKey}.`);
        continue;
      }

      const details = {
        taskTitle: task.title,
        taskKey: task.taskKey,
        projectName: task.project?.name || '',
        dueDate: formatDay(task.dueDate),
        isOverdue
      };
      const alreadyTold = new Set(task.alertEmailsSentTo || []);
      const told = [];
      let allEmailsSent = true;

      for (const recipient of recipients) {
        const mark = `${alertType}:${recipient}`;
        if (alreadyTold.has(mark) || mutedEmails.has(recipient)) continue;
        // Contacts have no login, so their email carries no link to the app
        const template = recipient === contactEmail
          ? emailService.templates.contactDueReminder({ ...details, contactName: contact.fullName })
          : emailService.templates.dueReminder({
              ...details,
              projectName: details.projectName || 'Project',
              actionUrl: taskUrl(task)
            });
        try {
          const result = await emailService.sendEmail({ to: recipient, ...template });
          if (result.success) {
            sentCount++;
            told.push(mark);
          } else {
            allEmailsSent = false;
            logger.warn(`[SCHEDULER] ${alertType} email was not sent for task ${task.taskKey}: ${result.reason || 'unknown reason'}.`);
          }
        } catch (error) {
          allEmailsSent = false;
          logger.error(`[SCHEDULER] ${alertType} email failed for task ${task.taskKey}: ${error.message}`);
        }
      }

      // Remember who was told, so a retry only goes to the addresses that failed
      if (told.length || allEmailsSent) {
        await Task.updateOne(
          { _id: task._id, dueDate: task.dueDate },
          {
            $addToSet: { alertEmailsSentTo: { $each: told } },
            ...(allEmailsSent ? { $set: { [alertType]: true } } : {})
          }
        );
      }
    }
  }

  return { sentCount };
}

export const schedulerService = {
  /**
   * Run one pass of upcoming due date reminders and overdue alerts
   */
  runDueRemindersCheck: async () => {
    logger.info('[SCHEDULER] Checking for upcoming deadlines and overdue tasks...');
    const now = new Date();

    let processedCount = 0;

    try {
      const emailAlerts = await checkDeadlinesAndOverdue();

      // 1. Process Overdue Tasks: dueDate before today, status != Done, isArchived != true
      const overdueTasks = await Task.find({
        isArchived: false,
        status: { $ne: TASK_STATUSES.DONE },
        dueDate: { $ne: null, $lt: startOfDay(now) },
        quietOverdue: { $ne: true }
      })
        .populate('assignedContact', 'fullName email user')
        .sort({ dueDate: -1 })
        .limit(500);

      // 2. Process one-time 24-hour warnings for tasks not previously reminded.
      const upcomingTasks = await Task.find({
        isArchived: false,
        reminderSent: false,
        status: { $ne: TASK_STATUSES.DONE },
        ...reminderDue(now)
      })
        .populate('assignedContact', 'fullName email user')
        .limit(500);

      if (overdueTasks.length || upcomingTasks.length) {
        const users = await User.find({ isActive: true }).select('name email alertEmail').lean();
        processedCount += await sendDueBells(overdueTasks, users, {
          type: NOTIFICATION_TYPES.TASK_OVERDUE, prefix: 'overdue', title: (day) => `Overdue since ${day}`
        });
        processedCount += await sendDueBells(upcomingTasks, users, {
          type: NOTIFICATION_TYPES.DEADLINE_NEAR, prefix: 'deadline-near', title: (day) => `Due soon: ${day}`
        });
        await Task.updateMany({ _id: { $in: upcomingTasks.map(({ _id }) => _id) } }, { $set: { reminderSent: true } });
      }

      logger.info(`[SCHEDULER] Deadline check completed. Dispatched ${processedCount} in-app alerts and sent ${emailAlerts.sentCount} email alert(s).`);
      return { success: true, processedCount, emailAlertsSent: emailAlerts.sentCount };
    } catch (error) {
      logger.error('[SCHEDULER_ERROR] Failed during due reminders check:', error);
      return { success: false, error: error.message };
    }
  },

  /**
   * Process pending outbox retries for failed email notifications
   */
  processOutboxRetries: async () => {
    if (!emailService.isConfigured()) return { processed: 0 };

    try {
      const now = new Date();
      const suppressedWhatsAppJobs = await NotificationOutbox.updateMany(
        {
          notificationType: NOTIFICATION_TYPES.WHATSAPP_TASK_CREATED,
          channel: 'email',
          status: { $in: [OUTBOX_STATUSES.PENDING, OUTBOX_STATUSES.FAILED] }
        },
        {
          $set: {
            status: OUTBOX_STATUSES.FAILED,
            attempts: 3,
            lastError: 'WhatsApp task-creation email notifications are disabled.'
          }
        }
      );
      if (suppressedWhatsAppJobs.modifiedCount) {
        logger.info(`[SCHEDULER] Suppressed ${suppressedWhatsAppJobs.modifiedCount} queued WhatsApp task-creation email(s).`);
      }

      const failedJobs = await NotificationOutbox.find({
        status: { $in: [OUTBOX_STATUSES.PENDING, OUTBOX_STATUSES.FAILED] },
        channel: 'email',
        attempts: { $lt: 3 },
        nextRetryAt: { $lte: now }
      }).limit(20);

      let processed = 0;

      for (const job of failedJobs) {
        job.attempts += 1;
        try {
          const result = await emailService.sendEmail({
            to: job.recipientEmail,
            subject: job.subject,
            html: job.htmlContent,
            text: job.textContent
          });

          if (result.success) {
            job.status = OUTBOX_STATUSES.SENT;
            job.lastError = null;
            if (job.notification) {
              await Notification.updateOne(
                { _id: job.notification },
                { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.SENT } }
              );
            }
          } else {
            job.status = OUTBOX_STATUSES.FAILED;
            job.lastError = 'SMTP is not configured';
            job.nextRetryAt = new Date(Date.now() + 15 * 60 * 1000);
            if (job.notification) {
              await Notification.updateOne(
                { _id: job.notification },
                { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.FAILED } }
              );
            }
          }
        } catch (err) {
          job.status = OUTBOX_STATUSES.FAILED;
          job.lastError = err.message || 'Retry delivery failed';
          job.nextRetryAt = new Date(Date.now() + 15 * 60 * 1000);
          if (job.notification) {
            await Notification.updateOne(
              { _id: job.notification },
              { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.FAILED } }
            );
          }
        }
        await job.save();
        processed++;
      }

      return { processed };
    } catch (err) {
      logger.error('[SCHEDULER_ERROR] Outbox retry failure:', err);
      return { processed: 0, error: err.message };
    }
  },

  /**
   * Start recurring background worker
    */
   startScheduler: () => {
     if (!taskWhatsAppOutboxTimer) {
       const processTaskWhatsAppOutbox = () => {
        void taskAssignmentNotificationService.processPending().catch((error) => {
          logger.error('[WA_OUTBOX] Pending assignment notification processing failed:', error);
        });
        void taskAssignmentEmailService.processPending().catch((error) => {
          logger.error('[EMAIL_OUTBOX] Pending assignment email processing failed:', error);
        });
      };
      processTaskWhatsAppOutbox();
      taskWhatsAppOutboxTimer = setInterval(processTaskWhatsAppOutbox, 30 * 1000);
      taskWhatsAppOutboxTimer.unref?.();
    }

    if (!env.SCHEDULER.enabled) {
      logger.info('[SCHEDULER] Background worker disabled via ENABLE_SCHEDULER=false.');
      return;
    }

    if (cronTask) {
      logger.warn('[SCHEDULER] Background scheduler is already running. Skipping redundant start.');
      return;
    }

    const cronExpr = env.SCHEDULER.cronExpr || '0 * * * *';
    logger.info(`[SCHEDULER] Starting background scheduler with schedule: "${cronExpr}"`);

    // Run an initial pass right away on startup so pending deadlines are handled immediately
    const firstCheck = schedulerService.runDueRemindersCheck().catch((err) => {
      logger.error('[SCHEDULER] Initial due reminders check failed:', err);
    });

    const createRepeatingTasks = () => runRepeatSchedules()
      .catch((error) => logger.error('[REPEAT] Repeating tasks check failed:', error));
    void createRepeatingTasks();

    const sendDateAlerts = () => runDateAlerts()
      .catch((error) => logger.error('[DATE_ALERT] Date alerts check failed:', error));
    void Promise.all([firstCheck, sendDateAlerts()]).then(() => whatsappReminderService.deliver());

    const sendUpdateReminders = () => runUpdateReminders()
      .catch((error) => logger.error('[UPDATE_REMINDER] Check failed:', error));
    void sendUpdateReminders();
    updateReminderTimer = setInterval(sendUpdateReminders, 60 * 1000);
    updateReminderTimer.unref?.();

    cronTask = cron.schedule(
      cronExpr,
      async () => {
        await schedulerService.runDueRemindersCheck();
        await schedulerService.processOutboxRetries();
        await runOverdueAutomations().catch((error) => logger.error('[AUTOMATION] Overdue check failed:', error));
        await runDateAutomations().catch((error) => logger.error('[AUTOMATION] Date check failed:', error));
        await createRepeatingTasks();
        await sendDateAlerts();
        await whatsappReminderService.deliver();
      },
      {
        timezone: env.SCHEDULER.timezone || 'UTC'
      }
    );
  },

  /**
   * Check if background worker is currently active
   */
  isRunning: () => Boolean(cronTask),

  /**
   * Stop background scheduler
    */
   stopScheduler: () => {
     if (taskWhatsAppOutboxTimer) {
      clearInterval(taskWhatsAppOutboxTimer);
      taskWhatsAppOutboxTimer = null;
    }
    clearInterval(updateReminderTimer);
    updateReminderTimer = null;
    if (cronTask) {
      cronTask.stop();
      cronTask = null;
      logger.info('[SCHEDULER] Background scheduler stopped.');
    }
  }
};

export default schedulerService;
