import mongoose from 'mongoose';
import { COLUMN_TYPES } from './boardColumn.model.js';
import { isTaskStatus } from './taskStatus.model.js';

export const TASK_STATUSES = {
  BACKLOG: 'Backlog',
  TO_DO: 'To Do',
  IN_PROGRESS: 'In Progress',
  BLOCKED: 'Blocked',
  IN_REVIEW: 'In Review',
  DONE: 'Done',
  WORKING_ON_IT: 'Working on it',
  STUCK: 'Stuck',
  APPLIED: 'Applied'
};

export const TASK_PRIORITIES = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  URGENT: 'Urgent'
};

export const TASK_SOURCES = {
  MANUAL: 'Manual',
  WHATSAPP: 'WhatsApp'
};

export const REMINDER_DAYS = [-1, 0, 1, 2, 3, 7, 14];

const taskSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Task title is required'],
      trim: true,
      maxlength: [200, 'Title cannot exceed 200 characters']
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [10000, 'Description cannot exceed 10000 characters']
    },
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: false,
      default: null
    },
    taskKey: {
      type: String,
      required: [true, 'Unique task identifier is required'],
      unique: true,
      uppercase: true,
      trim: true
    },
    creator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Task creator reference is required']
    },
    creationRequestId: {
      type: String,
      trim: true,
      default: undefined,
      select: false
    },
    assignees: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      }
    ],
    assignedContact: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Contact',
      default: null
    },
    contactAssignmentId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },
    contactAssignedAt: {
      type: Date,
      default: null
    },
    status: {
      type: String,
      validate: {
        validator: isTaskStatus,
        message: '{VALUE} is not a valid task status'
      },
      default: TASK_STATUSES.WORKING_ON_IT
    },
    priority: {
      type: String,
      enum: {
        values: Object.values(TASK_PRIORITIES),
        message: '{VALUE} is not a valid task priority'
      },
      default: TASK_PRIORITIES.MEDIUM
    },
    source: {
      type: String,
      enum: {
        values: Object.values(TASK_SOURCES),
        message: '{VALUE} is not a valid task source'
      },
      default: TASK_SOURCES.MANUAL
    },
    businessCategory: {
      type: String,
      trim: true,
      default: 'NEEDS_REVIEW'
    },
    whatsappMessageId: {
      type: String,
      trim: true,
      default: undefined
    },
    whatsappDraftId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TaskDraft',
      default: null,
      index: true
    },
    sourceMetadata: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    whatsappSender: {
      phone: { type: String, trim: true, default: '' },
      name: { type: String, trim: true, default: '' },
      sentAt: { type: Date, default: null }
    },
    groupName: {
      type: String,
      trim: true,
      default: ''
    },
    groupTitle: {
      type: String,
      trim: true,
      default: 'General Tasks',
      index: true
    },
    previewImage: {
      publicId: { type: String, default: '' },
      url: { type: String, default: '' }
    },
    // Days before the due date to remind people; 0 is the day itself, -1 means no reminder
    reminderDays: {
      type: Number,
      enum: REMINDER_DAYS,
      default: 1
    },
    reminderSent: {
      type: Boolean,
      default: false
    },
    deadlineAlertSent: {
      type: Boolean,
      default: false
    },
    overdueAlertSent: {
      type: Boolean,
      default: false
    },
    // Who already got each reminder email for the current due date, as "alert:address".
    alertEmailsSentTo: { type: [String], default: [], select: false },
    // Overdue automations that already ran for the current due date.
    overdueAutomations: { type: [mongoose.Schema.Types.ObjectId], default: [], select: false },
    whatsappNotificationSent: {
      type: Boolean,
      default: false
    },
    whatsappNotificationStatus: {
      type: String,
      enum: ['pending', 'processing', 'sent', 'delivered', 'failed', null],
      default: null
    },
    whatsappNotificationError: {
      type: String,
      default: null
    },
    customFields: [
      {
        key: { type: String, required: true, trim: true },
        label: { type: String, required: true, trim: true },
        type: { type: String, enum: COLUMN_TYPES, required: true },
        value: { type: mongoose.Schema.Types.Mixed, default: null }
      }
    ],
    // The id this had in the system it was imported from
    importId: { type: String, default: undefined },
    // An imported due date that was already past: no overdue alerts until someone changes the date
    quietOverdue: { type: Boolean, default: false },
    // Place on the board, set by dragging; see taskOrder.service.js
    position: {
      type: Number,
      default: null
    },
    startDate: {
      type: Date,
      default: null
    },
    dueDate: {
      type: Date,
      default: null
    },
    completedAt: {
      type: Date,
      default: null
    },
    parentTask: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task',
      default: null
    },
    attachments: [
      {
        publicId: { type: String, default: '' },
        public_id: { type: String, default: '' },
        url: { type: String, required: true },
        fileName: { type: String, default: '' },
        fileType: { type: String, default: 'application/octet-stream' },
        bytes: { type: Number, default: 0 },
        uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        uploadedAt: { type: Date, default: Date.now }
      }
    ],
    // Set on the copies that a repeating task creates.
    repeatSchedule: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'RepeatSchedule',
      default: null
    },
    totalTimeSpentMinutes: {
      type: Number,
      default: 0,
      min: 0
    },
    // Deleted tasks are only archived; the trash lists them and can bring them back
    isArchived: {
      type: Boolean,
      default: false
    },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  {
    timestamps: true
  }
);

// Indexes
taskSchema.index({ importId: 1 }, { unique: true, partialFilterExpression: { importId: { $type: 'string' } } });
taskSchema.index({ project: 1 });
taskSchema.index({ assignees: 1 });
taskSchema.index({ status: 1 });
taskSchema.index({ priority: 1 });
taskSchema.index({ dueDate: 1 });
taskSchema.index({ isArchived: 1 });
taskSchema.index({ parentTask: 1 });
taskSchema.index({ position: 1 });
taskSchema.index({ title: 'text', description: 'text' });
taskSchema.index(
  { creator: 1, creationRequestId: 1 },
  {
    unique: true,
    partialFilterExpression: { creationRequestId: { $type: 'string' } },
    name: 'task_creation_request_once'
  }
);
taskSchema.index(
  { whatsappMessageId: 1 },
  { unique: true, sparse: true, name: 'whatsapp_message_id_unique' }
);

// A new due date deserves fresh reminders and overdue rules.
taskSchema.pre('save', function (next) {
  if (this.isNew && this.position === null) this.position = -Date.now();
  if (!this.isNew && this.isModified('dueDate')) {
    this.deadlineAlertSent = false;
    this.overdueAlertSent = false;
    this.quietOverdue = false;
    this.set('overdueAutomations', []);
    this.set('alertEmailsSentTo', []);
  } else if (!this.isNew && this.isModified('reminderDays') && this.dueDate &&
    this.dueDate.getTime() - this.reminderDays * 86_400_000 > Date.now()) {
    // The new reminder is still to come, also when an earlier one was already sent
    this.deadlineAlertSent = false;
    this.reminderSent = false;
    this.set('alertEmailsSentTo', []);
  }
  // Someone new on the task needs the reminders too; people already told are skipped.
  if (!this.isNew && this.isModified('assignedContact') && this.assignedContact) {
    this.deadlineAlertSent = false;
    this.overdueAlertSent = false;
  }
  next();
});

taskSchema.virtual('assignee').get(function () {
  return this.assignees && this.assignees.length > 0 ? this.assignees[0] : null;
});

taskSchema.methods.toJSON = function () {
  const task = this.toObject({ virtuals: true });
  delete task.__v;
  return task;
};

export const Task = mongoose.models.Task || mongoose.model('Task', taskSchema);
export default Task;
