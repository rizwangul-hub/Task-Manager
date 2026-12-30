import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { Automation } from '../models/automation.model.js';
import { AutomationRun } from '../models/automationRun.model.js';
import { BoardColumn, COLUMN_TYPES, LABEL_COLORS } from '../models/boardColumn.model.js';
import { BoardGroups } from '../models/boardGroup.model.js';
import { BoardView } from '../models/boardView.model.js';
import { Contact } from '../models/contact.model.js';
import { Task } from '../models/task.model.js';
import { TaskEvent } from '../models/taskEvent.model.js';
import { loadTaskStatuses } from '../models/taskStatus.model.js';
import { ACCESS, canEdit, isManager, taskAccess } from '../services/access.service.js';
import { runAutomations, validateAutomation } from '../services/automation.service.js';
import { parseFieldValue } from '../services/fieldValue.js';
import { ensurePositions, positionBeside, setPosition } from '../services/taskOrder.service.js';
import { taskController } from './task.controller.js';
import { AppError } from '../middleware/errorHandler.js';

export { parseFieldValue };

const MAX_COLUMNS = 40;
const MAX_OPTIONS = 20;
const MAX_BULK_TASKS = 100;
const MAX_GROUPS = 100;
const MAX_VIEWS = 50;
const ACTIVITY_PAGE = 50;
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const wrap = (handler) => (req, res, next) => handler(req, res).catch(next);
const requireId = (id, label) => {
  if (!mongoose.isValidObjectId(id)) throw new AppError(`Invalid ${label} ID.`, 400);
  return id;
};
const projectOf = (value) => (value ? requireId(value, 'board') : null);

const parseOptions = (type, options) => {
  if (type !== 'Dropdown') return [];
  const seen = new Set();
  const parsed = (Array.isArray(options) ? options : [])
    .map((option, index) => ({
      label: text(option?.label).slice(0, 40),
      color: LABEL_COLORS.includes(option?.color) ? option.color : LABEL_COLORS[index % LABEL_COLORS.length]
    }))
    .filter(({ label }) => label && !seen.has(label.toLowerCase()) && seen.add(label.toLowerCase()));
  if (!parsed.length) throw new AppError('Add at least one label for a dropdown column.', 400);
  if (parsed.length > MAX_OPTIONS) throw new AppError(`A dropdown can have up to ${MAX_OPTIONS} labels.`, 400);
  return parsed;
};

/** Run an existing controller for one task, so bulk edits keep its checks, history and notifications. */
const invoke = (handler, req) => new Promise((resolve, reject) => {
  const res = {
    status() { return this; },
    json(body) { resolve(body); return this; }
  };
  Promise.resolve(handler(req, res, (error) => reject(error || new Error('Request was not handled.')))).catch(reject);
});

export const parseGroups = (groups) => {
  if (!Array.isArray(groups) || groups.length > MAX_GROUPS) {
    throw new AppError(`A board can have up to ${MAX_GROUPS} groups.`, 400);
  }
  const seen = new Set();
  return groups.map((group) => {
    const title = text(group?.title);
    if (!title || title.length > 80) throw new AppError('Group name must be 1 to 80 characters.', 400);
    if (seen.has(title)) throw new AppError(`"${title}" is used twice. Give each group its own name.`, 400);
    seen.add(title);
    return { title, color: LABEL_COLORS.includes(group.color) ? group.color : 'blue' };
  });
};

export const parseLayout = (columns) => {
  if (!Array.isArray(columns) || columns.length > MAX_COLUMNS + 20) throw new AppError('Invalid column layout.', 400);
  const seen = new Set();
  return columns.map((column) => {
    const key = text(column?.key);
    if (!/^\w{1,40}$/.test(key) || seen.has(key)) throw new AppError('Invalid column layout.', 400);
    seen.add(key);
    const width = Number.isFinite(column.width) ? Math.round(Math.min(600, Math.max(60, column.width))) : null;
    return { key, width };
  });
};

const VIEW_CHOICES = {
  viewMode: ['table', 'kanban', 'timeline'],
  groupBy: ['none', 'status', 'priority', 'groupTitle'],
  sortBy: ['position', 'createdAt', 'title', 'status', 'priority', 'dueDate'],
  sortOrder: ['asc', 'desc'],
  due: ['', 'overdue', 'today', 'week', 'none']
};

/** Keep only what the board knows, so a saved view can never hold anything else. */
export const parseViewSettings = (settings) => {
  if (!settings || typeof settings !== 'object') throw new AppError('Invalid view.', 400);
  const parsed = {};
  for (const [key, choices] of Object.entries(VIEW_CHOICES)) {
    parsed[key] = choices.includes(settings[key]) ? settings[key] : choices[0];
  }
  for (const key of ['search', 'status', 'priority', 'contact']) parsed[key] = text(settings[key]).slice(0, 100);
  parsed.columns = Object.fromEntries(Object.entries(settings.columns || {})
    .filter(([key, value]) => /^\w{1,40}$/.test(key) && typeof value === 'boolean')
    .slice(0, MAX_COLUMNS + 20));
  return parsed;
};

const parseViewName = (value) => {
  const name = text(value);
  if (!name || name.length > 40) throw new AppError('View name must be 1 to 40 characters.', 400);
  return name;
};

/** People change their own views; managers also change the shared ones. */
const requireOwnView = async (req) => {
  const view = await BoardView.findById(requireId(req.params.id, 'view'));
  const isOwn = view && String(view.createdBy) === String(req.user._id);
  if (!view || (!isOwn && !view.isShared)) throw new AppError('View not found.', 404);
  if (!isOwn && !isManager(req.user)) throw new AppError('Only managers can change a shared view.', 403);
  return view;
};

export const boardController = {
  getColumns: wrap(async (req, res) => {
    const columns = await BoardColumn.find().sort({ createdAt: 1 }).lean();
    res.status(200).json({ status: 'success', data: { columns } });
  }),

  createColumn: wrap(async (req, res) => {
    const label = text(req.body?.label);
    const { type } = req.body || {};
    if (!label || label.length > 60) throw new AppError('Column name must be 1 to 60 characters.', 400);
    if (!COLUMN_TYPES.includes(type)) throw new AppError('Choose a valid column type.', 400);
    const project = projectOf(req.body.project);
    const options = parseOptions(type, req.body.options);
    const formula = type === 'Formula' ? text(req.body.formula) : '';
    if (type === 'Formula' && (!formula || formula.length > 300)) throw new AppError('Write a formula of up to 300 characters.', 400);
    // Columns created before they were shared keep their key, so their saved values stay visible.
    const key = /^custom_[a-z0-9]{4,20}$/.test(req.body.key || '') ? req.body.key : `custom_${randomBytes(6).toString('hex')}`;
    const existing = await BoardColumn.find().select('key label project').lean();
    if (existing.length >= MAX_COLUMNS) throw new AppError(`You can have up to ${MAX_COLUMNS} columns.`, 400);
    const clash = existing.some((column) => column.key === key ||
      (column.label.toLowerCase() === label.toLowerCase() &&
        (!column.project || !project || String(column.project) === String(project))));
    if (clash) throw new AppError('A column with this name already exists.', 409);
    const column = await BoardColumn.create({ key, label, type, options, formula, project, createdBy: req.user._id });
    res.status(201).json({ status: 'success', data: { column } });
  }),

  /** Change when people are told about the dates of a date column. */
  updateColumn: wrap(async (req, res) => {
    const alertDays = req.body?.alertDays;
    if (!Array.isArray(alertDays) || alertDays.length > 6 ||
      !alertDays.every((days) => Number.isInteger(days) && days >= 0 && days <= 365)) {
      throw new AppError('Choose up to 6 alerts, from 0 to 365 days before the date.', 400);
    }
    const column = await BoardColumn.findOneAndUpdate(
      { _id: requireId(req.params.id, 'column'), type: 'Date' },
      { $set: { alertDays: [...new Set(alertDays)].sort((a, b) => b - a) } },
      { new: true }
    ).lean();
    if (!column) throw new AppError('Date column not found.', 404);
    res.status(200).json({ status: 'success', data: { column } });
  }),

  deleteColumn: wrap(async (req, res) => {
    const column = await BoardColumn.findById(requireId(req.params.id, 'column'));
    if (!column) throw new AppError('Column not found.', 404);
    const rule = await Automation.findOne({
      $or: [{ 'trigger.column': column.key }, { 'actions.column': column.key }, { 'conditions.field': column.key }]
    }).select('name').lean();
    if (rule) throw new AppError(`The automation "${rule.name}" uses this column. Change or delete it first.`, 409);
    await column.deleteOne();
    await Task.updateMany({ 'customFields.key': column.key }, { $pull: { customFields: { key: column.key } } });
    res.status(200).json({ status: 'success', message: 'Column deleted.' });
  }),

  /** Change one cell without touching the other cells of the row. */
  setTaskField: wrap(async (req, res) => {
    const id = requireId(req.params.id, 'task');
    const [task, column] = await Promise.all([
      Task.findById(id).select('assignees assignedContact parentTask project customFields'),
      BoardColumn.findOne({ key: text(req.body?.key) })
    ]);
    if (!task) throw new AppError('Task not found.', 404);
    if (!column) throw new AppError('Column not found.', 404);
    if (!canEdit(await taskAccess(req.user, task))) {
      throw new AppError('Access forbidden: You cannot edit this task.', 403);
    }
    if (column.project && String(column.project) !== String(task.project)) {
      throw new AppError('This column belongs to another board.', 400);
    }
    const value = parseFieldValue(column, req.body.value);
    if (value === undefined) throw new AppError(`Invalid value for the '${column.label}' column.`, 400);
    if (column.type === 'People' && value && await Contact.countDocuments({ _id: { $in: value } }) !== value.length) {
      throw new AppError('One of these contacts no longer exists.', 400);
    }

    const updated = await Task.updateOne(
      { _id: id, 'customFields.key': column.key },
      { $set: { 'customFields.$.value': value, 'customFields.$.label': column.label, 'customFields.$.type': column.type } }
    );
    if (!updated.matchedCount) {
      await Task.updateOne(
        { _id: id, 'customFields.key': { $ne: column.key } },
        { $push: { customFields: { key: column.key, label: column.label, type: column.type, value } } }
      );
    }
    const previous = task.customFields?.find((field) => field.key === column.key)?.value ?? null;
    if (JSON.stringify(previous) !== JSON.stringify(value)) {
      await runAutomations('column_changed', task, { actorId: req.user._id, column: column.key, value });
    }
    res.status(200).json({ status: 'success', data: { key: column.key, value } });
  }),

  bulkUpdate: wrap(async (req, res) => {
    const { ids, changes } = req.body || {};
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_BULK_TASKS || !ids.every((id) => mongoose.isValidObjectId(id))) {
      throw new AppError(`Select between 1 and ${MAX_BULK_TASKS} tasks.`, 400);
    }
    const allowed = ['status', 'priority', 'contactId', 'dueDate', 'groupTitle', 'reminderDays', 'isArchived'];
    const body = Object.fromEntries(Object.entries(changes || {}).filter(([key]) => allowed.includes(key)));
    if (Object.keys(body).length !== 1) throw new AppError('Choose one change to apply.', 400);

    const handler = 'isArchived' in body ? taskController.archiveTask : taskController.updateTask;
    const failed = [];
    for (const id of [...new Set(ids)]) {
      try {
        await invoke(handler, { params: { id }, body: { ...body }, user: req.user });
      } catch (error) {
        failed.push({ id, message: error.isOperational || error.statusCode ? error.message : 'Could not update this task.' });
      }
    }
    res.status(200).json({ status: 'success', data: { updated: new Set(ids).size - failed.length, failed } });
  }),

  getGroups: wrap(async (req, res) => {
    const saved = await BoardGroups.findOne({ project: projectOf(req.query.project) }).lean();
    res.status(200).json({ status: 'success', data: { groups: saved?.groups || [], columns: saved?.columns || [] } });
  }),

  saveGroups: wrap(async (req, res) => {
    const groups = parseGroups(req.body?.groups);
    const project = projectOf(req.body.project);
    await BoardGroups.updateOne({ project }, { $set: { groups } }, { upsert: true, runValidators: true });
    res.status(200).json({ status: 'success', data: { groups } });
  }),

  saveLayout: wrap(async (req, res) => {
    const columns = parseLayout(req.body?.columns);
    const project = projectOf(req.body.project);
    await BoardGroups.updateOne({ project }, { $set: { columns } }, { upsert: true, runValidators: true });
    res.status(200).json({ status: 'success', data: { columns } });
  }),

  /** Drop a task beside another one, in the same group or a new one. */
  moveTask: wrap(async (req, res) => {
    const id = requireId(req.params.id, 'task');
    const { anchorId, side } = req.body || {};
    const changes = Object.entries(req.body?.changes || {}).filter(([key]) => ['groupTitle', 'status', 'priority'].includes(key));
    if (changes.length > 1) throw new AppError('Choose one change to apply.', 400);
    if (anchorId && (String(anchorId) === id || !['before', 'after'].includes(side))) throw new AppError('Choose where to put the task.', 400);
    await ensurePositions();
    const [task, anchor] = await Promise.all([
      Task.findById(id).select('position assignees assignedContact parentTask project').lean(),
      anchorId ? Task.findById(requireId(anchorId, 'task')).select('position').lean() : null
    ]);
    if (!task) throw new AppError('Task not found.', 404);
    if (![ACCESS.MANAGE, ACCESS.BOARD].includes(await taskAccess(req.user, task))) {
      throw new AppError('You can only arrange boards you may edit.', 403);
    }
    if (anchorId && !anchor) throw new AppError('The task beside it no longer exists. Refresh the board.', 404);
    if (changes.length) {
      await invoke(taskController.updateTask, { params: { id }, body: Object.fromEntries(changes), user: req.user });
    }
    if (anchor) await setPosition(id, await positionBeside(anchor, side, task._id));
    res.status(200).json({ status: 'success', message: 'Task moved.' });
  }),

  getViews: wrap(async (req, res) => {
    const views = await BoardView.find({
      project: projectOf(req.query.project),
      $or: [{ isShared: true }, { createdBy: req.user._id }]
    }).sort({ createdAt: 1 }).lean();
    res.status(200).json({ status: 'success', data: { views } });
  }),

  createView: wrap(async (req, res) => {
    const name = parseViewName(req.body?.name);
    const settings = parseViewSettings(req.body.settings);
    const project = projectOf(req.body.project);
    if (await BoardView.countDocuments({ project, createdBy: req.user._id }) >= MAX_VIEWS) {
      throw new AppError(`You can save up to ${MAX_VIEWS} views on a board.`, 400);
    }
    const isShared = req.body.isShared === true && isManager(req.user);
    const view = await BoardView.create({ project, name, settings, isShared, createdBy: req.user._id });
    res.status(201).json({ status: 'success', data: { view } });
  }),

  updateView: wrap(async (req, res) => {
    const view = await requireOwnView(req);
    if (req.body?.name !== undefined) view.name = parseViewName(req.body.name);
    if (req.body?.settings !== undefined) view.settings = parseViewSettings(req.body.settings);
    if (typeof req.body?.isShared === 'boolean') {
      if (!isManager(req.user)) throw new AppError('Only managers can share a view.', 403);
      view.isShared = req.body.isShared;
    }
    await view.save();
    res.status(200).json({ status: 'success', data: { view } });
  }),

  deleteView: wrap(async (req, res) => {
    const view = await requireOwnView(req);
    await BoardView.deleteOne({ _id: view._id });
    res.status(200).json({ status: 'success', message: 'View deleted.' });
  }),

  /** What changed on a board, newest first. */
  getActivity: wrap(async (req, res) => {
    const project = projectOf(req.query.project);
    const before = req.query.before ? new Date(req.query.before) : null;
    if (before && Number.isNaN(before.getTime())) throw new AppError('Invalid date.', 400);
    const events = await TaskEvent.find({
      ...(project ? { project } : {}),
      ...(before ? { createdAt: { $lt: before } } : {}),
      // Every save also writes a plain "updated" event; keep only those that say what changed
      $or: [
        { action: { $ne: 'TASK_UPDATED' } },
        { 'details.previousGroup': { $exists: true } },
        { 'details.previousTitle': { $exists: true } }
      ]
    })
      .sort({ createdAt: -1 })
      .limit(ACTIVITY_PAGE + 1)
      .populate('user', 'name')
      .populate('task', 'title taskKey status priority dueDate groupTitle isArchived')
      .lean();

    const contactIds = events
      .flatMap(({ details }) => [details?.previousContactId, details?.assignedContactId])
      .filter((value) => value && mongoose.isValidObjectId(value));
    const contacts = contactIds.length
      ? await Contact.find({ _id: { $in: contactIds } }).select('fullName').lean()
      : [];
    const names = new Map(contacts.map(({ _id, fullName }) => [_id.toString(), fullName]));
    const activity = events.slice(0, ACTIVITY_PAGE).map(({ _id, action, createdAt, user, task, details = {} }) => ({
      _id, action, createdAt, user, task,
      details: 'assignedContactId' in details
        ? { previousValue: names.get(String(details.previousContactId)) || null, newValue: names.get(String(details.assignedContactId)) || null }
        : details
    }));
    res.status(200).json({ status: 'success', data: { activity, hasMore: events.length > ACTIVITY_PAGE } });
  }),

  renameGroup: wrap(async (req, res) => {
    const from = text(req.body?.from);
    const to = text(req.body?.to);
    if (!from || !to || to.length > 80) throw new AppError('Group name must be 1 to 80 characters.', 400);
    const project = projectOf(req.body.project);
    const result = await Task.updateMany(
      { groupTitle: from, ...(project ? { project } : {}) },
      { $set: { groupTitle: to } }
    );
    // "All boards" shares its tasks with every board, so their saved groups follow the new name
    const boards = [project];
    if (project && !await Task.exists({ groupTitle: from })) boards.push(null);
    const savedBoards = await BoardGroups.find(project ? { project: { $in: boards } } : {});
    for (const saved of savedBoards) {
      const index = saved.groups.findIndex(({ title }) => title === from);
      if (index < 0) continue;
      // Renaming to a group that already exists joins the two
      if (saved.groups.some(({ title }) => title === to)) saved.groups.splice(index, 1);
      else saved.groups[index].title = to;
      await saved.save();
    }
    res.status(200).json({ status: 'success', data: { updated: result.modifiedCount } });
  }),

  getAutomations: wrap(async (req, res) => {
    const automations = await Automation.find().sort({ createdAt: -1 }).populate('project', 'name').lean();
    res.status(200).json({ status: 'success', data: { automations } });
  }),

  saveAutomation: wrap(async (req, res) => {
    await loadTaskStatuses();
    const problem = validateAutomation(req.body || {}, await BoardColumn.find().lean());
    if (problem) throw new AppError(problem, 400);
    const { name, trigger, conditions = [], actions } = req.body;
    const hasColumn = ['column_changed', 'date_arrives'].includes(trigger.type);
    const fields = {
      name: name.trim().slice(0, 120),
      project: projectOf(req.body.project),
      trigger: {
        type: trigger.type,
        value: ['status_changed', 'priority_changed', 'column_changed'].includes(trigger.type) ? text(trigger.value) : '',
        column: hasColumn ? text(trigger.column) : '',
        days: trigger.type === 'date_arrives' ? trigger.days : 0
      },
      conditions: conditions.map(({ field, isNot, value }) => ({ field, isNot: isNot === true, value: text(value).slice(0, 200) })),
      actions: actions.map(({ type, value, column, text: words }) => ({
        type,
        value: text(value).slice(0, 200),
        column: type === 'set_column' ? text(column) : '',
        text: ['post_update', 'notify_contact', 'notify_assigned'].includes(type) ? text(words).slice(0, 1000) : ''
      }))
    };
    let automation;
    if (req.params.id) {
      automation = await Automation.findById(requireId(req.params.id, 'automation'));
      if (!automation) throw new AppError('Automation not found.', 404);
      automation.set({ ...fields, activeSince: new Date(), lastError: null });
      await automation.save();
    } else {
      automation = await Automation.create({ ...fields, createdBy: req.user._id });
    }
    await automation.populate('project', 'name');
    res.status(req.params.id ? 200 : 201).json({ status: 'success', data: { automation } });
  }),

  toggleAutomation: wrap(async (req, res) => {
    if (typeof req.body?.isActive !== 'boolean') throw new AppError('isActive must be true or false.', 400);
    const automation = await Automation.findByIdAndUpdate(
      requireId(req.params.id, 'automation'),
      { $set: { isActive: req.body.isActive, ...(req.body.isActive ? { activeSince: new Date() } : {}) } },
      { new: true }
    ).populate('project', 'name');
    if (!automation) throw new AppError('Automation not found.', 404);
    res.status(200).json({ status: 'success', data: { automation } });
  }),

  deleteAutomation: wrap(async (req, res) => {
    const automation = await Automation.findByIdAndDelete(requireId(req.params.id, 'automation'));
    if (!automation) throw new AppError('Automation not found.', 404);
    await AutomationRun.deleteMany({ automation: automation._id });
    res.status(200).json({ status: 'success', message: 'Automation deleted.' });
  }),

  /** The latest runs, of all automations or of one. */
  getAutomationRuns: wrap(async (req, res) => {
    const filter = req.query.automation ? { automation: requireId(req.query.automation, 'automation') } : {};
    const runs = await AutomationRun.find(filter).sort({ ranAt: -1 }).limit(100).lean();
    res.status(200).json({ status: 'success', data: { runs } });
  })
};

export default boardController;
