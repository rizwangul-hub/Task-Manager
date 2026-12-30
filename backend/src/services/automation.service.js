import mongoose from 'mongoose';
import { Automation, AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS } from '../models/automation.model.js';
import { Contact } from '../models/contact.model.js';
import { Project } from '../models/project.model.js';
import { Task, TASK_PRIORITIES, TASK_STATUSES } from '../models/task.model.js';
import { isTaskStatus, statusLabel } from '../models/taskStatus.model.js';
import { TaskEvent, TASK_EVENT_ACTIONS } from '../models/taskEvent.model.js';
import { notifyAssignedContact } from './assignmentNotifier.service.js';
import { emailService } from './email.service.js';
import { createWithTaskKey } from './taskKey.service.js';
import { sendWhatsAppTaskNotification } from './whatsappService.js';
import { logger } from '../utils/logger.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIONS = 5;

const idOf = (value) => (value?._id || value)?.toString() || '';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Returns an error message, or null when the rule is complete and valid. */
export const validateAutomation = ({ name, trigger, actions }) => {
  if (typeof name !== 'string' || !name.trim()) return 'Give the automation a name.';
  if (!Object.values(AUTOMATION_TRIGGERS).includes(trigger?.type)) return 'Choose when the automation should run.';
  if (trigger.type === AUTOMATION_TRIGGERS.STATUS_CHANGED && trigger.value &&
      !isTaskStatus(trigger.value)) return 'Choose a valid status for the trigger.';
  if (!Array.isArray(actions) || actions.length === 0) return 'Add at least one action.';
  if (actions.length > MAX_ACTIONS) return `An automation can have up to ${MAX_ACTIONS} actions.`;
  for (const action of actions) {
    const value = typeof action?.value === 'string' ? action.value.trim() : '';
    switch (action?.type) {
      case AUTOMATION_ACTIONS.SET_STATUS:
        if (!isTaskStatus(value)) return 'Choose a valid status to set.';
        break;
      case AUTOMATION_ACTIONS.SET_PRIORITY:
        if (!Object.values(TASK_PRIORITIES).includes(value)) return 'Choose a valid priority to set.';
        break;
      case AUTOMATION_ACTIONS.SET_DUE_IN_DAYS:
        if (!/^\d{1,3}$/.test(value)) return 'Enter the number of days as a whole number.';
        break;
      case AUTOMATION_ACTIONS.ASSIGN_CONTACT:
      case AUTOMATION_ACTIONS.NOTIFY_CONTACT:
        if (!mongoose.isValidObjectId(value)) return 'Choose a contact.';
        break;
      case AUTOMATION_ACTIONS.MOVE_TO_GROUP:
        if (!value) return 'Enter the group name.';
        break;
      case AUTOMATION_ACTIONS.ADD_SUBITEM:
        if (!value) return 'Enter the subitem name.';
        break;
      case AUTOMATION_ACTIONS.NOTIFY_ASSIGNED:
      case AUTOMATION_ACTIONS.ARCHIVE:
        break;
      default:
        return 'Choose a valid action.';
    }
  }
  return null;
};

const triggerText = (automation, task) => ({
  [AUTOMATION_TRIGGERS.STATUS_CHANGED]: `Status is now: ${statusLabel(task.status)}`,
  [AUTOMATION_TRIGGERS.TASK_CREATED]: 'A new task was created.',
  [AUTOMATION_TRIGGERS.OVERDUE]: 'This task is overdue.'
})[automation.trigger.type];

/** Send a short update by WhatsApp and email. Resolves to an error message, or null. */
const sendUpdate = async (automation, task, contact) => {
  const lines = [
    `Task: ${task.title} (${task.taskKey})`,
    triggerText(automation, task),
    `Assigned to: ${task.assignedContact?.fullName || 'Nobody yet'}`,
    `Priority: ${task.priority}`,
    ...(task.dueDate ? [`Due date: ${new Date(task.dueDate).toLocaleDateString('en-GB')}`] : [])
  ];
  const attempts = [
    ['WhatsApp', contact.whatsappNumber && (() =>
      sendWhatsAppTaskNotification(contact.whatsappNumber, [`Hello ${contact.fullName},`, '', ...lines].join('\n'), { taskTitle: task.title }))],
    ['Email', contact.email && (() => emailService.sendEmail({
      to: contact.email,
      subject: `${task.taskKey}: ${task.title}`.replace(/[\r\n]+/g, ' '),
      text: [`Hello ${contact.fullName},`, '', ...lines].join('\n'),
      html: `<p>Hello ${escapeHtml(contact.fullName)},</p><p>${lines.map(escapeHtml).join('<br>')}</p>`
    }))]
  ].filter(([, send]) => send);
  if (!attempts.length) return `${contact.fullName} has no WhatsApp number or email address.`;

  const errors = await Promise.all(attempts.map(async ([channel, send]) => {
    try {
      const result = await send();
      return result?.success ? null : `${channel}: ${result?.error || result?.reason || 'not sent'}`;
    } catch (error) {
      return `${channel}: ${error.message}`;
    }
  }));
  return errors.filter(Boolean).join(' ') || null;
};

/** Apply the actions. Messages are returned so that slow sending never delays the user. */
const applyActions = async (automation, task, actorId) => {
  const messages = [];
  const previousStatus = task.status;
  let newContact = null;
  let archiveSubitems = false;
  const subitems = [];

  for (const { type, value } of automation.actions) {
    if (type === AUTOMATION_ACTIONS.SET_STATUS && task.status !== value) {
      task.status = value;
      task.completedAt = value === TASK_STATUSES.DONE ? new Date() : null;
    } else if (type === AUTOMATION_ACTIONS.SET_PRIORITY) {
      task.priority = value;
    } else if (type === AUTOMATION_ACTIONS.MOVE_TO_GROUP) {
      task.groupTitle = value;
    } else if (type === AUTOMATION_ACTIONS.SET_DUE_IN_DAYS) {
      const due = new Date(Date.now() + Number(value) * DAY_MS);
      due.setUTCHours(0, 0, 0, 0);
      task.dueDate = due;
      if (task.startDate && task.startDate > due) task.startDate = due;
    } else if (type === AUTOMATION_ACTIONS.ASSIGN_CONTACT) {
      // Never replace the person a new task was already given to.
      const keepCurrent = task.assignedContact &&
        (automation.trigger.type === AUTOMATION_TRIGGERS.TASK_CREATED || idOf(task.assignedContact) === value);
      if (!keepCurrent) {
        const contact = await Contact.findOne({ _id: value, isActive: true });
        if (!contact) throw new Error('The contact to assign is missing or inactive.');
        task.assignedContact = contact._id;
        task.contactAssignmentId = new mongoose.Types.ObjectId();
        task.contactAssignedAt = new Date();
        newContact = contact;
      }
    } else if (type === AUTOMATION_ACTIONS.ARCHIVE) {
      task.isArchived = true;
      task.archivedAt = new Date();
      task.archivedBy = null;
      archiveSubitems = true;
    } else if (type === AUTOMATION_ACTIONS.ADD_SUBITEM && !task.parentTask) {
      subitems.push(value);
    } else if (type === AUTOMATION_ACTIONS.NOTIFY_CONTACT) {
      messages.push(value);
    } else if (type === AUTOMATION_ACTIONS.NOTIFY_ASSIGNED) {
      messages.push('assigned');
    }
  }

  await task.save();
  if (archiveSubitems) await Task.updateMany({ parentTask: task._id, isArchived: false }, { $set: { isArchived: true, archivedAt: task.archivedAt, archivedBy: null } });
  if (subitems.length) {
    const project = task.project ? await Project.findById(idOf(task.project)) : null;
    for (const title of subitems) {
      await createWithTaskKey(project, {
        title,
        project: project?._id || null,
        parentTask: task._id,
        groupTitle: task.groupTitle,
        creator: actorId,
        status: TASK_STATUSES.TO_DO
      });
    }
  }
  if (task.status !== previousStatus) {
    await TaskEvent.logEvent({
      task: task._id,
      project: idOf(task.project) || null,
      user: actorId,
      action: TASK_EVENT_ACTIONS.STATUS_CHANGED,
      details: { previousValue: previousStatus, newValue: task.status, automation: automation.name }
    });
  }
  await TaskEvent.logEvent({
    task: task._id,
    project: idOf(task.project) || null,
    user: actorId,
    action: TASK_EVENT_ACTIONS.TASK_UPDATED,
    details: { title: task.title, automation: automation.name }
  });

  if (!newContact && !messages.length) return [];
  const populated = await Task.findById(task._id)
    .populate('project', 'name projectKey')
    .populate('assignedContact', 'fullName whatsappNumber email isActive');
  if (newContact) await notifyAssignedContact(populated, newContact);
  return messages.map((target) => async () => {
    const contact = target === 'assigned'
      ? populated.assignedContact
      : await Contact.findOne({ _id: target, isActive: true });
    if (!contact) return target === 'assigned' ? 'Nobody is assigned to notify.' : 'The contact to notify is missing or inactive.';
    return sendUpdate(automation, populated, contact);
  });
};

const runOne = async (automation, taskId, actorId) => {
  let error = null;
  try {
    const task = await Task.findById(taskId);
    if (!task || task.isArchived) return undefined;
    const messages = await applyActions(automation, task, actorId || task.creator);
    await Automation.updateOne(
      { _id: automation._id },
      { $inc: { runCount: 1 }, $set: { lastRunAt: new Date(), lastError: null } }
    );
    if (!messages.length) return undefined;
    return {
      sending: (async () => {
        const failures = (await Promise.all(messages.map((send) => send()))).filter(Boolean);
        if (failures.length) {
          await Automation.updateOne({ _id: automation._id }, { $set: { lastError: failures.join(' ').slice(0, 500) } });
        }
      })().catch((sendError) => logger.error('[AUTOMATION] Could not record a delivery result:', sendError))
    };
  } catch (runError) {
    error = runError;
    logger.error(`[AUTOMATION] "${automation.name}" failed:`, runError);
  }
  await Automation.updateOne(
    { _id: automation._id },
    { $set: { lastRunAt: new Date(), lastError: error.message.slice(0, 500) } }
  ).catch(() => {});
  return undefined;
};

/**
 * Run the matching rules for one task. Changes made by a rule do not start other
 * rules, so automations can never loop. Never throws: a broken rule must not fail
 * the change that the user made.
 */
export const runAutomations = async (triggerType, task, { actorId = null, value = '' } = {}) => {
  if (mongoose.connection.readyState !== 1) return { ran: 0, sending: Promise.resolve() };
  try {
    const rules = await Automation.find({ isActive: true, 'trigger.type': triggerType }).sort({ createdAt: 1 });
    const matching = rules.filter((rule) =>
      (!rule.project || idOf(rule.project) === idOf(task.project)) &&
      (!rule.trigger.value || rule.trigger.value === value));
    const sending = [];
    for (const rule of matching) {
      const outcome = await runOne(rule, task._id, actorId);
      if (outcome?.sending) sending.push(outcome.sending);
    }
    return { ran: matching.length, sending: Promise.all(sending) };
  } catch (error) {
    logger.error('[AUTOMATION] Could not run automations:', error);
    return { ran: 0, sending: Promise.resolve() };
  }
};

/** Due dates are stored as midnight, so a task is late once its whole due day has passed. */
export const runOverdueAutomations = async (now = new Date()) => {
  const rules = await Automation.find({ isActive: true, 'trigger.type': AUTOMATION_TRIGGERS.OVERDUE });
  let ran = 0;
  for (const rule of rules) {
    const tasks = await Task.find({
      isArchived: false,
      status: { $ne: TASK_STATUSES.DONE },
      dueDate: { $lte: new Date(now.getTime() - DAY_MS), $gte: new Date(rule.activeSince.getTime() - DAY_MS) },
      overdueAutomations: { $ne: rule._id },
      quietOverdue: { $ne: true },
      ...(rule.project ? { project: rule.project } : {})
    }).select('_id').limit(200);
    for (const { _id } of tasks) {
      // Claim first, so the same task is never handled twice.
      const claimed = await Task.updateOne(
        { _id, overdueAutomations: { $ne: rule._id } },
        { $addToSet: { overdueAutomations: rule._id } }
      );
      if (!claimed.modifiedCount) continue;
      await runOne(rule, _id, null);
      ran += 1;
    }
  }
  return ran;
};
