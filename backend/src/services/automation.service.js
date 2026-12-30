import mongoose from 'mongoose';
import { Automation, AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS } from '../models/automation.model.js';
import { AutomationRun } from '../models/automationRun.model.js';
import { BoardColumn } from '../models/boardColumn.model.js';
import { BoardGroups } from '../models/boardGroup.model.js';
import { Comment } from '../models/comment.model.js';
import { DateAlert } from '../models/dateAlert.model.js';
import { Contact } from '../models/contact.model.js';
import { Project } from '../models/project.model.js';
import { Task, TASK_PRIORITIES, TASK_STATUSES } from '../models/task.model.js';
import { isTaskStatus, statusLabel } from '../models/taskStatus.model.js';
import { TaskEvent, TASK_EVENT_ACTIONS } from '../models/taskEvent.model.js';
import { notifyAssignedContact } from './assignmentNotifier.service.js';
import { emailService } from './email.service.js';
import { createWithTaskKey } from './taskKey.service.js';
import { sendWhatsAppTaskNotification } from './whatsappService.js';
import { fieldValueFromText } from './fieldValue.js';
import { startOfDay } from '../utils/day.js';
import { logger } from '../utils/logger.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ACTIONS = 5;
const MAX_CONDITIONS = 3;
// Date rules wait for the morning in the UK, so nobody gets a message at night
const DATE_RULES_FROM_HOUR = 7;
// Days that a date rule may be late, for when the server was down
const DATE_RULES_LATE_DAYS = 2;
const TASK_FIELDS = ['status', 'priority', 'groupTitle', 'assignedContact'];

const idOf = (value) => (value?._id || value)?.toString() || '';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Returns an error message, or null when the rule is complete and valid. */
export const validateAutomation = ({ name, project, trigger, conditions = [], actions }, columns = []) => {
  const columnOf = (key) => columns.find((column) => column.key === key &&
    (!column.project || String(column.project) === String(project || '')));
  if (typeof name !== 'string' || !name.trim()) return 'Give the automation a name.';
  if (!Object.values(AUTOMATION_TRIGGERS).includes(trigger?.type)) return 'Choose when the automation should run.';
  if (trigger.type === AUTOMATION_TRIGGERS.STATUS_CHANGED && trigger.value &&
      !isTaskStatus(trigger.value)) return 'Choose a valid status for the trigger.';
  if (trigger.type === AUTOMATION_TRIGGERS.PRIORITY_CHANGED && trigger.value &&
      !Object.values(TASK_PRIORITIES).includes(trigger.value)) return 'Choose a valid priority for the trigger.';
  if (trigger.type === AUTOMATION_TRIGGERS.COLUMN_CHANGED && !columnOf(trigger.column)) return 'Choose a column of this board for the trigger.';
  if (trigger.type === AUTOMATION_TRIGGERS.DATE_ARRIVES) {
    if (trigger.column !== 'dueDate' && columnOf(trigger.column)?.type !== 'Date') return 'Choose a date column of this board.';
    if (!Number.isInteger(trigger.days) || Math.abs(trigger.days) > 365) return 'Enter the days as a whole number of up to 365.';
  }
  if (!Array.isArray(conditions) || conditions.length > MAX_CONDITIONS) return `An automation can have up to ${MAX_CONDITIONS} conditions.`;
  for (const condition of conditions) {
    const value = typeof condition?.value === 'string' ? condition.value.trim() : '';
    if (!TASK_FIELDS.includes(condition?.field) && !columnOf(condition?.field)) return 'Choose a column of this board for the condition.';
    if (condition.field === 'status' && !isTaskStatus(value)) return 'Choose a valid status for the condition.';
    if (condition.field === 'priority' && !Object.values(TASK_PRIORITIES).includes(value)) return 'Choose a valid priority for the condition.';
    if (condition.field === 'groupTitle' && !value) return 'Enter the group name for the condition.';
  }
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
      case AUTOMATION_ACTIONS.MOVE_TO_BOARD:
        if (!mongoose.isValidObjectId(value)) return 'Choose the board to move the task to.';
        break;
      case AUTOMATION_ACTIONS.CREATE_ITEM:
        if (!value) return 'Enter the name of the new item.';
        break;
      case AUTOMATION_ACTIONS.POST_UPDATE:
        if (typeof action.text !== 'string' || !action.text.trim()) return 'Write the update to post.';
        break;
      case AUTOMATION_ACTIONS.SET_COLUMN: {
        const column = columnOf(action.column);
        if (!column) return 'Choose a column of this board to fill in.';
        if (fieldValueFromText(column, value) === undefined) return `Enter a value that fits the "${column.label}" column.`;
        break;
      }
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
  [AUTOMATION_TRIGGERS.OVERDUE]: 'This task is overdue.',
  [AUTOMATION_TRIGGERS.DATE_ARRIVES]: 'A date on this task needs attention.',
  [AUTOMATION_TRIGGERS.PERSON_ASSIGNED]: 'Someone was assigned to this task.',
  [AUTOMATION_TRIGGERS.PRIORITY_CHANGED]: `Priority is now: ${task.priority}`,
  [AUTOMATION_TRIGGERS.COLUMN_CHANGED]: 'A column of this task was changed.',
  [AUTOMATION_TRIGGERS.UPDATE_POSTED]: 'There is a new update on this task.',
  [AUTOMATION_TRIGGERS.SUBITEMS_DONE]: 'All subitems are done.'
})[automation.trigger.type];

/** Put the task's own details in place of words such as {item}. */
const fillIn = (text, task) => text.replace(/\{(item|status|priority|group|date|board|person)\}/gi, (_, word) => ({
  item: task.title,
  status: statusLabel(task.status),
  priority: task.priority,
  group: task.groupTitle || '',
  date: task.dueDate ? new Date(task.dueDate).toLocaleDateString('en-GB', { timeZone: 'UTC' }) : 'no date',
  board: task.project?.name || 'no board',
  person: task.assignedContact?.fullName || 'nobody yet'
})[word.toLowerCase()] ?? '');

const cellOf = (task, key) => task.customFields?.find((field) => field.key === key)?.value ?? null;

const meets = (task, { field, isNot, value }) => {
  let current = field === 'assignedContact' ? idOf(task.assignedContact)
    : TASK_FIELDS.includes(field) ? String(task[field] ?? '')
      : cellOf(task, field);
  if (typeof current === 'boolean' || value === 'true' || value === 'false') current = String(current === true || current === 'true');
  const isSame = Array.isArray(current) ? (value ? current.includes(value) : !current.length) : String(current ?? '') === value;
  return isSame !== Boolean(isNot);
};

/** Send a short update by WhatsApp and email. Resolves to an error message, or null. */
const sendUpdate = async (automation, task, contact, ownText) => {
  const lines = [
    `Task: ${task.title} (${task.taskKey})`,
    ownText ? fillIn(ownText, task) : triggerText(automation, task),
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
  let movedTo = null;
  const subitems = [];
  const items = [];
  const updates = [];

  for (const { type, value, column: columnKey, text } of automation.actions) {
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
      messages.push({ target: value, text });
    } else if (type === AUTOMATION_ACTIONS.NOTIFY_ASSIGNED) {
      messages.push({ target: 'assigned', text });
    } else if (type === AUTOMATION_ACTIONS.CREATE_ITEM) {
      items.push(value);
    } else if (type === AUTOMATION_ACTIONS.POST_UPDATE) {
      updates.push(text);
    } else if (type === AUTOMATION_ACTIONS.MOVE_TO_BOARD && !task.parentTask && idOf(task.project) !== value) {
      movedTo = await Project.findOne({ _id: value, isArchived: { $ne: true } });
      if (!movedTo) throw new Error('The board to move to no longer exists.');
      const saved = await BoardGroups.findOne({ project: movedTo._id }).lean();
      task.project = movedTo._id;
      task.groupTitle = saved?.groups?.[0]?.title || 'General Tasks';
    } else if (type === AUTOMATION_ACTIONS.SET_COLUMN) {
      const column = await BoardColumn.findOne({ key: columnKey }).lean();
      if (!column) throw new Error('The column to fill in no longer exists.');
      if (!column.project || idOf(column.project) === idOf(task.project)) {
        const next = fieldValueFromText(column, value);
        if (next === undefined) throw new Error(`"${value}" no longer fits the "${column.label}" column.`);
        const cell = task.customFields.find((field) => field.key === column.key);
        if (cell) cell.value = next;
        else task.customFields.push({ key: column.key, label: column.label, type: column.type, value: next });
      }
    }
  }

  await task.save();
  if (archiveSubitems) await Task.updateMany({ parentTask: task._id, isArchived: false }, { $set: { isArchived: true, archivedAt: task.archivedAt, archivedBy: null } });
  if (movedTo) await Task.updateMany({ parentTask: task._id }, { $set: { project: movedTo._id, groupTitle: task.groupTitle } });
  if (subitems.length || items.length) {
    const project = task.project ? await Project.findById(idOf(task.project)) : null;
    const details = { title: task.title, status: task.status, priority: task.priority, groupTitle: task.groupTitle, dueDate: task.dueDate, project };
    for (const name of items) {
      const created = await createWithTaskKey(project, {
        title: fillIn(name, details).slice(0, 200),
        project: project?._id || null,
        groupTitle: task.groupTitle,
        creator: actorId,
        status: TASK_STATUSES.TO_DO
      });
      await TaskEvent.logEvent({
        task: created._id,
        project: project?._id || null,
        user: actorId,
        action: TASK_EVENT_ACTIONS.TASK_CREATED,
        details: { title: created.title, taskKey: created.taskKey, automation: automation.name }
      });
    }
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

  if (!newContact && !messages.length && !updates.length) return [];
  const populated = await Task.findById(task._id)
    .populate('project', 'name projectKey')
    .populate('assignedContact', 'fullName whatsappNumber email isActive');
  if (newContact) await notifyAssignedContact(populated, newContact);
  for (const words of updates) {
    // Signed, so nobody thinks a person wrote it
    await Comment.create({ task: task._id, author: actorId, content: `${fillIn(words, populated)}\n\nAutomation: ${automation.name}` });
  }
  return messages.map(({ target, text }) => async () => {
    const contact = target === 'assigned'
      ? populated.assignedContact
      : await Contact.findOne({ _id: target, isActive: true });
    if (!contact) return target === 'assigned' ? 'Nobody is assigned to notify.' : 'The contact to notify is missing or inactive.';
    return sendUpdate(automation, populated, contact, text);
  });
};

const recordRun = (automation, task, error = null) => AutomationRun
  .create({ automation: automation._id, name: automation.name, task: task._id, title: task.title, error: error?.slice(0, 500) || null })
  .catch((problem) => logger.error('[AUTOMATION] Could not write the history:', problem));

const runOne = async (automation, taskId, actorId) => {
  let error = null;
  let task = null;
  try {
    task = await Task.findById(taskId);
    if (!task || task.isArchived) return undefined;
    if (!(automation.conditions || []).every((condition) => meets(task, condition))) return undefined;
    const messages = await applyActions(automation, task, actorId || task.creator);
    await Automation.updateOne(
      { _id: automation._id },
      { $inc: { runCount: 1 }, $set: { lastRunAt: new Date(), lastError: null } }
    );
    const run = await recordRun(automation, task);
    if (!messages.length) return undefined;
    return {
      sending: (async () => {
        const failures = (await Promise.all(messages.map((send) => send()))).filter(Boolean);
        if (failures.length) {
          await Automation.updateOne({ _id: automation._id }, { $set: { lastError: failures.join(' ').slice(0, 500) } });
          if (run) await AutomationRun.updateOne({ _id: run._id }, { $set: { error: failures.join(' ').slice(0, 500) } });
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
  if (task) await recordRun(automation, task, error.message);
  return undefined;
};

/**
 * Run the matching rules for one task. Changes made by a rule do not start other
 * rules, so automations can never loop. Never throws: a broken rule must not fail
 * the change that the user made.
 */
export const runAutomations = async (triggerType, task, { actorId = null, value = '', column = '' } = {}) => {
  if (mongoose.connection.readyState !== 1) return { ran: 0, sending: Promise.resolve() };
  try {
    const rules = await Automation.find({ isActive: true, 'trigger.type': triggerType }).sort({ createdAt: 1 });
    const matching = rules.filter((rule) =>
      (!rule.project || idOf(rule.project) === idOf(task.project)) &&
      (!rule.trigger.column || rule.trigger.column === column) &&
      (!rule.trigger.value || rule.trigger.value === String(value ?? '')));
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

/** Rules for a new status, and for a parent task whose last open subitem was finished. */
export const runStatusAutomations = async (task, { actorId = null } = {}) => {
  const outcome = await runAutomations(AUTOMATION_TRIGGERS.STATUS_CHANGED, task, { actorId, value: task.status });
  if (task.parentTask && task.status === TASK_STATUSES.DONE && mongoose.connection.readyState === 1) {
    try {
      const isOpen = await Task.exists({ parentTask: task.parentTask, isArchived: false, status: { $ne: TASK_STATUSES.DONE } });
      const parent = isOpen ? null : await Task.findById(task.parentTask);
      if (parent) await runAutomations(AUTOMATION_TRIGGERS.SUBITEMS_DONE, parent, { actorId });
    } catch (error) {
      logger.error('[AUTOMATION] Could not check the subitems:', error);
    }
  }
  return outcome;
};

const claimDate = async (key, now) => {
  try {
    await DateAlert.create({ key, claimedAt: now, sentAt: now });
    return true;
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
};

/** Rules that run when a date comes, or some days before or after it. Once for each task and date. */
export const runDateAutomations = async (now = new Date()) => {
  if (now.getUTCHours() < DATE_RULES_FROM_HOUR) return 0;
  const rules = await Automation.find({ isActive: true, 'trigger.type': AUTOMATION_TRIGGERS.DATE_ARRIVES });
  const today = startOfDay(now).getTime();
  let ran = 0;
  for (const rule of rules) {
    // Dates that were already due before the rule was switched on are left alone
    const firstDay = Math.max(today - DATE_RULES_LATE_DAYS * DAY_MS, startOfDay(rule.activeSince).getTime());
    const from = new Date(firstDay + rule.trigger.days * DAY_MS);
    const until = new Date(today + (rule.trigger.days + 1) * DAY_MS);
    const isOwnDate = rule.trigger.column === 'dueDate';
    const tasks = await Task.find({
      isArchived: false,
      ...(rule.project ? { project: rule.project } : {}),
      ...(isOwnDate
        ? { dueDate: { $gte: from, $lt: until } }
        : { customFields: { $elemMatch: { key: rule.trigger.column, value: { $gte: from.toISOString().slice(0, 10), $lt: until.toISOString().slice(0, 10) } } } })
    }).select('dueDate customFields').limit(500);
    for (const task of tasks) {
      const date = isOwnDate ? task.dueDate.toISOString() : String(cellOf(task, rule.trigger.column));
      if (!await claimDate(`rule-${rule._id}-${task._id}-${date.slice(0, 10)}`, now)) continue;
      await runOne(rule, task._id, null);
      ran += 1;
    }
  }
  return ran;
};
