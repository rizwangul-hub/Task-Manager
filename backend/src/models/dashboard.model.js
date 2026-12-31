import mongoose from 'mongoose';

/** A page of widgets with numbers and charts from one, several or all boards. */
const dashboardSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 40 },
    // Empty means every board
    boards: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Project' }],
    widgets: { type: [mongoose.Schema.Types.Mixed], default: [] },
    isShared: { type: Boolean, default: false },
    // The one everybody starts with; it is only saved once somebody changes it
    isMain: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true, minimize: false }
);
dashboardSchema.index({ createdBy: 1 });
dashboardSchema.index({ isMain: 1 }, { unique: true, partialFilterExpression: { isMain: true } });

export const Dashboard = mongoose.models.Dashboard || mongoose.model('Dashboard', dashboardSchema);
export default Dashboard;
