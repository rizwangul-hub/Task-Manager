import { Task } from '../models/task.model.js';
import { TaskEvent } from '../models/taskEvent.model.js';
import { taskAccess } from '../services/access.service.js';
import { AppError } from '../middleware/errorHandler.js';

export const taskEventController = {
  /**
   * Get chronological activity timeline for a task
   * GET /api/tasks/:id/activity
   */
  getTaskActivity: async (req, res, next) => {
    const { id } = req.params;

    try {
      const task = await Task.findById(id).populate('project', 'manager members access');
      if (!task) {
        return next(new AppError('Task not found.', 404));
      }

      if (!await taskAccess(req.user, task)) return next(new AppError('Access denied: You are not authorized to view this task activity.', 403));

      const events = await TaskEvent.find({ task: id })
        .sort({ createdAt: -1 })
        .populate('user', 'name email role')
        .limit(100);

      res.status(200).json({
        status: 'success',
        data: {
          activity: events.map((e) => e.toJSON())
        }
      });
    } catch (error) {
      next(error);
    }
  }
};

export default taskEventController;
