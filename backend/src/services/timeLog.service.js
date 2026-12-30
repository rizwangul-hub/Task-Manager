import { Task } from '../models/task.model.js';
import { TaskEvent, TASK_EVENT_ACTIONS } from '../models/taskEvent.model.js';
import { TimeEntry } from '../models/timeEntry.model.js';

/** The total always comes from the entries, so it cannot drift away from them. */
export const refreshTotalTime = async (task) => {
  const [sum] = await TimeEntry.aggregate([
    { $match: { task: task._id } },
    { $group: { _id: null, minutes: { $sum: '$durationMinutes' } } }
  ]);
  task.totalTimeSpentMinutes = sum?.minutes || 0;
  await Task.updateOne({ _id: task._id }, { $set: { totalTimeSpentMinutes: task.totalTimeSpentMinutes } });
  return task.totalTimeSpentMinutes;
};

export const logTime = async ({ task, user, minutes, description, date }) => {
  const project = task.project?._id || task.project || null;
  const entry = await TimeEntry.create({ task: task._id, project, user: user._id, durationMinutes: minutes, description, date });
  await refreshTotalTime(task);
  await TaskEvent.logEvent({
    task: task._id,
    project,
    user: user._id,
    action: TASK_EVENT_ACTIONS.TIME_LOGGED,
    details: { entryId: entry._id, durationMinutes: minutes, description }
  });
  return entry;
};
