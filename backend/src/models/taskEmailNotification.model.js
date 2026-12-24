import mongoose from 'mongoose';

export const TASK_EMAIL_STATUSES = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  SENT: 'sent',
  FAILED: 'failed'
};

const taskEmailNotificationSchema = new mongoose.Schema(
  {
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, index: true },
    contact: { type: mongoose.Schema.Types.ObjectId, ref: 'Contact', required: true },
    contactName: { type: String, required: true },
    recipientEmail: { type: String, required: true, lowercase: true, trim: true },
    assignmentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    status: {
      type: String,
      enum: Object.values(TASK_EMAIL_STATUSES),
      default: TASK_EMAIL_STATUSES.PENDING
    },
    attempts: { type: Number, default: 0 },
    sentAt: { type: Date, default: null },
    processingStartedAt: { type: Date, default: null },
    failureReason: { type: String, default: null },
    nextAttemptAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

// One email per assignment, however many times it is queued.
taskEmailNotificationSchema.index(
  { task: 1, assignmentId: 1 },
  { unique: true, name: 'task_assignment_email_once' }
);
taskEmailNotificationSchema.index({ status: 1, nextAttemptAt: 1 });

export const TaskEmailNotification =
  mongoose.models.TaskEmailNotification ||
  mongoose.model('TaskEmailNotification', taskEmailNotificationSchema);
export default TaskEmailNotification;
