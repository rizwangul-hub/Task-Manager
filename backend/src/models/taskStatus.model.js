import mongoose from 'mongoose';
import { LABEL_COLORS } from './boardColumn.model.js';

export const STATUS_CATEGORIES = ['todo', 'active', 'stuck', 'done'];
/** New tasks start in 'To Do' and reports count 'Done' as finished, so these two are always available. */
export const REQUIRED_STATUSES = ['To Do', 'Done'];

/** Tasks store the key. The label is only what people see, so renaming never changes a task. */
export const DEFAULT_STATUSES = [
  ['Backlog', 'gray', 'todo'],
  ['To Do', 'blue', 'todo'],
  ['Working on it', 'orange', 'active'],
  ['In Progress', 'orange', 'active'],
  ['Stuck', 'red', 'stuck'],
  ['Blocked', 'red', 'stuck'],
  ['In Review', 'purple', 'active'],
  ['Applied', 'purple', 'active'],
  ['Done', 'green', 'done']
].map(([key, color, category]) => ({ key, label: key, color, category, isHidden: false, isBuiltIn: true }));

const taskStatusSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    label: { type: String, required: true, trim: true, maxlength: 40 },
    color: { type: String, enum: LABEL_COLORS, default: 'gray' },
    category: { type: String, enum: STATUS_CATEGORIES, default: 'active' },
    isHidden: { type: Boolean, default: false },
    order: { type: Number, default: 0 }
  },
  { timestamps: true }
);

export const TaskStatus = mongoose.models.TaskStatus || mongoose.model('TaskStatus', taskStatusSchema);

let statuses = DEFAULT_STATUSES;

export const getTaskStatuses = () => statuses;
export const isTaskStatus = (key) => statuses.some((status) => status.key === key);
export const statusLabel = (key) => statuses.find((status) => status.key === key)?.label || key;
export const statusKeysIn = (...categories) =>
  statuses.filter((status) => categories.includes(status.category)).map((status) => status.key);

export const loadTaskStatuses = async () => {
  if (mongoose.connection.readyState !== 1) return statuses;
  const saved = await TaskStatus.find().sort({ order: 1 }).lean();
  const builtIn = new Map(DEFAULT_STATUSES.map((status) => [status.key, status]));
  statuses = [
    ...saved.map(({ key, label, color, category, isHidden }) => ({
      key,
      label,
      color,
      category: builtIn.get(key)?.category || category,
      isHidden: Boolean(isHidden),
      isBuiltIn: builtIn.has(key)
    })),
    ...DEFAULT_STATUSES.filter(({ key }) => !saved.some((status) => status.key === key))
  ];
  return statuses;
};

/** Looks again in the database first, because another server process may have added the status. */
export const isKnownStatus = async (key) => {
  if (typeof key !== 'string' || !key) return false;
  if (isTaskStatus(key)) return true;
  await loadTaskStatuses();
  return isTaskStatus(key);
};

export default TaskStatus;
