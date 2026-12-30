import mongoose from 'mongoose';

/** A saved way of looking at a board: its layout, filters, sorting, grouping and visible columns. */
const boardViewSchema = new mongoose.Schema(
  {
    // null is the "All boards" page
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    settings: { type: mongoose.Schema.Types.Mixed, required: true },
    // Shared views are shown to everyone, others only to the person who made them
    isShared: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true, minimize: false }
);
boardViewSchema.index({ project: 1, createdAt: 1 });

export const BoardView = mongoose.models.BoardView || mongoose.model('BoardView', boardViewSchema);
export default BoardView;
