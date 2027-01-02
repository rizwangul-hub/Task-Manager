import mongoose from 'mongoose';

/** "Remind me about this update": one per person and update, gone once it has been sent. */
const updateReminderSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  comment: { type: mongoose.Schema.Types.ObjectId, ref: 'Comment', required: true },
  task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true },
  remindAt: { type: Date, required: true },
  claimedAt: { type: Date, default: null }
});
updateReminderSchema.index({ user: 1, comment: 1 }, { unique: true });
updateReminderSchema.index({ remindAt: 1 });
updateReminderSchema.index({ task: 1, user: 1 });

export const UpdateReminder = mongoose.models.UpdateReminder || mongoose.model('UpdateReminder', updateReminderSchema);
export default UpdateReminder;
