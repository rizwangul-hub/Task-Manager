import { rm } from 'node:fs/promises';
import mongoose from 'mongoose';
import { Comment } from '../models/comment.model.js';
import { StoredFile } from '../models/storedFile.model.js';
import { Task } from '../models/task.model.js';
import { taskAccess } from '../services/access.service.js';
import { dropFile, filePath, inlineType, keepFile, prepareStore } from '../services/fileStore.service.js';
import { importId } from '../services/import.service.js';
import { AppError } from '../middleware/errorHandler.js';

const isAssetId = (value) => typeof value === 'string' && /^\d{1,20}$/.test(value);

/** Delete the files of removed updates, unless another update still shows them. */
export const removeUnusedFiles = async (comments) => {
  for (const { id } of comments.flatMap((comment) => comment.importFiles || [])) {
    if (await Comment.exists({ 'importFiles.id': id })) continue;
    const file = await StoredFile.findOneAndDelete({ importId: importId(id) });
    if (file) await dropFile(file._id);
  }
};

export const fileController = {
  /** GET /api/files/:id, for whoever can see a task that shows the file */
  download: async (req, res, next) => {
    try {
      if (!isAssetId(req.params.id)) throw new AppError('File not found.', 404);
      const [file, taskIds] = await Promise.all([
        StoredFile.findOne({ importId: importId(req.params.id) }).lean(),
        Comment.distinct('task', { 'importFiles.id': req.params.id })
      ]);
      let allowed = false;
      if (file) {
        const tasks = await Task.find({ _id: { $in: taskIds } }).populate('project', 'manager members access');
        for (const task of tasks) allowed ||= Boolean(await taskAccess(req.user, task));
      }
      if (!allowed) throw new AppError('File not found.', 404);
      const type = inlineType(file.name);
      res.set({
        'Content-Type': type || 'application/octet-stream',
        'Content-Disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store'
      });
      res.sendFile(filePath(file._id), { cacheControl: false, dotfiles: 'allow' }, (error) => {
        if (error && !res.headersSent) next(new AppError('File not found.', 404));
      });
    } catch (error) {
      next(error);
    }
  },

  /** GET /api/import/files: the ids of files that updates mention and that are not here yet */
  missing: async (req, res, next) => {
    try {
      await prepareStore();
      const [mentioned, stored] = await Promise.all([
        Comment.distinct('importFiles.id'),
        StoredFile.distinct('importId')
      ]);
      // Updates without files can add an empty value to the list
      const wanted = mentioned.filter(isAssetId);
      const here = new Set(stored);
      const missing = wanted.filter((id) => !here.has(importId(id)));
      res.status(200).json({ status: 'success', data: { missing, total: wanted.length } });
    } catch (error) {
      next(error);
    }
  },

  /** POST /api/import/files, one file at a time */
  add: async (req, res, next) => {
    let kept = false;
    try {
      const { id } = req.body || {};
      if (!req.file || !isAssetId(id)) throw new AppError('Send a file and its id.', 400);
      const update = await Comment.findOne({ 'importFiles.id': id }).select('importFiles').lean();
      if (!update) throw new AppError('No update shows this file.', 404);
      if (await StoredFile.exists({ importId: importId(id) })) return res.status(200).json({ status: 'success', data: { added: false } });
      const fileId = new mongoose.Types.ObjectId();
      await keepFile(req.file.path, fileId);
      kept = true;
      try {
        await StoredFile.create({
          _id: fileId,
          importId: importId(id),
          name: update.importFiles.find((file) => file.id === id).name,
          bytes: req.file.size,
          uploadedBy: req.user._id
        });
      } catch (error) {
        await dropFile(fileId);
        if (error.code !== 11000) throw error;
      }
      res.status(201).json({ status: 'success', data: { added: true } });
    } catch (error) {
      next(error);
    } finally {
      if (req.file && !kept) await rm(req.file.path, { force: true }).catch(() => {});
    }
  }
};
