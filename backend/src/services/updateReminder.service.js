import { Comment } from '../models/comment.model.js';
import { NOTIFICATION_TYPES } from '../models/notification.model.js';
import { Task } from '../models/task.model.js';
import { UpdateReminder } from '../models/updateReminder.model.js';
import { User } from '../models/user.model.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';
import { taskAccess } from './access.service.js';
import { emailService } from './email.service.js';
import { notificationService, taskUrl } from './notification.service.js';
import { whatsappReminderService } from './whatsappReminder.service.js';

const DAY = 24 * 60 * 60 * 1000;
const RETRY_AFTER = 10 * 60 * 1000;
const AT_ONCE = 50;

export const parseRemindAt = (value, now = new Date()) => {
  const at = typeof value === 'string' ? new Date(value) : new Date(NaN);
  if (Number.isNaN(at.getTime())) throw new AppError('Choose a date and time for the reminder.', 400);
  if (at <= now) throw new AppError('Choose a time that is still to come.', 400);
  if (at - now > 2 * 365 * DAY) throw new AppError('A reminder can be at most two years ahead.', 400);
  return at;
};

/** True when it was handled, also when there is nothing left to remind about. */
const remind = async ({ _id, user: userId, comment: commentId, task: taskId, remindAt }) => {
  const [user, comment, task] = await Promise.all([
    User.findById(userId),
    Comment.findById(commentId).populate('author', 'name').lean(),
    Task.findById(taskId).populate('project', 'name manager members access').lean()
  ]);
  if (!user?.isActive || !comment || !task || task.isArchived || !await taskAccess(user, task)) return true;

  const author = comment.author?.name || 'A teammate';
  const snippet = comment.content.slice(0, 500);
  const key = `update-reminder-${_id}-${remindAt.getTime()}`;
  const alert = await notificationService.dispatch({
    recipientId: user._id,
    type: NOTIFICATION_TYPES.TASK_REMINDER,
    title: `Reminder: ${task.title}`.slice(0, 200),
    message: `${author} wrote: "${snippet.slice(0, 160)}"`,
    taskId: task._id,
    projectId: task.project?._id || null,
    dedupKey: key,
    emailTemplate: emailService.templates.updateReminder({
      taskTitle: task.title, taskKey: task.taskKey, authorName: author, snippet, actionUrl: `${taskUrl(task, 'comments')}&update=${comment._id}`
    })
  });
  if (!alert) return false;
  await whatsappReminderService.collect([{ key, text: `${task.title}: "${snippet.slice(0, 160)}"`, users: [user] }]);
  return true;
};

/** Runs every minute. Each reminder is claimed first, so two servers never send the same one. */
export const runUpdateReminders = async (now = new Date()) => {
  const free = { $or: [{ claimedAt: null }, { claimedAt: { $lt: new Date(now.getTime() - RETRY_AFTER) } }] };
  const due = await UpdateReminder.find({ remindAt: { $lte: now }, ...free }).sort({ remindAt: 1 }).limit(AT_ONCE).lean();
  let sent = 0;
  for (const reminder of due) {
    const same = { _id: reminder._id, remindAt: reminder.remindAt };
    if (!(await UpdateReminder.updateOne({ ...same, ...free }, { $set: { claimedAt: now } })).modifiedCount) continue;
    try {
      // One that keeps failing is given up after a day
      if (!await remind(reminder) && now - reminder.remindAt < DAY) continue;
      await UpdateReminder.deleteOne(same);
      sent += 1;
    } catch (error) {
      logger.error(`[UPDATE_REMINDER] Could not send a reminder: ${error.message}`);
    }
  }
  if (sent) await whatsappReminderService.deliver();
  return sent;
};
