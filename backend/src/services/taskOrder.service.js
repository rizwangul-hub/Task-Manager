import { Project } from '../models/project.model.js';
import { Task } from '../models/task.model.js';

/**
 * The order people give tasks by dragging. A new task gets the negative of its creation
 * time, so a board nobody arranged shows the newest first. Equal positions fall back to _id.
 */
const quiet = { timestamps: false };
const SHIFT = 1000;
let backfill;

/**
 * Boards were first imported in parts, each placed by its own time, so later parts ended up
 * above earlier ones. Puts them back in their own order, once per board. Tasks someone has
 * dragged since then, or made here, are left alone.
 */
const PART_TIME = 10_000;
export const repairImportOrder = async () => {
  const projects = await Project.find({ importId: { $type: 'string' }, importOrderBase: null }).select('_id').lean();
  for (const { _id: project } of projects) {
    const tasks = await Task.find({ project, importId: { $type: 'string' } }).select('taskKey position').lean();
    const untouched = tasks
      .map(({ _id, taskKey, position }) => {
        const number = Number(taskKey.split('-').at(-1));
        return { _id, number, importedAt: number - position };
      })
      .filter(({ _id, importedAt }) => Number.isInteger(importedAt) && Math.abs(importedAt - _id.getTimestamp().getTime()) < PART_TIME);
    const base = untouched.reduce((first, { importedAt }) => Math.min(first, importedAt), Date.now());
    const moves = untouched
      .filter(({ importedAt }) => importedAt !== base)
      .map(({ _id, number }) => ({ updateOne: { filter: { _id }, update: { $set: { position: number - base } }, timestamps: false } }));
    if (moves.length) await Task.bulkWrite(moves);
    await Project.updateOne({ _id: project }, { $set: { importOrderBase: base } }, quiet);
  }
};

/** Tasks from before this feature have no position yet; done once per server start. */
export const ensurePositions = () => {
  backfill ??= Task.updateMany(
    { position: null },
    [{ $set: { position: { $multiply: [-1, { $toLong: '$createdAt' }] } } }],
    quiet
  ).then(repairImportOrder).catch((error) => {
    backfill = undefined;
    throw error;
  });
  return backfill;
};

const following = ({ _id, position }) => ({ $or: [{ position: { $gt: position } }, { position, _id: { $lt: _id } }] });
const preceding = ({ _id, position }) => ({ $or: [{ position: { $lt: position } }, { position, _id: { $gt: _id } }] });

/** The position right before or after another task, also when tasks in between are hidden by a filter. */
export const positionBeside = async (anchor, side, taskId) => {
  const neighbour = (filter, sort) => Task.findOne({ $and: [filter, { _id: { $ne: taskId } }] }).sort(sort).select('position').lean();
  let lower = anchor;
  let upper = anchor;
  if (side === 'before') {
    lower = await neighbour(preceding(anchor), { position: -1, _id: 1 });
    if (!lower) return anchor.position - 1;
  } else {
    upper = await neighbour(following(anchor), { position: 1, _id: -1 });
    if (!upper) return anchor.position + SHIFT;
  }
  let limit = upper.position;
  if (limit - lower.position < 0.01) {
    // No room left between the two: move everything after the first one along
    await Task.updateMany(following(lower), { $inc: { position: SHIFT } }, quiet);
    limit += SHIFT;
  }
  return (lower.position + limit) / 2;
};

export const setPosition = (taskId, position) => Task.updateOne({ _id: taskId }, { $set: { position } }, quiet);
