import { Task } from '../models/task.model.js';

const MAX_KEY_ATTEMPTS = 5;

/** Create with the next free key, trying again if another task takes that key first. */
export const createWithTaskKey = async (project, fields) => {
  const prefix = project?.projectKey || 'TASK';
  let number = await Task.countDocuments({ project: project?._id || null });
  for (let attempt = 1; ; attempt += 1) {
    do { number += 1; } while (await Task.exists({ taskKey: `${prefix}-${number}` }));
    try {
      return await Task.create({ ...fields, taskKey: `${prefix}-${number}` });
    } catch (error) {
      const keyTaken = error.code === 11000 && error.keyPattern?.taskKey;
      if (!keyTaken || attempt >= MAX_KEY_ATTEMPTS) throw error;
    }
  }
};
