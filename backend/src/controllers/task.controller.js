import { Task, REMINDER_DAYS, TASK_STATUSES, TASK_PRIORITIES } from '../models/task.model.js';
import { Comment } from '../models/comment.model.js';
import mongoose from 'mongoose';
import { getTaskStatuses, isKnownStatus, statusKeysIn, statusLabel } from '../models/taskStatus.model.js';
import { Contact } from '../models/contact.model.js';
import { BOARD_LEVELS, Project } from '../models/project.model.js';
import { User, USER_ROLES } from '../models/user.model.js';
import { TaskEvent, TASK_EVENT_ACTIONS } from '../models/taskEvent.model.js';
import { notificationService } from '../services/notification.service.js';
import { emailService } from '../services/email.service.js';
import { env } from '../config/env.js';
import { socketService } from '../services/socket.service.js';
import { taskAssignmentNotificationService } from '../services/taskAssignmentNotification.service.js';
import { taskAssignmentEmailService } from '../services/taskAssignmentEmail.service.js';
import { notifyAssignedContact } from '../services/assignmentNotifier.service.js';
import { runAutomations, runStatusAutomations } from '../services/automation.service.js';
import { sendWhatsAppTaskNotification } from '../services/whatsappService.js';
import { buildCsvString } from '../utils/csv.js';
import {
  ACCESS, assignedToMe, assigneeFields, boardLevel, canEdit, contactFields, contactIdsOf, isManager, taskAccess, visibleTasks
} from '../services/access.service.js';
import { ensurePositions } from '../services/taskOrder.service.js';
import { startOfDay } from '../utils/day.js';
import { AppError } from '../middleware/errorHandler.js';

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Number of subitems, and how many are done, for each parent task. */
const countSubitems = async (taskIds) => {
  if (!taskIds.length) return new Map();
  const counts = await Task.aggregate([
    { $match: { parentTask: { $in: taskIds }, isArchived: false } },
    {
      $group: {
        _id: '$parentTask',
        total: { $sum: 1 },
        done: { $sum: { $cond: [{ $eq: ['$status', TASK_STATUSES.DONE] }, 1, 0] } }
      }
    }
  ]);
  return new Map(counts.map(({ _id, total, done }) => [_id.toString(), { total, done }]));
};

/** The quick date choices of the board. */
const dueFilterQuery = (choice, status) => {
  const today = startOfDay();
  const inDays = (days) => new Date(today.getTime() + days * 86_400_000);
  switch (choice) {
    case 'overdue': return { dueDate: { $lt: today }, status: status || { $ne: TASK_STATUSES.DONE } };
    case 'today': return { dueDate: { $gte: today, $lt: inDays(1) } };
    case 'week': return { dueDate: { $gte: today, $lt: inDays(7) } };
    case 'none': return { dueDate: null };
    default: return {};
  }
};

/** What someone with "edit" on a board may change. Giving work to people stays with managers. */
const BOARD_EDITOR_FIELDS = new Set(['title', 'description', 'status', 'priority', 'startDate', 'dueDate', 'groupTitle', 'reminderDays']);

export const taskController = {
  /**
   * Get tasks with comprehensive filtering, search, and pagination
   * GET /api/tasks
   */
  getTasks: async (req, res, next) => {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
      const skip = (page - 1) * limit;

      const query = {};

      // Archived filter
      query.isArchived = req.query.archived === 'true';

      // Project filter
      if (req.query.project) {
        query.project = req.query.project;
      }

      // Status filter
      if (await isKnownStatus(req.query.status)) {
        query.status = req.query.status;
      }

      // Priority filter
      if (req.query.priority && Object.values(TASK_PRIORITIES).includes(req.query.priority)) {
        query.priority = req.query.priority;
      }

      // Assignee filter
      if (req.query.assignee) {
        if (req.query.assignee === 'me') {
          query.$and = [...(query.$and || []), await assignedToMe(req.user)];
        } else {
          query.assignees = req.query.assignee;
        }
      }
      if (req.query.contactId) {
        if (!mongoose.isValidObjectId(req.query.contactId)) {
          return next(new AppError('Invalid contact filter.', 400));
        }
        query.assignedContact = req.query.contactId;
      }

      // Subitems are shown under their parent, not as separate rows
      const topLevelOnly = req.query.topLevel === 'true';
      if (req.query.parent) {
        if (!mongoose.isValidObjectId(req.query.parent)) {
          return next(new AppError('Invalid parent task.', 400));
        }
        query.parentTask = req.query.parent;
      } else if (topLevelOnly) {
        query.parentTask = null;
      }

      // Search by title or taskKey or description
      if (req.query.search) {
        const regex = new RegExp(escapeRegex(req.query.search).trim(), 'i');
        query.$or = [{ title: regex }, { taskKey: regex }, { description: regex }];
      }

      // Due date quick filters (overdue, today)
      Object.assign(query, dueFilterQuery(req.query.dueFilter, query.status));

      // Date Range Filters (for Calendar, Timeline, & Workspace)
      if (req.query.dueDateFrom || req.query.dueDateTo) {
        query.dueDate = query.dueDate || {};
        if (req.query.dueDateFrom) {
          query.dueDate.$gte = new Date(req.query.dueDateFrom);
        }
        if (req.query.dueDateTo) {
          const toDate = new Date(req.query.dueDateTo);
          toDate.setHours(23, 59, 59, 999);
          query.dueDate.$lte = toDate;
        }
      }

      if (req.query.startDateFrom || req.query.startDateTo) {
        query.startDate = query.startDate || {};
        if (req.query.startDateFrom) {
          query.startDate.$gte = new Date(req.query.startDateFrom);
        }
        if (req.query.startDateTo) {
          const toDate = new Date(req.query.startDateTo);
          toDate.setHours(23, 59, 59, 999);
          query.startDate.$lte = toDate;
        }
      }

      // Unscheduled vs scheduled tasks filter
      if (req.query.hasDates === 'false') {
        query.dueDate = null;
        query.startDate = null;
      } else if (req.query.hasDates === 'true') {
        query.$or = query.$or || [];
        query.$or.push({ dueDate: { $ne: null } }, { startDate: { $ne: null } });
      }

      // Members can see tasks on their boards and tasks given to them.
      const { filter, accessTo } = await visibleTasks(req.user);
      let parentAccess = null;
      if (filter && req.query.parent) {
        // Whoever has a task also has its subitems
        const parent = await Task.findById(req.query.parent).select('assignees assignedContact project').lean();
        parentAccess = parent && accessTo(parent);
        if (!parentAccess) return next(new AppError('Access denied: You are not authorized to view this task.', 403));
      } else if (filter) {
        query.$and = [...(query.$and || []), filter];
      }

      // Dynamic sorting
      const sortBy = req.query.sortBy || req.query.sort || 'createdAt';
      const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;
      const allowedSortFields = ['createdAt', 'updatedAt', 'dueDate', 'startDate', 'priority', 'status', 'title', 'taskKey', 'totalTimeSpentMinutes', 'position'];
      if (sortBy === 'position') await ensurePositions();
      const sort = allowedSortFields.includes(sortBy)
        ? { [sortBy]: sortOrder, _id: -1 }
        : { createdAt: -1 };

      const [tasks, total] = await Promise.all([
        Task.find(query)
          .populate('project', 'name projectKey status')
          .populate('creator', 'name email')
          .populate('assignees', assigneeFields(req.user))
          .populate('assignedContact', contactFields(req.user))
          .sort(sort)
          .skip(skip)
          .limit(limit),
        Task.countDocuments(query)
      ]);
      const taskIds = tasks.map((t) => t._id);
      const [subitems, commentCounts] = await Promise.all([
        topLevelOnly ? countSubitems(taskIds) : Promise.resolve(new Map()),
        taskIds.length
          ? Comment.aggregate([
              { $match: { task: { $in: taskIds } } },
              { $group: { _id: '$task', count: { $sum: 1 } } }
            ]).then((rows) => new Map(rows.map((r) => [r._id.toString(), r.count])))
          : Promise.resolve(new Map())
      ]);

      res.status(200).json({
        status: 'success',
        data: {
          tasks: tasks.map((t) => ({
            ...t.toJSON(),
            access: canEdit(parentAccess) ? parentAccess : accessTo(t),
            commentCount: commentCounts.get(t._id.toString()) || 0,
            ...(topLevelOnly ? { subitems: subitems.get(t._id.toString()) || { total: 0, done: 0 } } : {})
          })),
          pagination: {
            page,
            limit,
            total,
            pages: Math.ceil(total / limit) || 1
          }
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Get task by ID
   * GET /api/tasks/:id
   */
  getTaskById: async (req, res, next) => {
    try {
      const task = await Task.findById(req.params.id)
        .populate('project', 'name projectKey status manager members')
        .populate('creator', 'name email')
        .populate('assignees', assigneeFields(req.user))
        .populate('assignedContact', contactFields(req.user));

      if (!task) {
        return next(new AppError('Task not found.', 404));
      }

      const access = await taskAccess(req.user, task);
      if (!access) return next(new AppError('Access denied: You are not authorized to view this task.', 403));

      // The message history holds phone numbers and addresses
      const [whatsappNotifications, emailNotifications] = access === ACCESS.MANAGE ? await Promise.all([
        taskAssignmentNotificationService.getForTask(task._id),
        taskAssignmentEmailService.getForTask(task._id)
      ]) : [[], []];
      res.status(200).json({
        status: 'success',
        data: {
          task: {
            ...task.toJSON(),
            access,
            whatsappNotifications: whatsappNotifications.map((entry) => entry.toJSON()),
            emailNotifications: emailNotifications.map((entry) => entry.toJSON())
          }
        }
      });
    } catch (error) {
      next(error);
    }
  },

  getWhatsAppNotifications: async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return next(new AppError('Invalid task ID.', 400));
    }
    try {
      const task = await Task.findById(req.params.id)
        .populate('project', 'manager members')
        .select('_id assignees');
      if (!task) return next(new AppError('Task not found.', 404));
      if (!isManager(req.user)) return next(new AppError('Access denied: Only managers can view the message history.', 403));
      const [notifications, emailNotifications] = await Promise.all([
        taskAssignmentNotificationService.getForTask(task._id),
        taskAssignmentEmailService.getForTask(task._id)
      ]);
      res.status(200).json({
        status: 'success',
        data: {
          notifications: notifications.map((item) => item.toJSON()),
          emailNotifications: emailNotifications.map((item) => item.toJSON())
        }
      });
    } catch (error) {
      next(error);
    }
  },

  retryEmailNotification: async (req, res, next) => {
    const { id, notificationId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(notificationId)) {
      return next(new AppError('Invalid task or notification ID.', 400));
    }
    try {
      const notification = await taskAssignmentEmailService.retry(id, notificationId);
      if (!notification) return next(new AppError('No failed email was found to retry.', 404));
      res.status(200).json({ status: 'success', data: { notification: notification.toJSON() } });
    } catch (error) {
      next(error);
    }
  },

  retryWhatsAppNotification: async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return next(new AppError('Invalid task ID.', 400));
    }
    try {
      const task = await Task.findById(req.params.id)
        .populate('project', 'name projectKey')
        .populate('assignees', 'name email role phone whatsappNumber')
        .populate('assignedContact', 'fullName whatsappNumber email jobTitle isActive');

      if (!task) return next(new AppError('Task not found.', 404));

      // Resolve recipient phone number
      let recipient = null;
      let recipientName = 'Team Member';

      if (task.assignedContact?.whatsappNumber) {
        recipient = task.assignedContact.whatsappNumber;
        recipientName = task.assignedContact.fullName || 'Team Member';
      } else if (task.assignees?.length > 0) {
        const assignedUser = task.assignees.find((u) => u.whatsappNumber || u.phone) || task.assignees[0];
        recipient = assignedUser.whatsappNumber || assignedUser.phone;
        recipientName = assignedUser.name || 'Team Member';
      }

      if (!recipient) {
        task.whatsappNotificationStatus = 'failed';
        task.whatsappNotificationError = 'No WhatsApp phone number configured on assigned contact or user.';
        await task.save();
        return res.status(400).json({
          status: 'fail',
          message: task.whatsappNotificationError,
          data: { task: task.toJSON() }
        });
      }

      const messageText = [
        `Hello ${recipientName},`,
        '',
        'You have been assigned a task.',
        '',
        `Task: ${task.title}`,
        `Project: ${task.project?.name || 'Project'}`,
        `Priority: ${task.priority}`,
        `Due Date: ${task.dueDate ? new Date(task.dueDate).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        }) : 'No deadline'}`,
        task.description ? `\nDescription: ${task.description}` : '',
        '',
        'Please review the task details and contact the task manager if you have any questions.',
        '',
        'Thank you.'
      ].filter(Boolean).join('\n');

      const result = await sendWhatsAppTaskNotification(recipient, messageText, {
        taskTitle: task.title
      });

      if (result.success) {
        task.whatsappNotificationStatus = 'sent';
        task.whatsappNotificationSent = true;
        task.whatsappNotificationError = null;
        await task.save();
      } else {
        task.whatsappNotificationStatus = 'failed';
        task.whatsappNotificationSent = false;
        task.whatsappNotificationError = result.error || result.reason;
        await task.save();
      }

      // If notificationId is provided, also update TaskWhatsAppNotification
      if (req.params.notificationId && mongoose.isValidObjectId(req.params.notificationId)) {
        try {
          const { TaskWhatsAppNotification, TASK_WHATSAPP_STATUSES } = await import(
            '../models/taskWhatsAppNotification.model.js'
          );
          await TaskWhatsAppNotification.findByIdAndUpdate(req.params.notificationId, {
            status: result.success ? TASK_WHATSAPP_STATUSES.SENT : TASK_WHATSAPP_STATUSES.FAILED,
            failureReason: result.success ? null : (result.error || result.reason),
            sentAt: result.success ? new Date() : null,
            providerMessageId: result.messageId || null
          });
        } catch {
          // Best effort sync
        }
      }

      res.status(result.success ? 200 : 400).json({
        status: result.success ? 'success' : 'fail',
        message: result.success
          ? 'WhatsApp notification sent successfully.'
          : (result.error || result.reason || 'Failed to dispatch WhatsApp notification.'),
        data: { task: task.toJSON(), result }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Create a new task in a project
   * POST /api/tasks
   */
  createTask: async (req, res, next) => {
    const {
      title,
      description,
      project: requestedProjectId,
      parentTask: parentTaskId,
      groupTitle,
      contactId,
      idempotencyKey,
      assignee,
      assignees,
      status,
      priority,
      startDate,
      dueDate,
      reminderDays
    } = req.body;

    if (typeof title !== 'string' || !title.trim()) {
      return next(new AppError('Task title is required.', 400));
    }
    if (idempotencyKey !== undefined &&
        (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128)) {
      return next(new AppError('Task creation request key is invalid.', 400));
    }

    try {
      if (idempotencyKey) {
        const existing = await Task.findOne({
          creator: req.user._id,
          creationRequestId: idempotencyKey
        })
          .populate('project', 'name projectKey manager members')
          .populate('creator', 'name email')
          .populate('assignees', 'name email role')
          .populate('assignedContact', 'fullName whatsappNumber email jobTitle isActive');
        if (existing) {
          const notifications = await taskAssignmentNotificationService.getForTask(existing._id);
          if (existing.assignedContact) {
            await notifyAssignedContact(existing, existing.assignedContact);
          }
          return res.status(200).json({
            status: 'success',
            message: 'Task creation request was already processed.',
            data: {
              task: {
                ...existing.toJSON(),
                whatsappNotifications: notifications.map((entry) => entry.toJSON())
              }
            }
          });
        }
      }

      let parent = null;
      if (parentTaskId) {
        parent = mongoose.isValidObjectId(parentTaskId) ? await Task.findById(parentTaskId) : null;
        if (!parent || parent.isArchived) return next(new AppError('Parent task not found.', 404));
        if (parent.parentTask) return next(new AppError('A subitem cannot have its own subitems.', 400));
      }
      const projectId = parent ? parent.project : requestedProjectId;
      const isMemberCreating = !isManager(req.user);
      const taskGroup = parent?.groupTitle || (typeof groupTitle === 'string' && groupTitle.trim().slice(0, 80));

      let project = null;
      if (projectId && mongoose.isValidObjectId(projectId)) {
        project = await Project.findById(projectId);
        if (project && project.isArchived) {
          return next(new AppError('Target project has been archived.', 404));
        }
      }

      if (isMemberCreating) {
        if (boardLevel(req.user, project) !== BOARD_LEVELS.EDIT) {
          return next(new AppError('You can only add tasks to boards you may edit.', 403));
        }
        const people = [...(Array.isArray(assignees) ? assignees : []), assignee].filter(Boolean);
        if (people.some((person) => String(person) !== req.user._id.toString()) ||
          (contactId && !(await contactIdsOf(req.user)).includes(String(contactId)))) {
          return next(new AppError('Only managers can give tasks to other people.', 403));
        }
      }

      let assignedContact = null;
      if (contactId) {
        if (!mongoose.isValidObjectId(contactId)) {
          return next(new AppError('Invalid contact selection.', 400));
        }
        assignedContact = await Contact.findOne({ _id: contactId, isActive: true });
        if (!assignedContact) {
          return next(new AppError('Select an active contact before assigning this task.', 400));
        }
      }

      // Managers may assign any active workspace user; assignment grants board visibility.
      const validatedAssigneeIds = [];
      const requestedAssignees = Array.isArray(assignees)
        ? assignees
        : assignee
          ? [assignee]
          : [];
      if (requestedAssignees.length > 0) {
        for (const uid of requestedAssignees) {
          const user = await User.findById(uid);
          if (user && user.isActive) {
            validatedAssigneeIds.push(user._id);
            if (project && !project.members.some((member) => member.toString() === user._id.toString())) {
              project.members.push(user._id);
            }
          }
        }
      }
      if (validatedAssigneeIds.length === 0 && !Object.prototype.hasOwnProperty.call(req.body, 'assignee')) {
        validatedAssigneeIds.push(req.user._id);
      }
      if (project) {
        await project.save();
      }

      // Date validation
      if (startDate && dueDate && new Date(startDate) > new Date(dueDate)) {
        return next(new AppError('Start date cannot be after due date.', 400));
      }

      // Generate incremental taskKey based on existing tasks in project or general workspace
      const prefix = project?.projectKey || 'TASK';
      let count = await Task.countDocuments({ project: project?._id || null });
      let keyCandidate = `${prefix}-${count + 1}`;
      while (await Task.exists({ taskKey: keyCandidate })) {
        count += 1;
        keyCandidate = `${prefix}-${count + 1}`;
      }
      const taskKey = keyCandidate;

      const initialStatus = await isKnownStatus(status) ? status : TASK_STATUSES.TO_DO;

      const task = await Task.create({
        title: title.trim(),
        description: (description || '').trim(),
        project: project?._id || null,
        ...(parent ? { parentTask: parent._id } : {}),
        ...(taskGroup ? { groupTitle: taskGroup } : {}),
        taskKey,
        creator: req.user._id,
        ...(idempotencyKey ? { creationRequestId: idempotencyKey } : {}),
        assignees: validatedAssigneeIds,
        assignedContact: assignedContact?._id || null,
        contactAssignmentId: assignedContact ? new mongoose.Types.ObjectId() : null,
        contactAssignedAt: assignedContact ? new Date() : null,
        status: initialStatus,
        priority: priority && Object.values(TASK_PRIORITIES).includes(priority) ? priority : TASK_PRIORITIES.MEDIUM,
        ...(REMINDER_DAYS.includes(reminderDays) ? { reminderDays } : {}),
        startDate: startDate ? new Date(startDate) : null,
        dueDate: dueDate ? new Date(dueDate) : null,
        completedAt: initialStatus === TASK_STATUSES.DONE ? new Date() : null
      });

      // Audit log event
      await TaskEvent.logEvent({
        task: task._id,
        project: project?._id || null,
        user: req.user._id,
        action: TASK_EVENT_ACTIONS.TASK_CREATED,
        details: {
          title: task.title,
          taskKey: task.taskKey,
          status: task.status,
          priority: task.priority
        }
      });

      const populated = await Task.findById(task._id)
        .populate('project', 'name projectKey manager members')
        .populate('creator', 'name email')
        .populate('assignees', 'name email role phone whatsappNumber')
        .populate('assignedContact', 'fullName whatsappNumber email jobTitle isActive');

      const taskPayload = populated.toJSON();
      await socketService.emitTask(populated, 'task:created', taskPayload);

      // Dispatch notifications to assignees
      if (populated.assignees && populated.assignees.length > 0) {
        await notificationService.notifyTaskAssigned(
          populated,
          req.user,
          populated.assignees.map((a) => a._id || a)
        );
      }

      if (assignedContact) {
        console.info(`[TASK_ASSIGNMENT] Queuing WhatsApp notification for contact ${assignedContact.fullName}.`);
        await notifyAssignedContact(populated, assignedContact, req.user);
      }
      if (!parent) {
        await runAutomations('task_created', task, { actorId: req.user._id });
        if (assignedContact || requestedAssignees.length) await runAutomations('person_assigned', task, { actorId: req.user._id });
      }

      res.status(201).json({
        status: 'success',
        message: 'Task created successfully.',
        data: { task: populated.toJSON() }
      });
    } catch (error) {
      if (error.code === 11000 && idempotencyKey) {
        try {
          const existing = await Task.findOne({
            creator: req.user._id,
            creationRequestId: idempotencyKey
          })
            .populate('project', 'name projectKey manager members')
            .populate('creator', 'name email')
            .populate('assignees', 'name email role')
            .populate('assignedContact', 'fullName whatsappNumber email jobTitle isActive');
          if (existing) {
            const notifications = await taskAssignmentNotificationService.getForTask(existing._id);
            if (existing.assignedContact) {
              await notifyAssignedContact(existing, existing.assignedContact);
            }
            return res.status(200).json({
              status: 'success',
              message: 'Task creation request was already processed.',
              data: {
                task: {
                  ...existing.toJSON(),
                  whatsappNotifications: notifications.map((entry) => entry.toJSON())
                }
              }
            });
          }
        } catch (lookupError) {
          return next(lookupError);
        }
      }
      next(error);
    }
  },

  /**
   * Update task details
   * PUT /api/tasks/:id
   */
  updateTask: async (req, res, next) => {
    const { id } = req.params;
    const {
      title,
      description,
      assignees,
      contactId,
      status,
      priority,
      startDate,
      dueDate,
      groupTitle,
      reminderDays,
      customFields
    } = req.body;

    try {
      const task = await Task.findById(id).populate('project');
      if (!task) {
        return next(new AppError('Task not found.', 404));
      }

      const access = await taskAccess(req.user, task);
      if (!canEdit(access)) {
        return next(new AppError('Access forbidden: You cannot edit this task.', 403));
      }
      const canManageTask = access === ACCESS.MANAGE || access === ACCESS.BOARD;
      if (access === ACCESS.BOARD && Object.keys(req.body).some((field) => !BOARD_EDITOR_FIELDS.has(field))) {
        return next(new AppError('Only managers can give this task to someone else.', 403));
      }

      const prevStatus = task.status;
      const prevPriority = task.priority;
      const prevTitle = task.title;
      const prevGroup = task.groupTitle;
      const prevStartDate = task.startDate ? task.startDate.toISOString().split('T')[0] : null;
      const prevDueDate = task.dueDate ? task.dueDate.toISOString().split('T')[0] : null;
      const prevAssignees = (task.assignees || []).map((a) => a.toString());
      const prevContactId = task.assignedContact?.toString() || '';

      if (!canManageTask) {
        const allowedFields = new Set(['status', 'startDate', 'dueDate', 'customFields']);
        if (Object.keys(req.body).some((field) => !allowedFields.has(field))) {
          return next(new AppError('Members may only update status, dates, and task column values on tasks assigned to them.', 403));
        }
        if (status !== undefined) {
          if (!await isKnownStatus(status)) {
            return next(new AppError('Valid task status is required.', 400));
          }
          task.status = status;
          task.completedAt = status === TASK_STATUSES.DONE ? (task.completedAt || new Date()) : null;
        }
        if (startDate !== undefined) task.startDate = startDate ? new Date(startDate) : null;
        if (dueDate !== undefined) {
          task.dueDate = dueDate ? new Date(dueDate) : null;
          const nextDueDate = task.dueDate && !Number.isNaN(task.dueDate.getTime())
            ? task.dueDate.toISOString().split('T')[0]
            : null;
          if (nextDueDate !== prevDueDate) task.reminderSent = false;
        }
        if (customFields !== undefined) {
          if (!Array.isArray(customFields)) {
            return next(new AppError('Custom fields must be provided as an array.', 400));
          }
          const currentFields = new Map(task.customFields.map((field) => [field.key, field]));
          const incomingValues = new Map();
          for (const field of customFields) {
            if (!field || typeof field.key !== 'string' || !currentFields.has(field.key)) {
              return next(new AppError('Members cannot add or change task column definitions.', 403));
            }
            const definition = currentFields.get(field.key);
            const validValue =
              field.value === null ||
              (definition.type === 'Text' && typeof field.value === 'string') ||
              (definition.type === 'Number' && typeof field.value === 'number' && Number.isFinite(field.value)) ||
              (definition.type === 'Date' && typeof field.value === 'string' && !Number.isNaN(Date.parse(field.value)));
            if (!validValue) {
              return next(new AppError(`Invalid value for the '${definition.label}' column.`, 400));
            }
            incomingValues.set(field.key, field.value);
          }
          for (const [key, value] of incomingValues) currentFields.get(key).value = value;
        }
        if (task.startDate && task.dueDate && task.startDate > task.dueDate) {
          return next(new AppError('Start date cannot be after due date.', 400));
        }
        await task.save();

        if (task.status !== prevStatus) {
          await TaskEvent.logEvent({
            task: task._id,
            project: task.project?._id || task.project,
            user: req.user._id,
            action: TASK_EVENT_ACTIONS.STATUS_CHANGED,
            details: { previousValue: prevStatus, newValue: task.status }
          });
          await notificationService.notifyTaskStatusChanged(task, req.user, prevStatus, task.status);
          await runStatusAutomations(task, { actorId: req.user._id });
        }
        const newStartDate = task.startDate ? task.startDate.toISOString().split('T')[0] : null;
        if (startDate !== undefined && newStartDate !== prevStartDate) {
          await TaskEvent.logEvent({
            task: task._id,
            project: task.project?._id || task.project,
            user: req.user._id,
            action: TASK_EVENT_ACTIONS.START_DATE_CHANGED,
            details: { previousValue: prevStartDate, newValue: newStartDate }
          });
        }
        const newDueDate = task.dueDate ? task.dueDate.toISOString().split('T')[0] : null;
        if (dueDate !== undefined && newDueDate !== prevDueDate) {
          await TaskEvent.logEvent({
            task: task._id,
            project: task.project?._id || task.project,
            user: req.user._id,
            action: TASK_EVENT_ACTIONS.DUE_DATE_CHANGED,
            details: { previousValue: prevDueDate, newValue: newDueDate }
          });
          await notificationService.notifyTaskDueDateChanged(task, req.user, task.dueDate);
        }

        const populated = await Task.findById(task._id)
          .populate('project', 'name projectKey manager')
          .populate('creator', 'name email')
          .populate('assignees', assigneeFields(req.user))
          .populate('assignedContact', contactFields(req.user));

        await socketService.emitTask(populated, 'task:updated', { type: 'UPDATED', task: populated.toJSON() });

        return res.status(200).json({
          status: 'success',
          message: 'Task updated successfully.',
          data: { task: { ...populated.toJSON(), access } }
        });
      }

      // Managers and admins have full task-edit permissions.
      let contactAssignmentChanged = false;
      let newAssignedContact = null;
      if (title) task.title = title.trim();
      if (description !== undefined) task.description = description.trim();
      if (customFields !== undefined) {
        if (!Array.isArray(customFields)) {
          return next(new AppError('Custom fields must be provided as an array.', 400));
        }
        task.customFields = customFields;
      }

      if (await isKnownStatus(status)) {
        task.status = status;
        task.completedAt = status === TASK_STATUSES.DONE ? (task.completedAt || new Date()) : null;
      }

      if (reminderDays !== undefined) {
        if (!REMINDER_DAYS.includes(reminderDays)) return next(new AppError('Choose a reminder from the list.', 400));
        task.reminderDays = reminderDays;
      }

      if (typeof groupTitle === 'string' && groupTitle.trim()) task.groupTitle = groupTitle.trim().slice(0, 80);

      if (priority && Object.values(TASK_PRIORITIES).includes(priority)) {
        task.priority = priority;
      }

      if (startDate !== undefined) task.startDate = startDate ? new Date(startDate) : null;
      if (dueDate !== undefined) {
        const updatedDueDate = dueDate ? new Date(dueDate) : null;
        const updatedDueDateKey =
          updatedDueDate && !Number.isNaN(updatedDueDate.getTime())
            ? updatedDueDate.toISOString().split('T')[0]
            : null;
        task.dueDate = updatedDueDate;
        if (updatedDueDateKey !== prevDueDate) task.reminderSent = false;
      }

      if (task.startDate && task.dueDate && task.startDate > task.dueDate) {
        return next(new AppError('Start date cannot be after due date.', 400));
      }

      // Assignees update
      if (Array.isArray(assignees)) {
        const project = task.project ? await Project.findById(task.project._id) : null;
        const validated = [];
        for (const uid of assignees) {
          const u = await User.findById(uid);
          if (u && u.isActive) {
            validated.push(u._id);
            if (project && !project.members.some((member) => member.toString() === u._id.toString())) {
              project.members.push(u._id);
            }
          }
        }
        task.assignees = validated;
        if (project) await project.save();
      }

      if (contactId !== undefined) {
        const nextContactId = contactId || '';
        if (nextContactId !== prevContactId) {
          if (nextContactId) {
            if (!mongoose.isValidObjectId(nextContactId)) {
              return next(new AppError('Invalid contact selection.', 400));
            }
            newAssignedContact = await Contact.findOne({ _id: nextContactId, isActive: true });
            if (!newAssignedContact) {
              return next(new AppError('Select an active contact before assigning this task.', 400));
            }
          }
          task.assignedContact = newAssignedContact?._id || null;
          task.contactAssignmentId = newAssignedContact ? new mongoose.Types.ObjectId() : null;
          task.contactAssignedAt = newAssignedContact ? new Date() : null;
          task.whatsappNotificationSent = false;
          contactAssignmentChanged = true;
        }
      }

      await task.save();

      // Check diffs for audit events
      if (status && task.status !== prevStatus) {
        await TaskEvent.logEvent({
          task: task._id,
          project: task.project?._id || task.project,
          user: req.user._id,
          action: TASK_EVENT_ACTIONS.STATUS_CHANGED,
          details: { previousValue: prevStatus, newValue: task.status }
        });
      }

      if (priority && task.priority !== prevPriority) {
        await TaskEvent.logEvent({
          task: task._id,
          project: task.project?._id || task.project,
          user: req.user._id,
          action: TASK_EVENT_ACTIONS.PRIORITY_CHANGED,
          details: { previousValue: prevPriority, newValue: task.priority }
        });
      }

      const newStartDate = task.startDate ? task.startDate.toISOString().split('T')[0] : null;
      if (newStartDate !== prevStartDate) {
        await TaskEvent.logEvent({
          task: task._id,
          project: task.project?._id || task.project,
          user: req.user._id,
          action: TASK_EVENT_ACTIONS.START_DATE_CHANGED,
          details: { previousValue: prevStartDate, newValue: newStartDate }
        });
      }

      const newDueDate = task.dueDate ? task.dueDate.toISOString().split('T')[0] : null;
      if (dueDate !== undefined && newDueDate !== prevDueDate) {
        await TaskEvent.logEvent({
          task: task._id,
          project: task.project?._id || task.project,
          user: req.user._id,
          action: TASK_EVENT_ACTIONS.DUE_DATE_CHANGED,
          details: { previousValue: prevDueDate, newValue: newDueDate }
        });
      }

      if (Array.isArray(assignees)) {
        const newAssignees = (task.assignees || []).map((a) => a.toString());
        const hasChanged =
          newAssignees.length !== prevAssignees.length ||
          newAssignees.some((id) => !prevAssignees.includes(id));

        if (hasChanged) {
          await TaskEvent.logEvent({
            task: task._id,
            project: task.project?._id || task.project,
            user: req.user._id,
            action: TASK_EVENT_ACTIONS.ASSIGNMENT_CHANGED,
            details: { previousAssignees: prevAssignees, newAssignees }
          });
        }

        if (contactAssignmentChanged) {
          await TaskEvent.logEvent({
            task: task._id,
            project: task.project?._id || task.project,
            user: req.user._id,
            action: TASK_EVENT_ACTIONS.ASSIGNMENT_CHANGED,
            details: {
              previousContactId: prevContactId || null,
              assignedContactId: task.assignedContact || null
            }
          });
        }
      }

      await TaskEvent.logEvent({
        task: task._id,
        project: task.project?._id || task.project,
        user: req.user._id,
        action: TASK_EVENT_ACTIONS.TASK_UPDATED,
        details: {
          title: task.title,
          ...(task.title !== prevTitle ? { previousTitle: prevTitle } : {}),
          ...(task.groupTitle !== prevGroup ? { previousGroup: prevGroup, newGroup: task.groupTitle } : {})
        }
      });

      const populated = await Task.findById(task._id)
        .populate('project', 'name projectKey manager')
        .populate('creator', 'name email')
        .populate('assignees', 'name email role')
        .populate('assignedContact', 'fullName whatsappNumber email jobTitle isActive');

      if (contactAssignmentChanged && populated.assignedContact) {
        console.info(`[TASK_ASSIGNMENT] Queuing WhatsApp notification for contact ${populated.assignedContact.fullName}.`);
        await notifyAssignedContact(populated, populated.assignedContact, req.user);
      }

      // Dispatch relevant notification triggers
      if (status && task.status !== prevStatus) {
        await notificationService.notifyTaskStatusChanged(populated, req.user, prevStatus, task.status);
        await runStatusAutomations(task, { actorId: req.user._id });
      }

      if (dueDate !== undefined && newDueDate !== prevDueDate) {
        await notificationService.notifyTaskDueDateChanged(populated, req.user, task.dueDate);
      }

      if (priority && task.priority !== prevPriority) {
        await runAutomations('priority_changed', task, { actorId: req.user._id, value: task.priority });
      }
      const hasNewLogin = Array.isArray(assignees) && (task.assignees || []).some((person) => !prevAssignees.includes(person.toString()));
      if (hasNewLogin || (contactAssignmentChanged && populated.assignedContact)) {
        await runAutomations('person_assigned', task, { actorId: req.user._id });
      }

      if (Array.isArray(assignees)) {
        const newAssigneeStrings = (task.assignees || []).map((a) => a.toString());
        const addedAssignees = newAssigneeStrings.filter((id) => !prevAssignees.includes(id));
        const removedAssignees = prevAssignees.filter((id) => !newAssigneeStrings.includes(id));

        if (addedAssignees.length > 0) {
          await notificationService.notifyTaskAssigned(populated, req.user, addedAssignees);
        }
        if (removedAssignees.length > 0) {
          await notificationService.notifyTaskUnassigned(populated, req.user, removedAssignees);
        }
      }

      await socketService.emitTask(populated, 'task:updated', { type: 'UPDATED', task: populated.toJSON() });
      if (access === ACCESS.BOARD) {
        await populated.populate([{ path: 'assignees', select: assigneeFields(req.user) }, { path: 'assignedContact', select: contactFields(req.user) }]);
      }

      res.status(200).json({
        status: 'success',
        message: 'Task updated successfully.',
        data: { task: { ...populated.toJSON(), access } }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Fast status transition endpoint
   * PATCH /api/tasks/:id/status
   */
  changeStatus: async (req, res, next) => {
    const { id } = req.params;
    const { status } = req.body;

    try {
      if (!await isKnownStatus(status)) {
        return next(new AppError('Valid task status is required.', 400));
      }

      const task = await Task.findById(id).populate('project');
      if (!task) {
        return next(new AppError('Task not found.', 404));
      }

      if (!canEdit(await taskAccess(req.user, task))) {
        return next(new AppError('Access forbidden: You cannot change status on this task.', 403));
      }

      const prevStatus = task.status;
      task.status = status;
      task.completedAt = status === TASK_STATUSES.DONE ? new Date() : null;
      await task.save();

      if (prevStatus !== status) {
        await TaskEvent.logEvent({
          task: task._id,
          project: task.project?._id || task.project,
          user: req.user._id,
          action: TASK_EVENT_ACTIONS.STATUS_CHANGED,
          details: {
            previousValue: prevStatus,
            newValue: status
          }
        });

        await notificationService.notifyTaskStatusChanged(task, req.user, prevStatus, status);
        await socketService.emitTask(task, 'task:updated', { type: 'STATUS_CHANGED', taskId: task._id, status });
        await runStatusAutomations(task, { actorId: req.user._id });
      }

      res.status(200).json({
        status: 'success',
        message: `Task status updated to '${statusLabel(status)}'.`,
        data: {
          task: {
            id: task._id,
            status: task.status,
            completedAt: task.completedAt
          }
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Deleted tasks, latest first. Subitems that went with their task are not listed on their own.
   * GET /api/tasks/trash
   */
  getTrash: async (req, res, next) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = 50;
      const query = {
        isArchived: true,
        $or: [{ parentTask: null }, { parentTask: { $nin: await Task.distinct('_id', { isArchived: true, parentTask: null }) } }]
      };
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        query.$and = [{ $or: [{ title: regex }, { taskKey: regex }] }];
      }
      const [tasks, total] = await Promise.all([
        Task.find(query)
          .select('title taskKey status groupTitle project parentTask archivedAt archivedBy updatedAt')
          .populate('project', 'name isArchived')
          .populate('parentTask', 'title')
          .populate('archivedBy', 'name')
          .sort({ archivedAt: -1, updatedAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Task.countDocuments(query)
      ]);
      res.status(200).json({ status: 'success', data: { tasks, pagination: { page, total, pages: Math.ceil(total / limit) } } });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Archive task
   * PATCH /api/tasks/:id/archive
   */
  archiveTask: async (req, res, next) => {
    const { id } = req.params;
    const { isArchived } = req.body;

    if (typeof isArchived !== 'boolean') {
      return next(new AppError('isArchived boolean is required.', 400));
    }

    try {
      const task = await Task.findById(id).populate('project');
      if (!task) {
        return next(new AppError('Task not found.', 404));
      }

      if (!isArchived && task.parentTask && await Task.exists({ _id: task.parentTask, isArchived: true })) {
        return next(new AppError('This is a subitem of a deleted task. Restore that task instead.', 400));
      }
      if (Boolean(task.isArchived) === isArchived) {
        return res.status(200).json({ status: 'success', message: 'Nothing to change.' });
      }

      // Subitems go and come back with their task, but one deleted earlier on its own stays deleted
      const mark = isArchived
        ? { isArchived, archivedAt: new Date(), archivedBy: req.user._id }
        : { isArchived, archivedAt: null, archivedBy: null };
      const sameTime = task.archivedAt || null;
      Object.assign(task, mark);
      await task.save();
      if (!task.parentTask) {
        await Task.updateMany(
          { parentTask: task._id, isArchived: !isArchived, ...(isArchived ? {} : { archivedAt: sameTime }) },
          { $set: mark }
        );
      }

      await TaskEvent.logEvent({
        task: task._id,
        project: task.project?._id || task.project,
        user: req.user._id,
        action: isArchived ? TASK_EVENT_ACTIONS.TASK_ARCHIVED : TASK_EVENT_ACTIONS.TASK_RESTORED,
        details: { isArchived }
      });

      await socketService.emitTask(task, 'task:updated', { type: isArchived ? 'ARCHIVED' : 'RESTORED', taskId: task._id, isArchived });

      res.status(200).json({
        status: 'success',
        message: `Task ${isArchived ? 'archived' : 'restored'} successfully.`
      });
    } catch (error) {
      next(error);
    }
  },

  deleteTask: async (req, res, next) => {
    req.body = { isArchived: true };
    return taskController.archiveTask(req, res, next);
  },

  /**
   * Real aggregate dashboard statistics computed strictly from database records
   * GET /api/dashboard/stats
   */
  getDashboardStats: async (req, res, next) => {
    try {
      // Visibility query scopes
      const projectQuery = { isArchived: false };
      const taskQuery = { isArchived: false };

      if (req.user.role === USER_ROLES.MEMBER) {
        projectQuery.$or = [{ members: req.user._id }, { manager: req.user._id }];
        Object.assign(taskQuery, await assignedToMe(req.user));
      }

      const now = new Date();

      const [
        totalProjects,
        totalTasks,
        pendingTasks,
        inProgressTasks,
        completedTasks,
        overdueTasks,
        recentTasks,
        upcomingTasks
      ] = await Promise.all([
        Project.countDocuments(projectQuery),
        Task.countDocuments(taskQuery),
        Task.countDocuments({ ...taskQuery, status: { $in: statusKeysIn('todo') } }),
        Task.countDocuments({
          ...taskQuery,
          status: { $in: statusKeysIn('active') }
        }),
        Task.countDocuments({ ...taskQuery, status: TASK_STATUSES.DONE }),
        Task.countDocuments({
          ...taskQuery,
          status: { $ne: TASK_STATUSES.DONE },
          dueDate: { $lt: startOfDay(now) }
        }),
        Task.find(taskQuery)
          .sort({ updatedAt: -1 })
          .limit(5)
          .populate('project', 'name projectKey')
          .populate('assignees', 'name role'),
        Task.find({
          ...taskQuery,
          status: { $ne: TASK_STATUSES.DONE },
          dueDate: { $gte: startOfDay(now) }
        })
          .sort({ dueDate: 1 })
          .limit(5)
          .populate('project', 'name projectKey')
          .populate('assignees', 'name')
      ]);

      res.status(200).json({
        status: 'success',
        data: {
          metrics: {
            totalProjects,
            totalTasks,
            pending: pendingTasks,
            inProgress: inProgressTasks,
            completed: completedTasks,
            overdue: overdueTasks
          },
          statusDistribution: await Promise.all(getTaskStatuses().map(async ({ key, label, color, isHidden }) => ({
            key,
            label,
            color,
            isHidden,
            count: await Task.countDocuments({ ...taskQuery, status: key })
          }))),
          recentActivity: recentTasks.map((t) => t.toJSON()),
          upcomingDeadlines: upcomingTasks.map((t) => t.toJSON())
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Export tasks as CSV with formula injection defense
   * GET /api/tasks/export/csv
   */
  exportTasksCsv: async (req, res, next) => {
    try {
      const query = { isArchived: req.query.archived === 'true' };

      if (req.query.project) query.project = req.query.project;
      if (await isKnownStatus(req.query.status)) query.status = req.query.status;
      if (req.query.priority && Object.values(TASK_PRIORITIES).includes(req.query.priority)) query.priority = req.query.priority;

      if (req.query.assignee) {
        if (req.query.assignee === 'me') query.$and = [await assignedToMe(req.user)];
        else query.assignees = req.query.assignee;
      }
      if (req.query.contactId) {
        if (!mongoose.isValidObjectId(req.query.contactId)) {
          return next(new AppError('Invalid contact filter.', 400));
        }
        query.assignedContact = req.query.contactId;
      }

      if (req.query.search) {
        const regex = new RegExp(escapeRegex(req.query.search).trim(), 'i');
        query.$or = [{ title: regex }, { taskKey: regex }, { description: regex }];
      }

      Object.assign(query, dueFilterQuery(req.query.dueFilter, query.status));
      if (req.query.dueDateFrom || req.query.dueDateTo) {
        query.dueDate = query.dueDate || {};
        if (req.query.dueDateFrom) query.dueDate.$gte = new Date(req.query.dueDateFrom);
        if (req.query.dueDateTo) {
          const toDate = new Date(req.query.dueDateTo);
          toDate.setHours(23, 59, 59, 999);
          query.dueDate.$lte = toDate;
        }
      }

      const { filter } = await visibleTasks(req.user);
      if (filter) query.$and = [...(query.$and || []), filter];

      const tasks = await Task.find(query)
        .populate('project', 'name projectKey')
        .populate('creator', 'name email')
        .populate('assignees', 'name email')
        .populate('assignedContact', 'fullName')
        .sort({ createdAt: -1 })
        .limit(5000); // Guarded maximum limit

      const headers = [
        'Task Key',
        'Title',
        'Project',
        'Status',
        'Priority',
        'Start Date',
        'Due Date',
        'Assignees',
        'Creator',
        'Total Time Spent (Minutes)',
        'Created At',
        'Assigned Contact'
      ];

      const rows = tasks.map((t) => [
        t.taskKey,
        t.title,
        t.project?.name || '',
        statusLabel(t.status),
        t.priority,
        t.startDate ? new Date(t.startDate).toISOString().split('T')[0] : '',
        t.dueDate ? new Date(t.dueDate).toISOString().split('T')[0] : '',
        (t.assignees || []).map((a) => a.name).join('; '),
        t.creator?.name || '',
        t.totalTimeSpentMinutes || 0,
        t.createdAt ? new Date(t.createdAt).toISOString().split('T')[0] : '',
        t.assignedContact?.fullName || ''
      ]);

      const csv = buildCsvString(headers, rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="tasks-export-${Date.now()}.csv"`);
      res.status(200).send(csv);
    } catch (error) {
      next(error);
    }
  }
};

export default taskController;
