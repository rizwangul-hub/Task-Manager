import cron from 'node-cron';
import { Task, TASK_STATUSES } from '../models/task.model.js';
import { NotificationOutbox, OUTBOX_STATUSES } from '../models/notificationOutbox.model.js';
import { Notification, NOTIFICATION_TYPES, EMAIL_DELIVERY_STATUSES } from '../models/notification.model.js';
import { notificationService } from './notification.service.js';
import { emailService } from './email.service.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { taskAssignmentNotificationService } from './taskAssignmentNotification.service.js';
import { taskAssignmentEmailService } from './taskAssignmentEmail.service.js';
import { runOverdueAutomations } from './automation.service.js';
import { runRepeatSchedules } from './repeat.service.js';
import { startOfDay } from '../utils/day.js';

let cronTask = null;
let taskWhatsAppOutboxTimer = null;

export async function checkDeadlinesAndOverdue() {
  const now = new Date();
  const next24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const adminEmail = process.env.INITIAL_ADMIN_EMAIL || env.EMAIL.emailUser;
  let sentCount = 0;

  for (const [alertType, query, isOverdue] of [
    [
      'deadlineAlertSent',
      {
        dueDate: { $gte: startOfDay(now), $lte: next24Hours },
        deadlineAlertSent: { $ne: true }
      },
      false
    ],
    [
      'overdueAlertSent',
      {
        dueDate: { $lt: startOfDay(now) },
        overdueAlertSent: { $ne: true }
      },
      true
    ]
  ]) {
    const tasks = await Task.find({
      ...query,
      isArchived: false,
      status: { $nin: [TASK_STATUSES.DONE, 'Completed'] }
    })
      .select('+alertEmailsSentTo')
      .populate('assignees', 'name email')
      .populate('assignedContact', 'fullName email isActive')
      .populate('creator', 'name email')
      .populate('project', 'name')
      .limit(500);

    for (const task of tasks) {
      const contact = task.assignedContact?.isActive ? task.assignedContact : null;
      const contactEmail = contact?.email?.trim().toLowerCase();
      const recipients = [...new Set([
        contactEmail,
        ...(task.assignees || []).map((assignee) => assignee.email),
        task.creator?.email,
        adminEmail,
        env.EMAIL?.emailUser
      ].map((email) => email?.trim().toLowerCase()).filter(Boolean))];

      if (!recipients.length) {
        logger.warn(`[SCHEDULER] No email recipient available for ${alertType} task ${task.taskKey}.`);
        continue;
      }

      const details = {
        taskTitle: task.title,
        taskKey: task.taskKey,
        projectName: task.project?.name || '',
        dueDate: new Date(task.dueDate).toLocaleDateString('en-GB', {
          day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
        }),
        isOverdue
      };
      const alreadyTold = new Set(task.alertEmailsSentTo || []);
      const told = [];
      let allEmailsSent = true;

      for (const recipient of recipients) {
        const mark = `${alertType}:${recipient}`;
        if (alreadyTold.has(mark)) continue;
        // Contacts have no login, so their email carries no link to the app
        const template = recipient === contactEmail
          ? emailService.templates.contactDueReminder({ ...details, contactName: contact.fullName })
          : emailService.templates.dueReminder({
              ...details,
              projectName: details.projectName || 'Project',
              actionUrl: `${env.FRONTEND_URL}/all-tasks`
            });
        try {
          const result = await emailService.sendEmail({ to: recipient, ...template });
          if (result.success) {
            sentCount++;
            told.push(mark);
          } else {
            allEmailsSent = false;
            logger.warn(`[SCHEDULER] ${alertType} email was not sent for task ${task.taskKey}: ${result.reason || 'unknown reason'}.`);
          }
        } catch (error) {
          allEmailsSent = false;
          logger.error(`[SCHEDULER] ${alertType} email failed for task ${task.taskKey}: ${error.message}`);
        }
      }

      // Remember who was told, so a retry only goes to the addresses that failed
      if (told.length || allEmailsSent) {
        await Task.updateOne(
          { _id: task._id, dueDate: task.dueDate },
          {
            $addToSet: { alertEmailsSentTo: { $each: told } },
            ...(allEmailsSent ? { $set: { [alertType]: true } } : {})
          }
        );
      }
    }
  }

  return { sentCount };
}

export const schedulerService = {
  /**
   * Run one pass of upcoming due date reminders and overdue alerts
   */
  runDueRemindersCheck: async () => {
    logger.info('[SCHEDULER] Checking for upcoming deadlines and overdue tasks...');
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const dueSoonWindow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    let processedCount = 0;

    try {
      const emailAlerts = await checkDeadlinesAndOverdue();

      // 1. Process Overdue Tasks: dueDate before today, status != Done, isArchived != true
      const overdueTasks = await Task.find({
        isArchived: false,
        status: { $ne: TASK_STATUSES.DONE },
        dueDate: { $ne: null, $lt: startOfDay(now) }
      })
        .populate('project', 'name')
        .limit(100);

      for (const task of overdueTasks) {
        if (!task.assignees || task.assignees.length === 0) continue;

        for (const assignee of task.assignees) {
          const recipientId = assignee._id ? assignee._id.toString() : assignee.toString();
          const dedupKey = `overdue-${task._id}-${recipientId}-${todayStr}`;

          const emailTemplate = emailService.templates.dueReminder({
            taskTitle: task.title,
            taskKey: task.taskKey,
            projectName: task.project?.name || 'Project',
            dueDate: new Date(task.dueDate).toLocaleDateString(),
            isOverdue: true,
            actionUrl: `${env.FRONTEND_URL}/all-tasks`
          });

          await notificationService.dispatch({
            recipientId,
            type: NOTIFICATION_TYPES.TASK_OVERDUE,
            title: `OVERDUE: Task ${task.taskKey}`,
            message: `Deliverable "${task.title}" is overdue (due: ${new Date(task.dueDate).toLocaleDateString()}).`,
            taskId: task._id,
            projectId: task.project?._id || task.project,
            dedupKey,
            emailTemplate,
            channel: 'IN_APP'
          });
          processedCount++;
        }
      }

      // 2. Process one-time 24-hour warnings for tasks not previously reminded.
      const upcomingTasks = await Task.find({
        isArchived: false,
        reminderSent: false,
        status: { $ne: TASK_STATUSES.DONE },
        dueDate: { $gte: startOfDay(now), $lte: dueSoonWindow }
      })
        .populate('project', 'name projectKey')
        .limit(500);

      for (const task of upcomingTasks) {
        if (!task.assignees || task.assignees.length === 0) continue;

        for (const assignee of task.assignees) {
          const recipientId = assignee._id ? assignee._id.toString() : assignee.toString();
          const dedupKey = `deadline-near-${task._id}-${recipientId}`;

          const emailTemplate = emailService.templates.dueReminder({
            taskTitle: task.title,
            taskKey: task.taskKey,
            projectName: task.project?.name || 'Project',
            dueDate: new Date(task.dueDate).toLocaleDateString(),
            isOverdue: false,
            actionUrl: `${env.FRONTEND_URL}/all-tasks`
          });

          await notificationService.dispatch({
            recipientId,
            type: NOTIFICATION_TYPES.DEADLINE_NEAR,
            title: `Reminder: Task ${task.taskKey} due soon`,
            message: `Deliverable "${task.title}" is due within 24 hours (${new Date(task.dueDate).toLocaleString()}).`,
            taskId: task._id,
            projectId: task.project?._id || task.project,
            dedupKey,
            emailTemplate,
            channel: 'IN_APP'
          });
          processedCount++;
        }

        await Task.updateOne(
          { _id: task._id, reminderSent: false },
          { $set: { reminderSent: true } }
        );
      }

      logger.info(`[SCHEDULER] Deadline check completed. Dispatched ${processedCount} in-app alerts and sent ${emailAlerts.sentCount} email alert(s).`);
      return { success: true, processedCount, emailAlertsSent: emailAlerts.sentCount };
    } catch (error) {
      logger.error('[SCHEDULER_ERROR] Failed during due reminders check:', error);
      return { success: false, error: error.message };
    }
  },

  /**
   * Process pending outbox retries for failed email notifications
   */
  processOutboxRetries: async () => {
    if (!emailService.isConfigured()) return { processed: 0 };

    try {
      const now = new Date();
      const suppressedWhatsAppJobs = await NotificationOutbox.updateMany(
        {
          notificationType: NOTIFICATION_TYPES.WHATSAPP_TASK_CREATED,
          channel: 'email',
          status: { $in: [OUTBOX_STATUSES.PENDING, OUTBOX_STATUSES.FAILED] }
        },
        {
          $set: {
            status: OUTBOX_STATUSES.FAILED,
            attempts: 3,
            lastError: 'WhatsApp task-creation email notifications are disabled.'
          }
        }
      );
      if (suppressedWhatsAppJobs.modifiedCount) {
        logger.info(`[SCHEDULER] Suppressed ${suppressedWhatsAppJobs.modifiedCount} queued WhatsApp task-creation email(s).`);
      }

      const failedJobs = await NotificationOutbox.find({
        status: { $in: [OUTBOX_STATUSES.PENDING, OUTBOX_STATUSES.FAILED] },
        channel: 'email',
        attempts: { $lt: 3 },
        nextRetryAt: { $lte: now }
      }).limit(20);

      let processed = 0;

      for (const job of failedJobs) {
        job.attempts += 1;
        try {
          const result = await emailService.sendEmail({
            to: job.recipientEmail,
            subject: job.subject,
            html: job.htmlContent,
            text: job.textContent
          });

          if (result.success) {
            job.status = OUTBOX_STATUSES.SENT;
            job.lastError = null;
            if (job.notification) {
              await Notification.updateOne(
                { _id: job.notification },
                { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.SENT } }
              );
            }
          } else {
            job.status = OUTBOX_STATUSES.FAILED;
            job.lastError = 'SMTP is not configured';
            job.nextRetryAt = new Date(Date.now() + 15 * 60 * 1000);
            if (job.notification) {
              await Notification.updateOne(
                { _id: job.notification },
                { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.FAILED } }
              );
            }
          }
        } catch (err) {
          job.status = OUTBOX_STATUSES.FAILED;
          job.lastError = err.message || 'Retry delivery failed';
          job.nextRetryAt = new Date(Date.now() + 15 * 60 * 1000);
          if (job.notification) {
            await Notification.updateOne(
              { _id: job.notification },
              { $set: { emailDeliveryStatus: EMAIL_DELIVERY_STATUSES.FAILED } }
            );
          }
        }
        await job.save();
        processed++;
      }

      return { processed };
    } catch (err) {
      logger.error('[SCHEDULER_ERROR] Outbox retry failure:', err);
      return { processed: 0, error: err.message };
    }
  },

  /**
   * Start recurring background worker
    */
   startScheduler: () => {
     if (!taskWhatsAppOutboxTimer) {
       const processTaskWhatsAppOutbox = () => {
        void taskAssignmentNotificationService.processPending().catch((error) => {
          logger.error('[WA_OUTBOX] Pending assignment notification processing failed:', error);
        });
        void taskAssignmentEmailService.processPending().catch((error) => {
          logger.error('[EMAIL_OUTBOX] Pending assignment email processing failed:', error);
        });
      };
      processTaskWhatsAppOutbox();
      taskWhatsAppOutboxTimer = setInterval(processTaskWhatsAppOutbox, 30 * 1000);
      taskWhatsAppOutboxTimer.unref?.();
    }

    if (!env.SCHEDULER.enabled) {
      logger.info('[SCHEDULER] Background worker disabled via ENABLE_SCHEDULER=false.');
      return;
    }

    if (cronTask) {
      logger.warn('[SCHEDULER] Background scheduler is already running. Skipping redundant start.');
      return;
    }

    const cronExpr = env.SCHEDULER.cronExpr || '0 * * * *';
    logger.info(`[SCHEDULER] Starting background scheduler with schedule: "${cronExpr}"`);

    // Run an initial pass right away on startup so pending deadlines are handled immediately
    void schedulerService.runDueRemindersCheck().catch((err) => {
      logger.error('[SCHEDULER] Initial due reminders check failed:', err);
    });

    const createRepeatingTasks = () => runRepeatSchedules()
      .catch((error) => logger.error('[REPEAT] Repeating tasks check failed:', error));
    void createRepeatingTasks();

    cronTask = cron.schedule(
      cronExpr,
      async () => {
        await schedulerService.runDueRemindersCheck();
        await schedulerService.processOutboxRetries();
        await runOverdueAutomations().catch((error) => logger.error('[AUTOMATION] Overdue check failed:', error));
        await createRepeatingTasks();
      },
      {
        timezone: env.SCHEDULER.timezone || 'UTC'
      }
    );
  },

  /**
   * Check if background worker is currently active
   */
  isRunning: () => Boolean(cronTask),

  /**
   * Stop background scheduler
    */
   stopScheduler: () => {
     if (taskWhatsAppOutboxTimer) {
      clearInterval(taskWhatsAppOutboxTimer);
      taskWhatsAppOutboxTimer = null;
    }
    if (cronTask) {
      cronTask.stop();
      cronTask = null;
      logger.info('[SCHEDULER] Background scheduler stopped.');
    }
  }
};

export default schedulerService;
