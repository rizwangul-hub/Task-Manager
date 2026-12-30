import mongoose from 'mongoose';
import { Automation } from '../models/automation.model.js';
import { LABEL_COLORS } from '../models/boardColumn.model.js';
import { Contact } from '../models/contact.model.js';
import { REPEAT_FREQUENCIES, RepeatSchedule } from '../models/repeatSchedule.model.js';
import { Task, TASK_STATUSES } from '../models/task.model.js';
import {
  DEFAULT_STATUSES,
  REQUIRED_STATUSES,
  STATUS_CATEGORIES,
  TaskStatus,
  loadTaskStatuses
} from '../models/taskStatus.model.js';
import { startOfDay } from '../services/repeat.service.js';
import { AppError } from '../middleware/errorHandler.js';

const MAX_STATUSES = 30;
const MAX_WORKLOAD_TASKS = 3000;
const wrap = (handler) => (req, res, next) => handler(req, res).catch(next);

/** Turns the submitted list into the list to store. Throws when it is not allowed. */
export const parseStatuses = (input, current) => {
  if (!Array.isArray(input) || !input.length) throw new AppError('Send the full list of statuses.', 400);
  if (input.length > MAX_STATUSES) throw new AppError(`You can have up to ${MAX_STATUSES} statuses.`, 400);
  const builtIn = new Map(DEFAULT_STATUSES.map((status) => [status.key, status]));
  const usedKeys = new Set([...builtIn.keys(), ...current.map(({ key }) => key)]);
  const seenKeys = new Set();
  const seenLabels = new Set();

  const parsed = input.map((item, order) => {
    const label = typeof item?.label === 'string' ? item.label.trim() : '';
    if (!label || label.length > 40) throw new AppError('Status names must be 1 to 40 characters.', 400);
    if (seenLabels.has(label.toLowerCase())) throw new AppError(`"${label}" is used twice. Give each status its own name.`, 400);
    seenLabels.add(label.toLowerCase());

    let key = item.key;
    if (key) {
      if (!current.some((status) => status.key === key) || seenKeys.has(key)) {
        throw new AppError('The statuses changed in the meantime. Reload the page and try again.', 409);
      }
    } else {
      key = label;
      for (let number = 2; usedKeys.has(key); number += 1) key = `${label} (${number})`;
      usedKeys.add(key);
    }
    seenKeys.add(key);

    // Only the built-in Done finishes a task: due dates, reminders and reports depend on it.
    const category = builtIn.get(key)?.category || item.category;
    if (!STATUS_CATEGORIES.includes(category) || (category === 'done' && key !== TASK_STATUSES.DONE)) {
      throw new AppError(`Choose a valid type for "${label}".`, 400);
    }
    if (item.isHidden && REQUIRED_STATUSES.includes(key)) throw new AppError(`"${label}" is always needed and cannot be hidden.`, 400);
    return {
      key,
      label,
      color: LABEL_COLORS.includes(item.color) ? item.color : 'gray',
      category,
      isHidden: item.isHidden === true,
      order
    };
  });
  if ([...builtIn.keys()].some((key) => !seenKeys.has(key))) {
    throw new AppError('Built-in statuses cannot be deleted. Hide them instead.', 400);
  }
  return parsed;
};

const findSchedule = async (taskId) => {
  if (!mongoose.isValidObjectId(taskId)) throw new AppError('Invalid task ID.', 400);
  const task = await Task.findById(taskId).select('repeatSchedule parentTask taskKey');
  if (!task) throw new AppError('Task not found.', 404);
  const schedule = await RepeatSchedule.findOne({ $or: [{ task: task._id }, ...(task.repeatSchedule ? [{ _id: task.repeatSchedule }] : [])] })
    .populate('task', 'taskKey title')
    .populate('lastTask', 'taskKey');
  return { task, schedule };
};

export const planningController = {
  getStatuses: wrap(async (req, res) => {
    res.status(200).json({ status: 'success', data: { statuses: await loadTaskStatuses() } });
  }),

  saveStatuses: wrap(async (req, res) => {
    const current = await loadTaskStatuses();
    const statuses = parseStatuses(req.body?.statuses, current);
    const removed = current.map(({ key }) => key).filter((key) => !statuses.some((status) => status.key === key));
    if (removed.length) {
      const nameOf = (key) => current.find((status) => status.key === key).label;
      const usedBy = await Task.findOne({ status: { $in: removed } }).select('status isArchived').lean();
      if (usedBy) {
        const count = await Task.countDocuments({ status: usedBy.status });
        throw new AppError(`"${nameOf(usedBy.status)}" is still used by ${count} ${count === 1 ? 'task' : 'tasks'}, including removed ones. Hide it instead, or change those tasks first.`, 409);
      }
      const rule = await Automation.findOne({
        $or: [
          { 'trigger.type': 'status_changed', 'trigger.value': { $in: removed } },
          { conditions: { $elemMatch: { field: 'status', value: { $in: removed } } } },
          { actions: { $elemMatch: { type: 'set_status', value: { $in: removed } } } }
        ]
      }).select('name').lean();
      if (rule) throw new AppError(`The automation "${rule.name}" uses a status you are deleting. Change it first.`, 409);
    }
    await TaskStatus.bulkWrite(statuses.map((status) => ({
      updateOne: { filter: { key: status.key }, update: { $set: status }, upsert: true }
    })));
    if (removed.length) await TaskStatus.deleteMany({ key: { $in: removed } });
    res.status(200).json({ status: 'success', message: 'Statuses saved.', data: { statuses: await loadTaskStatuses() } });
  }),

  /** Every repeating task, so a repeat can be stopped after its task has left the board. */
  getRepeats: wrap(async (req, res) => {
    const schedules = await RepeatSchedule.find().sort({ nextDate: 1 }).limit(200).populate('task', 'taskKey title isArchived').lean();
    res.status(200).json({ status: 'success', data: { schedules } });
  }),

  stopRepeat: wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('Invalid repeat ID.', 400);
    await RepeatSchedule.deleteOne({ _id: req.params.id });
    res.status(200).json({ status: 'success', message: 'The task no longer repeats.' });
  }),

  getRepeat: wrap(async (req, res) => {
    const { schedule } = await findSchedule(req.params.id);
    res.status(200).json({ status: 'success', data: { schedule } });
  }),

  saveRepeat: wrap(async (req, res) => {
    const { frequency, nextDate } = req.body || {};
    const interval = frequency === 'weekday' ? 1 : req.body?.interval ?? 1;
    const dueInDays = req.body?.dueInDays ?? 0;
    if (!REPEAT_FREQUENCIES.includes(frequency)) throw new AppError('Choose how often the task repeats.', 400);
    if (!Number.isInteger(interval) || interval < 1 || interval > 30) throw new AppError('Repeat every 1 to 30.', 400);
    if (!Number.isInteger(dueInDays) || dueInDays < 0 || dueInDays > 60) throw new AppError('The due date can be 0 to 60 days after the task is created.', 400);
    const date = typeof nextDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nextDate) ? new Date(`${nextDate}T00:00:00.000Z`) : null;
    if (!date || Number.isNaN(date.getTime())) throw new AppError('Choose the date of the next copy.', 400);
    if (date < startOfDay(new Date())) throw new AppError('The next copy cannot be in the past.', 400);

    const { task, schedule: existing } = await findSchedule(req.params.id);
    if (task.parentTask) throw new AppError('Set the repeat on the main task. Its subitems are copied with it.', 400);
    const fields = { frequency, interval, dueInDays, nextDate: date, anchorDay: date.getUTCDate(), lastError: null };
    if (existing) await RepeatSchedule.updateOne({ _id: existing._id }, { $set: fields });
    else await RepeatSchedule.create({ ...fields, task: task._id, createdBy: req.user._id });
    const { schedule } = await findSchedule(req.params.id);
    res.status(200).json({ status: 'success', message: 'Repeat saved.', data: { schedule } });
  }),

  /** Open work per person, including contacts with nothing to do. */
  getWorkload: wrap(async (req, res) => {
    const query = { isArchived: false, status: { $ne: TASK_STATUSES.DONE } };
    if (req.query.project) {
      if (!mongoose.isValidObjectId(req.query.project)) throw new AppError('Invalid board ID.', 400);
      query.project = req.query.project;
    }
    const [tasks, contacts] = await Promise.all([
      Task.find(query)
        .select('taskKey title status priority dueDate project assignedContact assignees parentTask')
        .populate('project', 'name')
        .populate('assignedContact', 'fullName jobTitle isActive')
        .populate('assignees', 'name')
        .sort({ dueDate: 1 })
        .limit(MAX_WORKLOAD_TASKS + 1)
        .lean(),
      Contact.find({ isActive: true }).select('fullName jobTitle').sort({ fullName: 1 }).lean()
    ]);

    const people = new Map(contacts.map((contact) => [
      `contact:${contact._id}`,
      { id: `contact:${contact._id}`, contactId: contact._id, name: contact.fullName, detail: contact.jobTitle || '', tasks: [] }
    ]));
    const add = (person, task) => {
      if (!people.has(person.id)) people.set(person.id, { detail: '', contactId: null, ...person, tasks: [] });
      people.get(person.id).tasks.push(task);
    };
    for (const { assignedContact, assignees, ...task } of tasks.slice(0, MAX_WORKLOAD_TASKS)) {
      const users = (assignees || []).filter((user) => user?.name);
      if (assignedContact) {
        add({ id: `contact:${assignedContact._id}`, contactId: assignedContact._id, name: assignedContact.fullName, detail: assignedContact.isActive ? '' : 'Inactive contact' }, task);
      } else if (users.length) {
        for (const user of users) add({ id: `user:${user._id}`, name: user.name, detail: 'Login user' }, task);
      } else if (!task.parentTask) {
        add({ id: 'nobody', name: 'Nobody assigned' }, task);
      }
    }
    res.status(200).json({
      status: 'success',
      data: { people: [...people.values()], isPartial: tasks.length > MAX_WORKLOAD_TASKS }
    });
  })
};

export default planningController;
