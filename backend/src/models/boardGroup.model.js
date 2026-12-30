import mongoose from 'mongoose';
import { LABEL_COLORS } from './boardColumn.model.js';

/**
 * Colour and order of the groups on a board. Tasks keep their group by name, so a
 * group without a row here still shows; `project` is null for the "All boards" view.
 */
const boardGroupSchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    groups: [
      {
        _id: false,
        title: { type: String, required: true, trim: true, maxlength: 80 },
        color: { type: String, enum: LABEL_COLORS, default: 'blue' }
      }
    ]
  },
  { timestamps: true }
);
boardGroupSchema.index({ project: 1 }, { unique: true });

export const BoardGroups = mongoose.models.BoardGroups || mongoose.model('BoardGroups', boardGroupSchema);
export default BoardGroups;
