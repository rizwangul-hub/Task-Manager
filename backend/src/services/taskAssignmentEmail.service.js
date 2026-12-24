import mongoose from 'mongoose';
import { Contact } from '../models/contact.model.js';
import { Task } from '../models/task.model.js';
import { TaskEmailNotification, TASK_EMAIL_STATUSES } from '../models/taskEmailNotification.model.js';
import { emailService } from './email.service.js';
import { logger } from '../utils/logger.js';

const MAX_ATTEMPTS = 5;
const STALE_PROCESSING_MS = 5 * 60 * 1000;

const dueFilter = () => ({
  $or: [
    { status: TASK_EMAIL_STATUSES.PENDING, nextAttemptAt: { $lte: new Date() } },
    {
      status: TASK_EMAIL_STATUSES.PROCESSING,
      processingStartedAt: { $lt: new Date(Date.now() - STALE_PROCESSING_MS) }
    }
  ]
});

export const createTaskAssignmentEmailService = ({
  notificationModel = TaskEmailNotification,
  contactModel = Contact,
  taskModel = Task,
  sendEmail = (message) => emailService.sendEmail(message),
  serviceLogger = logger
} = {}) => {
  const isAvailable = () =>
    notificationModel !== TaskEmailNotification || mongoose.connection?.readyState === 1;

  const deliver = async (notificationId) => {
    const notification = await notificationModel.findOneAndUpdate(
      { _id: notificationId, ...dueFilter() },
      {
        $set: { status: TASK_EMAIL_STATUSES.PROCESSING, processingStartedAt: new Date() },
        $inc: { attempts: 1 }
      },
      { new: true }
    );
    if (!notification) return;

    let failure = null;
    let canRetry = true;
    try {
      const [task, contact] = await Promise.all([
        taskModel.findById(notification.task).populate('project', 'name'),
        contactModel.findById(notification.contact)
      ]);
      if (!task || !contact) {
        canRetry = false;
        throw new Error(task ? 'Assigned contact no longer exists.' : 'Assigned task no longer exists.');
      }
      const template = emailService.templates.contactTaskAssigned({
        contactName: notification.contactName,
        taskTitle: task.title,
        taskKey: task.taskKey,
        description: task.description,
        projectName: task.project?.name || '',
        assignedBy: task.whatsappSender?.name || '',
        priority: task.priority,
        dueDate: task.dueDate
          ? new Date(task.dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
          : '',
        attachments: task.attachments || []
      });
      const result = await sendEmail({ to: notification.recipientEmail, ...template });
      if (!result?.success) {
        failure = result?.reason === 'unconfigured' ? 'Email is not configured on the server.' : (result?.reason || 'Email was not sent.');
      }
    } catch (error) {
      failure = error.message || 'Email was not sent.';
    }

    notification.processingStartedAt = null;
    notification.failureReason = failure;
    if (!failure) {
      notification.status = TASK_EMAIL_STATUSES.SENT;
      notification.sentAt = new Date();
    } else if (canRetry && notification.attempts < MAX_ATTEMPTS) {
      notification.status = TASK_EMAIL_STATUSES.PENDING;
      notification.nextAttemptAt = new Date(Date.now() + 60 * 1000 * (2 ** (notification.attempts - 1)));
      serviceLogger.warn(`[EMAIL_OUTBOX] Assignment email ${notification._id} will retry: ${failure}`);
    } else {
      notification.status = TASK_EMAIL_STATUSES.FAILED;
      serviceLogger.error(`[EMAIL_OUTBOX] Assignment email ${notification._id} failed: ${failure}`);
    }
    await notification.save();
  };

  const deliverInBackground = (id) => {
    void deliver(id).catch((error) => {
      serviceLogger.error(`[EMAIL_OUTBOX] Assignment email dispatch failed: ${error.message}`);
    });
  };

  return {
    deliver,

    enqueue: async (task, contact) => {
      if (!task?.contactAssignmentId || !contact?.email || !isAvailable()) return null;
      try {
        const notification = await notificationModel.create({
          task: task._id,
          contact: contact._id,
          contactName: contact.fullName,
          recipientEmail: contact.email,
          assignmentId: task.contactAssignmentId
        });
        deliverInBackground(notification._id);
        return notification;
      } catch (error) {
        if (error.code !== 11000) {
          serviceLogger.error(`[EMAIL_OUTBOX] Could not queue assignment email: ${error.message}`);
        }
        return null;
      }
    },

    processPending: async () => {
      if (!isAvailable()) return 0;
      const pending = await notificationModel.find(dueFilter()).select('_id').limit(25);
      await Promise.all(pending.map(({ _id }) => deliver(_id)));
      return pending.length;
    },

    retry: async (taskId, notificationId) => {
      const notification = await notificationModel.findOneAndUpdate(
        { _id: notificationId, task: taskId, status: TASK_EMAIL_STATUSES.FAILED },
        {
          $set: {
            status: TASK_EMAIL_STATUSES.PENDING,
            attempts: 0,
            failureReason: null,
            nextAttemptAt: new Date()
          }
        },
        { new: true }
      );
      if (notification) deliverInBackground(notification._id);
      return notification;
    },

    getForTask: async (taskId) => {
      if (!isAvailable()) return [];
      return notificationModel.find({ task: taskId }).sort({ createdAt: -1 }).limit(100);
    }
  };
};

export const taskAssignmentEmailService = createTaskAssignmentEmailService();
export default taskAssignmentEmailService;
