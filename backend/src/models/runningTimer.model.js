import mongoose from 'mongoose';

/** A timer that is running now. Each person has at most one; stopping it writes a TimeEntry. */
const runningTimerSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true },
  startedAt: { type: Date, required: true, default: Date.now }
});

export const RunningTimer = mongoose.models.RunningTimer || mongoose.model('RunningTimer', runningTimerSchema);
export default RunningTimer;
