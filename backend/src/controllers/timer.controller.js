import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler.js';
import { RunningTimer } from '../models/runningTimer.model.js';
import { Task } from '../models/task.model.js';
import { USER_ROLES } from '../models/user.model.js';
import { logTime } from '../services/timeLog.service.js';

const MAX_MINUTES = 1440;
const wrap = (handler) => (req, res, next) => handler(req, res).catch(next);

const describe = (timer, task) => timer && {
  task: { _id: timer.task, title: task?.title, taskKey: task?.taskKey },
  // The clock of the browser can be wrong, so send how long it has run
  elapsedMs: Math.max(0, Date.now() - timer.startedAt.getTime())
};

/** Stop the person's timer and save its time. Under half a minute counts as a mistaken click. */
const stopTimer = async (user) => {
  // Removing it first means two clicks at once cannot save the time twice
  const timer = await RunningTimer.findOneAndDelete({ user: user._id });
  if (!timer) return null;
  const elapsedMs = Date.now() - timer.startedAt.getTime();
  const task = await Task.findById(timer.task);
  if (!task || elapsedMs < 30_000) return { taskId: timer.task, title: task?.title, minutes: 0 };
  const minutes = Math.min(MAX_MINUTES, Math.max(1, Math.round(elapsedMs / 60_000)));
  try {
    await logTime({ task, user, minutes, description: 'Timer', date: timer.startedAt });
  } catch (error) {
    await RunningTimer.create({ user: user._id, task: timer.task, startedAt: timer.startedAt }).catch(() => {});
    throw error;
  }
  return {
    taskId: task._id, title: task.title, minutes, isCapped: elapsedMs > MAX_MINUTES * 60_000,
    totalTimeSpentMinutes: task.totalTimeSpentMinutes
  };
};

export const timerController = {
  getTimer: wrap(async (req, res) => {
    const timer = await RunningTimer.findOne({ user: req.user._id }).lean();
    const task = timer && await Task.findById(timer.task).select('title taskKey').lean();
    res.status(200).json({ status: 'success', data: { timer: describe(timer, task) } });
  }),

  startTimer: wrap(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) throw new AppError('Invalid task ID.', 400);
    const task = await Task.findById(id).select('title taskKey assignees isArchived').lean();
    if (!task || task.isArchived) throw new AppError('Task not found.', 404);
    if (req.user.role === USER_ROLES.MEMBER &&
      !task.assignees?.some((assignee) => assignee.toString() === req.user._id.toString())) {
      throw new AppError('You can only time tasks assigned to you.', 403);
    }
    const running = await RunningTimer.findOne({ user: req.user._id }).lean();
    if (running?.task.toString() === id) {
      return res.status(200).json({ status: 'success', data: { timer: describe(running, task), stopped: null } });
    }
    const stopped = await stopTimer(req.user);
    try {
      const timer = await RunningTimer.create({ user: req.user._id, task: id, startedAt: new Date() });
      return res.status(201).json({ status: 'success', data: { timer: describe(timer, task), stopped } });
    } catch (error) {
      if (error.code === 11000) throw new AppError('A timer was just started in another window.', 409);
      throw error;
    }
  }),

  stopTimer: wrap(async (req, res) => {
    res.status(200).json({ status: 'success', data: { timer: null, stopped: await stopTimer(req.user) } });
  })
};

export default timerController;
