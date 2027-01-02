import mongoose from 'mongoose';
import { Task } from '../models/task.model.js';
import { Comment } from '../models/comment.model.js';
import { TaskEvent, TASK_EVENT_ACTIONS } from '../models/taskEvent.model.js';
import { notificationService } from '../services/notification.service.js';
import { USER_ROLES } from '../models/user.model.js';
import { canEdit, taskAccess } from '../services/access.service.js';
import { StoredFile } from '../models/storedFile.model.js';
import { importId } from '../services/import.service.js';
import { removeUnusedFiles } from './file.controller.js';
import { runAutomations } from '../services/automation.service.js';
import { UpdateReminder } from '../models/updateReminder.model.js';
import { parseRemindAt } from '../services/updateReminder.service.js';
import { AppError } from '../middleware/errorHandler.js';

/** The update in the address and what this person may do with its task. */
const findUpdate = async (req) => {
  const { id, commentId } = req.params;
  if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(commentId)) throw new AppError('Update not found.', 404);
  const task = await Task.findById(id).populate('project', 'manager members access');
  if (!task) throw new AppError('Task not found.', 404);
  const access = await taskAccess(req.user, task);
  if (!access) throw new AppError('Access denied.', 403);
  const comment = await Comment.findOne({ _id: commentId, task: id });
  if (!comment) throw new AppError('Update not found.', 404);
  return { task, comment, access };
};
const wrap = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (error) {
    next(error);
  }
};

export const commentController = {
  /**
   * Get all comments for a task
   * GET /api/tasks/:id/comments
   */
  getComments: async (req, res, next) => {
    const { id } = req.params;

    try {
      const task = await Task.findById(id).populate('project', 'manager members access');
      if (!task) {
        return next(new AppError('Task not found.', 404));
      }

      if (!await taskAccess(req.user, task)) return next(new AppError('Access denied: You cannot view comments for this task.', 403));

      // Opening the updates counts as seeing them
      await Comment.updateMany({ task: id, seenBy: { $ne: req.user._id } }, { $addToSet: { seenBy: req.user._id } }, { timestamps: false });
      const [comments, reminders] = await Promise.all([
        Comment.find({ task: id })
          .sort({ createdAt: 1 })
          .populate('author', 'name role')
          .populate('likes', 'name')
          .populate('seenBy', 'name'),
        UpdateReminder.find({ task: id, user: req.user._id }).select('comment remindAt').lean()
      ]);
      const remindAt = new Map(reminders.map((reminder) => [String(reminder.comment), reminder.remindAt]));

      const fileIds = comments.flatMap((comment) => (comment.importFiles || []).map(({ id: fileId }) => importId(fileId)));
      const here = new Set(fileIds.length ? await StoredFile.distinct('importId', { importId: { $in: fileIds } }) : []);

      res.status(200).json({
        status: 'success',
        data: {
          comments: comments.map((c) => {
            const comment = c.toJSON();
            comment.remindAt = remindAt.get(String(comment._id)) || null;
            comment.importFiles = (comment.importFiles || []).map((file) => ({ ...file, isHere: here.has(importId(file.id)) }));
            return comment;
          })
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Post a new comment to a task
   * POST /api/tasks/:id/comments
   */
  createComment: async (req, res, next) => {
    const { id } = req.params;
    const { content, parentComment } = req.body;

    if (!content || !content.trim()) {
      return next(new AppError('Comment content cannot be empty.', 400));
    }

    try {
      const task = await Task.findById(id).populate('project', 'manager members access');
      if (!task) {
        return next(new AppError('Task not found.', 404));
      }

      if (!canEdit(await taskAccess(req.user, task))) return next(new AppError('Access denied: You cannot comment on this task.', 403));

      let validParent = null;
      let repliedTo = null;
      if (parentComment) {
        const parent = mongoose.isValidObjectId(parentComment)
          ? await Comment.findOne({ _id: parentComment, task: task._id }).select('parentComment author')
          : null;
        if (!parent) {
          return next(new AppError('Parent update not found on this task.', 404));
        }
        // Replies stay one level deep
        validParent = parent.parentComment || parent._id;
        repliedTo = parent.author;
      }

      const comment = await Comment.create({
        task: task._id,
        author: req.user._id,
        content: content.trim(),
        parentComment: validParent,
        seenBy: [req.user._id]
      });

      // Audit log event
      await TaskEvent.logEvent({
        task: task._id,
        project: task.project?._id || task.project || null,
        user: req.user._id,
        action: TASK_EVENT_ACTIONS.COMMENT_ADDED,
        details: {
          commentId: comment._id,
          snippet: content.trim().substring(0, 100)
        }
      });

      // Dispatch notifications to assignees and creator
      const mentioned = await notificationService.notifyTaskComment(task, req.user, content.trim(), repliedTo);

      await runAutomations('update_posted', task, { actorId: req.user._id });

      const populated = await Comment.findById(comment._id).populate('author', 'name email role');

      res.status(201).json({
        status: 'success',
        message: 'Comment added successfully.',
        data: {
          comment: populated.toJSON(),
          mentioned
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Delete a comment (Author or Admin)
   * DELETE /api/tasks/:id/comments/:commentId
   */
  deleteComment: async (req, res, next) => {
    const { id, commentId } = req.params;

    try {
      const comment = await Comment.findOne({ _id: commentId, task: id });
      if (!comment) {
        return next(new AppError('Comment not found.', 404));
      }

      const isAuthor = comment.author.toString() === req.user._id.toString();
      const canManage = req.user.role === USER_ROLES.ADMIN || req.user.role === USER_ROLES.MANAGER;

      if (!isAuthor && !canManage) {
        return next(new AppError('Access forbidden: You can only delete your own comments.', 403));
      }

      const task = await Task.findById(id);

      const removed = { $or: [{ _id: comment._id }, { parentComment: comment._id }] };
      const withFiles = await Comment.find({ ...removed, 'importFiles.0': { $exists: true } }).select('importFiles').lean();
      await Comment.deleteMany(removed);
      await removeUnusedFiles(withFiles);

      // Audit log event
      if (task) {
        await TaskEvent.logEvent({
          task: task._id,
          project: task.project,
          user: req.user._id,
          action: TASK_EVENT_ACTIONS.COMMENT_DELETED,
          details: {
            commentId: comment._id
          }
        });
      }

      res.status(200).json({
        status: 'success',
        message: 'Comment deleted successfully.'
      });
    } catch (error) {
      next(error);
    }
  },

  /** PATCH /api/tasks/:id/comments/:commentId. Only its author or an Admin changes what was written. */
  editComment: wrap(async (req, res) => {
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) throw new AppError('An update cannot be empty.', 400);
    const { comment, access } = await findUpdate(req);
    if (!canEdit(access) || (!comment.author.equals(req.user._id) && req.user.role !== USER_ROLES.ADMIN)) {
      throw new AppError('You can only edit your own updates.', 403);
    }
    comment.content = content;
    comment.editedAt = new Date();
    await comment.save();
    res.status(200).json({ status: 'success', data: { content, editedAt: comment.editedAt } });
  }),

  /** POST /api/tasks/:id/comments/:commentId/pin. A pinned update stays on top for everyone. */
  togglePin: wrap(async (req, res) => {
    const { comment, access } = await findUpdate(req);
    if (!canEdit(access)) throw new AppError('You cannot pin updates on this task.', 403);
    if (comment.parentComment) throw new AppError('Only an update can be pinned, not a reply.', 400);
    const pinnedAt = comment.pinnedAt ? null : new Date();
    await Comment.updateOne({ _id: comment._id }, { $set: { pinnedAt } }, { timestamps: false });
    res.status(200).json({ status: 'success', data: { pinnedAt } });
  }),

  /** PUT /api/tasks/:id/comments/:commentId/reminder. Everyone sets their own. */
  setReminder: wrap(async (req, res) => {
    const remindAt = parseRemindAt(req.body?.remindAt);
    const { comment } = await findUpdate(req);
    await UpdateReminder.updateOne(
      { user: req.user._id, comment: comment._id },
      { $set: { remindAt, claimedAt: null, task: comment.task } },
      { upsert: true }
    );
    res.status(200).json({ status: 'success', data: { remindAt } });
  }),

  cancelReminder: wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.commentId)) throw new AppError('Update not found.', 404);
    await UpdateReminder.deleteOne({ user: req.user._id, comment: req.params.commentId });
    res.status(200).json({ status: 'success', data: { remindAt: null } });
  }),

  /**
   * Toggle like on a task update/comment
   * POST /api/tasks/:id/comments/:commentId/like
   */
  toggleLike: async (req, res, next) => {
    const { id, commentId } = req.params;
    try {
      const task = await Task.findById(id).populate('project', 'manager members access');
      if (!task) return next(new AppError('Task not found.', 404));
      if (!await taskAccess(req.user, task)) return next(new AppError('Access denied.', 403));

      const comment = await Comment.findOne({ _id: commentId, task: id });
      if (!comment) return next(new AppError('Comment not found.', 404));

      // One database step, so two people liking at once do not undo each other
      const isLiked = comment.likes.some((user) => user.equals(req.user._id));
      const saved = await Comment.findByIdAndUpdate(
        commentId,
        { [isLiked ? '$pull' : '$addToSet']: { likes: req.user._id } },
        { new: true, timestamps: false }
      ).populate('likes', 'name');

      res.status(200).json({
        status: 'success',
        data: {
          commentId: comment._id,
          likes: saved?.likes || []
        }
      });
    } catch (error) {
      next(error);
    }
  }
};

export default commentController;
