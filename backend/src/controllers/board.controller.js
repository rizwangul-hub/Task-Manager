import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { Automation } from '../models/automation.model.js';
import { BoardColumn, COLUMN_TYPES, LABEL_COLORS } from '../models/boardColumn.model.js';
import { Task } from '../models/task.model.js';
import { loadTaskStatuses } from '../models/taskStatus.model.js';
import { USER_ROLES } from '../models/user.model.js';
import { validateAutomation } from '../services/automation.service.js';
import { taskController } from './task.controller.js';
import { AppError } from '../middleware/errorHandler.js';

const MAX_COLUMNS = 40;
const MAX_OPTIONS = 20;
const MAX_BULK_TASKS = 100;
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

/** Undefined means the value does not fit the column. */
export const parseFieldValue = (column, value) => {
  if (value === null || value === '') return null;
  switch (column.type) {
    case 'Text': return typeof value === 'string' ? value.slice(0, 2000) : undefined;
    case 'Number': return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    case 'Date': return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined;
    case 'Checkbox': return typeof value === 'boolean' ? value : undefined;
    case 'Dropdown': return column.options.some((option) => option.label === value) ? value : undefined;
    default: return undefined;
  }
};

/** Run an existing controller for one task, so bulk edits keep its checks, history and notifications. */
const invoke = (handler, req) => new Promise((resolve, reject) => {
  const res = {
    status() { return this; },
    json(body) { resolve(body); return this; }
  };
  Promise.resolve(handler(req, res, (error) => reject(error || new Error('Request was not handled.')))).catch(reject);
});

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
    // Columns created before they were shared keep their key, so their saved values stay visible.
    const key = /^custom_[a-z0-9]{4,20}$/.test(req.body.key || '') ? req.body.key : `custom_${randomBytes(6).toString('hex')}`;
    const existing = await BoardColumn.find().select('key label project').lean();
    if (existing.length >= MAX_COLUMNS) throw new AppError(`You can have up to ${MAX_COLUMNS} columns.`, 400);
    const clash = existing.some((column) => column.key === key ||
      (column.label.toLowerCase() === label.toLowerCase() &&
        (!column.project || !project || String(column.project) === String(project))));
    if (clash) throw new AppError('A column with this name already exists.', 409);
    const column = await BoardColumn.create({ key, label, type, options, project, createdBy: req.user._id });
    res.status(201).json({ status: 'success', data: { column } });
  }),

  deleteColumn: wrap(async (req, res) => {
    const column = await BoardColumn.findByIdAndDelete(requireId(req.params.id, 'column'));
    if (!column) throw new AppError('Column not found.', 404);
    await Task.updateMany({ 'customFields.key': column.key }, { $pull: { customFields: { key: column.key } } });
    res.status(200).json({ status: 'success', message: 'Column deleted.' });
  }),

  /** Change one cell without touching the other cells of the row. */
  setTaskField: wrap(async (req, res) => {
    const id = requireId(req.params.id, 'task');
    const [task, column] = await Promise.all([
      Task.findById(id).select('assignees project'),
      BoardColumn.findOne({ key: text(req.body?.key) })
    ]);
    if (!task) throw new AppError('Task not found.', 404);
    if (!column) throw new AppError('Column not found.', 404);
    if (req.user.role === USER_ROLES.MEMBER &&
        !task.assignees.some((assignee) => assignee.toString() === req.user._id.toString())) {
      throw new AppError('Access forbidden: You cannot edit this task.', 403);
    }
    if (column.project && String(column.project) !== String(task.project)) {
      throw new AppError('This column belongs to another board.', 400);
    }
    const value = parseFieldValue(column, req.body.value);
    if (value === undefined) throw new AppError(`Invalid value for the '${column.label}' column.`, 400);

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
    res.status(200).json({ status: 'success', data: { key: column.key, value } });
  }),

  bulkUpdate: wrap(async (req, res) => {
    const { ids, changes } = req.body || {};
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_BULK_TASKS || !ids.every((id) => mongoose.isValidObjectId(id))) {
      throw new AppError(`Select between 1 and ${MAX_BULK_TASKS} tasks.`, 400);
    }
    const allowed = ['status', 'priority', 'contactId', 'dueDate', 'groupTitle', 'isArchived'];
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

  renameGroup: wrap(async (req, res) => {
    const from = text(req.body?.from);
    const to = text(req.body?.to);
    if (!from || !to || to.length > 80) throw new AppError('Group name must be 1 to 80 characters.', 400);
    const project = projectOf(req.body.project);
    const result = await Task.updateMany(
      { groupTitle: from, ...(project ? { project } : {}) },
      { $set: { groupTitle: to } }
    );
    res.status(200).json({ status: 'success', data: { updated: result.modifiedCount } });
  }),

  getAutomations: wrap(async (req, res) => {
    const automations = await Automation.find().sort({ createdAt: -1 }).populate('project', 'name').lean();
    res.status(200).json({ status: 'success', data: { automations } });
  }),

  saveAutomation: wrap(async (req, res) => {
    await loadTaskStatuses();
    const problem = validateAutomation(req.body || {});
    if (problem) throw new AppError(problem, 400);
    const { name, trigger, actions } = req.body;
    const fields = {
      name: name.trim().slice(0, 120),
      project: projectOf(req.body.project),
      trigger: { type: trigger.type, value: trigger.type === 'status_changed' ? text(trigger.value) : '' },
      actions: actions.map(({ type, value }) => ({ type, value: text(value).slice(0, 200) }))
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
    res.status(200).json({ status: 'success', message: 'Automation deleted.' });
  })
};

export default boardController;
