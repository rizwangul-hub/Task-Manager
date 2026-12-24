import mongoose from 'mongoose';
import { Task, TASK_PRIORITIES, TASK_SOURCES, TASK_STATUSES } from '../models/task.model.js';
import { TaskDraft, TASK_DRAFT_STATUSES } from '../models/taskDraft.model.js';
import { TaskEvent, TASK_EVENT_ACTIONS } from '../models/taskEvent.model.js';
import { Contact } from '../models/contact.model.js';
import { Project } from '../models/project.model.js';
import { User } from '../models/user.model.js';
import { MonitoredGroup } from '../models/monitoredGroup.model.js';
import { socketService } from './socket.service.js';
import { notificationService } from './notification.service.js';
import { notifyAssignedContact } from './assignmentNotifier.service.js';
import { decideAutoCreation } from './employeeMatching.service.js';
import { logger } from '../utils/logger.js';

const MAX_KEY_ATTEMPTS = 5;

/** Create with the next free key, trying again if another task takes that key first. */
const createWithTaskKey = async (project, fields) => {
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

/**
 * Turn a draft into a task and tell the assigned contact.
 * Returns { task: null } when somebody else approved the draft first.
 */
export const createTaskFromDraft = async ({
  draft,
  actor,
  project = null,
  assigneeIds = [],
  contact = null,
  fields,
  approvedBy,
  automatic = false
}) => {
  const firstAttachment = draft.attachments?.[0];
  const created = await createWithTaskKey(project, {
    title: fields.title.slice(0, 200),
    description: fields.description,
    project: project?._id || null,
    creator: actor._id,
    assignees: assigneeIds,
    assignedContact: contact?._id || null,
    contactAssignmentId: contact ? new mongoose.Types.ObjectId() : null,
    contactAssignedAt: contact ? new Date() : null,
    status: TASK_STATUSES.TO_DO,
    priority: fields.priority || TASK_PRIORITIES.MEDIUM,
    startDate: fields.startDate || null,
    dueDate: fields.dueDate || null,
    source: TASK_SOURCES.WHATSAPP,
    businessCategory: fields.businessCategory || 'NEEDS_REVIEW',
    whatsappMessageId: draft.messageId,
    whatsappDraftId: draft._id,
    previewImage: draft.previewImage?.url
      ? draft.previewImage
      : { publicId: firstAttachment?.publicId || '', url: firstAttachment?.url || '' },
    attachments: (draft.attachments || []).map((attachment) => ({
      publicId: attachment.publicId || '',
      public_id: attachment.publicId || '',
      url: attachment.url,
      fileName: attachment.fileName || 'whatsapp_image.jpg',
      fileType: attachment.fileType || 'image/jpeg',
      bytes: attachment.bytes || 0,
      uploadedBy: actor._id,
      uploadedAt: attachment.uploadedAt || new Date()
    })),
    groupName: draft.groupName || '',
    whatsappSender: {
      phone: draft.senderJid,
      name: draft.senderName,
      sentAt: draft.messageTimestamp
    },
    sourceMetadata: {
      groupJid: draft.groupJid,
      groupName: draft.groupName,
      messageId: draft.messageId,
      senderJid: draft.senderJid,
      senderName: draft.senderName,
      messageTimestamp: draft.messageTimestamp,
      rawMessageText: draft.rawMessageText,
      draftId: draft._id,
      businessCategory: fields.businessCategory || 'NEEDS_REVIEW',
      aiModelUsed: draft.aiExtraction?.modelUsed || draft.extractorProvider || 'gemini',
      reason: draft.aiExtraction?.reason || '',
      approvedBy,
      approvedAt: new Date(),
      automatic
    }
  });

  const approvedDraft = await TaskDraft.findOneAndUpdate(
    { _id: draft._id, status: { $ne: TASK_DRAFT_STATUSES.APPROVED } },
    {
      $set: {
        status: TASK_DRAFT_STATUSES.APPROVED,
        createdTask: created._id,
        approvedAt: new Date()
      }
    },
    { new: true }
  );
  if (!approvedDraft) {
    await Task.findByIdAndDelete(created._id);
    return { task: null, draft: null };
  }

  await TaskEvent.logEvent({
    task: created._id,
    project: project?._id || null,
    user: actor._id,
    action: TASK_EVENT_ACTIONS.TASK_CREATED,
    details: {
      title: created.title,
      taskKey: created.taskKey,
      status: created.status,
      priority: created.priority,
      source: automatic ? 'WhatsApp (automatic)' : 'WhatsApp Draft Approval',
      groupName: draft.groupName,
      senderName: draft.senderName
    }
  });

  const task = await Task.findById(created._id)
    .populate('project', 'name projectKey')
    .populate('creator', 'name email')
    .populate('assignees', 'name email role')
    .populate('assignedContact', 'fullName whatsappNumber email jobTitle isActive');

  // The task exists now, so a notification problem must not report it as failed.
  try {
    if (contact) await notifyAssignedContact(task, contact);
    await notificationService.notifyTaskAssigned(task, actor, assigneeIds);
  } catch (error) {
    logger.error('[WA_TASK] Could not queue assignment notifications:', error);
  }

  socketService.broadcast('task:created', task.toJSON());
  socketService.broadcast('whatsapp:draft_approved', approvedDraft.toJSON());
  return { task, draft: approvedDraft };
};

const digitsOf = (value) => String(value || '').replace(/\D/g, '');

const findUserForContact = async (contact) => {
  const conditions = [];
  if (contact?.email) conditions.push({ email: contact.email });
  if (contact?.whatsappNumber) conditions.push({ whatsappNumber: digitsOf(contact.whatsappNumber) });
  return conditions.length ? User.findOne({ isActive: true, $or: conditions }) : null;
};

/**
 * Create the task without review when every safety rule passes; otherwise leave
 * the draft in the inbox with the reason.
 */
export const maybeAutoCreateTask = async (draft, { senderPhone, isGroup, isVoice, provider }) => {
  const extraction = draft.aiExtraction;
  // Only an exact number identifies a boss: display names can be copied by anyone.
  const phone = digitsOf(senderPhone);
  const [group, boss, employees] = await Promise.all([
    isGroup ? MonitoredGroup.findOne({ groupJid: draft.groupJid }).lean() : null,
    phone ? Contact.findOne({ whatsappNumber: `+${phone}`, isBoss: true, isActive: true }) : null,
    Contact.find({ isActive: true })
  ]);

  const decision = decideAutoCreation({
    enabled: process.env.WHATSAPP_AUTO_CREATE_TASKS !== 'false',
    isGroup,
    group,
    boss,
    provider,
    extraction,
    employees,
    messageText: draft.rawMessageText,
    isVoice
  });

  const keepForReview = async (reason) => {
    await TaskDraft.updateOne({ _id: draft._id }, { $set: { autoCreation: { created: false, reason } } });
    draft.autoCreation = { created: false, reason };
    return { created: false, reason };
  };
  if (!decision.create) return keepForReview(decision.reason);

  const [bossUser, employeeUser, admin] = await Promise.all([
    findUserForContact(boss),
    findUserForContact(decision.contact),
    User.findOne({ role: { $in: ['Admin', 'ADMIN'] }, isActive: true }).sort({ createdAt: 1 })
  ]);
  const actor = bossUser || admin;
  if (!actor) return keepForReview('No active admin account is available to own the task.');

  const project = extraction.projectId
    ? await Project.findOne({ _id: extraction.projectId, isArchived: { $ne: true } })
    : null;

  const { task } = await createTaskFromDraft({
    draft,
    actor,
    project,
    assigneeIds: employeeUser ? [employeeUser._id] : [],
    contact: decision.contact,
    fields: {
      title: extraction.title,
      description: extraction.description || draft.rawMessageText,
      priority: extraction.priority,
      startDate: extraction.startDate,
      dueDate: extraction.dueDate,
      businessCategory: extraction.businessCategory
    },
    approvedBy: `Automatic (${boss.fullName})`,
    automatic: true
  });
  // Someone approved it by hand at the same moment, so there is nothing left to do.
  if (!task) return { created: true, reason: 'Already approved.' };
  await TaskDraft.updateOne(
    { _id: draft._id },
    { $set: { autoCreation: { created: true, reason: decision.reason } } }
  );
  return { created: true, task, reason: decision.reason };
};
