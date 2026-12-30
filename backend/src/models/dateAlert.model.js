import mongoose from 'mongoose';

/** One row per person, task, date and stage, so nobody is emailed twice about the same date. */
const dateAlertSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  claimedAt: { type: Date, required: true },
  // Alerts go out at most a year ahead, so older rows are no longer needed
  sentAt: { type: Date, default: null, expires: 400 * 24 * 60 * 60 }
});

export const DateAlert = mongoose.models.DateAlert || mongoose.model('DateAlert', dateAlertSchema);
export default DateAlert;
