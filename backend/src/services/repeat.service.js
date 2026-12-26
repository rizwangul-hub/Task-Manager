import mongoose from 'mongoose';
import { Contact } from '../models/contact.model.js';
import { Project } from '../models/project.model.js';
import { RepeatSchedule } from '../models/repeatSchedule.model.js';
import { Task, TASK_STATUSES } from '../models/task.model.js';
import { TaskEvent, TASK_EVENT_ACTIONS } from '../models/taskEvent.model.js';
import { User } from '../models/user.model.js';
import { notifyAssignedContact } from './assignmentNotifier.service.js';
import { runAutomations } from './automation.service.js';
import { notificationService } from './notification.service.js';
import { createWithTaskKey } from './taskKey.service.js';
import { logger } from '../utils/logger.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Task dates are stored as midnight UTC. */
export const startOfDay = (date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const addDays = (date, days) => new Date(date.getTime() + days * DAY_MS);

const step = (date, { frequency, interval = 1, anchorDay }) => {
  if (frequency === 'day') return addDays(date, interval);
  if (frequency === 'week') return addDays(date, interval * 7);
  if (frequency === 'weekday') {
    let next = addDays(date, 1);
    while ([0, 6].includes(next.getUTCDay())) next = addDays(next, 1);
    return next;
  }
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + interval;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(anchorDay || date.getUTCDate(), lastDay)));
};

/** The first date of the schedule after today. Missed dates are skipped, not piled up. */
export const nextRepeatDate = (schedule, today) => {
  let next = step(schedule.nextDate, schedule);
  while (next <= today) next = step(next, schedule);
  return next;
};

const createCopy = async (schedule, today) => {
  const source = await Task.findById(schedule.task);
  if (!source) throw new Error('The original task no longer exists.');
  const [project, contact] = await Promise.all([
    source.project ? Project.findById(source.project) : null,
    source.assignedContact ? Contact.findOne({ _id: source.assignedContact, isActive: true }) : null
  ]);
  const shared = { project: project?._id || null, groupTitle: source.groupTitle, creator: schedule.createdBy, status: TASK_STATUSES.TO_DO };
  const assignment = (person) => ({
    assignedContact: person?._id || null,
    contactAssignmentId: person ? new mongoose.Types.ObjectId() : null,
    contactAssignedAt: person ? new Date() : null
  });
  const task = await createWithTaskKey(project, {
    ...shared,
    ...assignment(contact),
    title: source.title,
    description: source.description,
    assignees: source.assignees,
    priority: source.priority,
    customFields: (source.customFields || []).map(({ key, label, type, value }) => ({ key, label, type, value })),
    dueDate: addDays(today, schedule.dueInDays || 0),
    repeatSchedule: schedule._id
  });
  return { source, project, contact, task, shared, assignment };
};

/** Everything after the task itself exists. A problem here must not create the task a second time. */
const finishCopy = async (schedule, { source, project, contact, task, shared, assignment }) => {
  // Subitems are archived together with their parent, so follow the state of the original.
  const subitems = await Task.find({ parentTask: source._id, isArchived: source.isArchived }).sort({ createdAt: 1 }).limit(50);
  for (const item of subitems) {
    const person = item.assignedContact ? await Contact.findOne({ _id: item.assignedContact, isActive: true }) : null;
    await createWithTaskKey(project, { ...shared, ...assignment(person), title: item.title, priority: item.priority, parentTask: task._id });
  }
  await TaskEvent.logEvent({
    task: task._id,
    project: project?._id || null,
    user: schedule.createdBy,
    action: TASK_EVENT_ACTIONS.TASK_CREATED,
    details: { title: task.title, taskKey: task.taskKey, status: task.status, priority: task.priority, repeatedFrom: source.taskKey }
  });
  const populated = await Task.findById(task._id)
    .populate('project', 'name projectKey manager members')
    .populate('assignees', 'name email')
    .populate('assignedContact', 'fullName whatsappNumber email isActive');
  if (populated.assignees?.length) {
    const creator = await User.findById(schedule.createdBy).select('name');
    await notificationService.notifyTaskAssigned(populated, creator, populated.assignees.map((user) => user._id || user));
  }
  if (contact) await notifyAssignedContact(populated, contact);
  await runAutomations('task_created', task, { actorId: schedule.createdBy });
  if (source.assignedContact && !contact) {
    throw new Error('The assigned contact is missing or inactive, so the new task has nobody assigned.');
  }
};

export const runRepeatSchedules = async (now = new Date()) => {
  if (mongoose.connection.readyState !== 1) return 0;
  const today = startOfDay(now);
  const due = await RepeatSchedule.find({ nextDate: { $lte: today } }).sort({ nextDate: 1 }).limit(200);
  let created = 0;
  for (const schedule of due) {
    const nextDate = nextRepeatDate(schedule, today);
    // Move the date first, so two server processes can never create the same copy.
    const claimed = await RepeatSchedule.updateOne({ _id: schedule._id, nextDate: schedule.nextDate }, { $set: { nextDate } });
    if (!claimed.modifiedCount) continue;
    let copy;
    try {
      copy = await createCopy(schedule, today);
    } catch (error) {
      logger.error('[REPEAT] Could not create a repeating task:', error);
      // Nothing was created, so try this date again on the next check.
      await RepeatSchedule.updateOne(
        { _id: schedule._id, nextDate },
        { $set: { nextDate: schedule.nextDate, lastError: error.message.slice(0, 300) } }
      );
      continue;
    }
    created += 1;
    let lastError = null;
    try {
      await finishCopy(schedule, copy);
    } catch (error) {
      logger.error('[REPEAT] A repeating task was created with a problem:', error);
      lastError = error.message.slice(0, 300);
    }
    await RepeatSchedule.updateOne({ _id: schedule._id }, { $set: { lastTask: copy.task._id, lastError }, $inc: { runCount: 1 } });
  }
  return created;
};
