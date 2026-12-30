import mongoose from 'mongoose';

export const AUTOMATION_TRIGGERS = {
  STATUS_CHANGED: 'status_changed',
  TASK_CREATED: 'task_created',
  OVERDUE: 'overdue',
  DATE_ARRIVES: 'date_arrives',
  PERSON_ASSIGNED: 'person_assigned',
  PRIORITY_CHANGED: 'priority_changed',
  COLUMN_CHANGED: 'column_changed',
  UPDATE_POSTED: 'update_posted',
  SUBITEMS_DONE: 'subitems_done'
};

export const AUTOMATION_ACTIONS = {
  SET_STATUS: 'set_status',
  SET_PRIORITY: 'set_priority',
  MOVE_TO_GROUP: 'move_to_group',
  SET_DUE_IN_DAYS: 'set_due_in_days',
  ASSIGN_CONTACT: 'assign_contact',
  ADD_SUBITEM: 'add_subitem',
  NOTIFY_ASSIGNED: 'notify_assigned',
  NOTIFY_CONTACT: 'notify_contact',
  ARCHIVE: 'archive',
  MOVE_TO_BOARD: 'move_to_board',
  CREATE_ITEM: 'create_item',
  SET_COLUMN: 'set_column',
  POST_UPDATE: 'post_update'
};

const automationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    isActive: { type: Boolean, default: true },
    // Overdue rules ignore tasks that were already late before the rule was switched on.
    activeSince: { type: Date, default: Date.now },
    // null applies the rule to every board.
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    trigger: {
      type: { type: String, enum: Object.values(AUTOMATION_TRIGGERS), required: true },
      value: { type: String, default: '', trim: true },
      // The column of 'column_changed' and 'date_arrives'; 'dueDate' is the task's own date
      column: { type: String, default: '', trim: true, maxlength: 40 },
      // 'date_arrives': days before the date; below zero is after it
      days: { type: Number, default: 0, min: -365, max: 365 }
    },
    // All of them must be true. An empty value means the cell is empty.
    conditions: [
      {
        _id: false,
        field: { type: String, required: true, trim: true, maxlength: 40 },
        isNot: { type: Boolean, default: false },
        value: { type: String, default: '', trim: true, maxlength: 200 }
      }
    ],
    actions: [
      {
        _id: false,
        type: { type: String, enum: Object.values(AUTOMATION_ACTIONS), required: true },
        value: { type: String, default: '', trim: true, maxlength: 200 },
        column: { type: String, default: '', trim: true, maxlength: 40 },
        // Own words for a message or an update
        text: { type: String, default: '', trim: true, maxlength: 1000 }
      }
    ],
    runCount: { type: Number, default: 0 },
    lastRunAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

automationSchema.index({ isActive: 1, 'trigger.type': 1 });

export const Automation = mongoose.models.Automation || mongoose.model('Automation', automationSchema);
export default Automation;
