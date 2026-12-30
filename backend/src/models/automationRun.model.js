import mongoose from 'mongoose';

/** What an automation did, kept for two months. */
const automationRunSchema = new mongoose.Schema({
  automation: { type: mongoose.Schema.Types.ObjectId, ref: 'Automation', required: true },
  name: { type: String, required: true },
  task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', required: true },
  title: { type: String, default: '' },
  error: { type: String, default: null, maxlength: 500 },
  ranAt: { type: Date, default: Date.now, expires: 60 * 24 * 60 * 60 }
});
automationRunSchema.index({ automation: 1, ranAt: -1 });

export const AutomationRun = mongoose.models.AutomationRun || mongoose.model('AutomationRun', automationRunSchema);
export default AutomationRun;
