import mongoose from 'mongoose';

export const REPEAT_FREQUENCIES = ['day', 'weekday', 'week', 'month'];

const repeatScheduleSchema = new mongoose.Schema(
  {
    // The task that every copy is made from.
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true, unique: true },
    frequency: { type: String, enum: REPEAT_FREQUENCIES, required: true },
    interval: { type: Number, min: 1, max: 30, default: 1 },
    // Keeps "the 31st" on the 31st after a shorter month.
    anchorDay: { type: Number, min: 1, max: 31, required: true },
    nextDate: { type: Date, required: true, index: true },
    dueInDays: { type: Number, min: 0, max: 60, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    runCount: { type: Number, default: 0 },
    lastTask: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    lastError: { type: String, default: null }
  },
  { timestamps: true }
);

export const RepeatSchedule = mongoose.models.RepeatSchedule || mongoose.model('RepeatSchedule', repeatScheduleSchema);
export default RepeatSchedule;
