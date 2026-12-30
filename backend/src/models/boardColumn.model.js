import mongoose from 'mongoose';

export const COLUMN_TYPES = ['Text', 'Number', 'Date', 'Dropdown', 'Checkbox', 'People', 'Link', 'Rating', 'Formula'];
export const LABEL_COLORS = ['green', 'orange', 'red', 'blue', 'purple', 'sky', 'gray'];

const boardColumnSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    label: { type: String, required: true, trim: true, maxlength: 60 },
    type: { type: String, enum: COLUMN_TYPES, required: true },
    options: [
      {
        _id: false,
        label: { type: String, required: true, trim: true, maxlength: 40 },
        color: { type: String, enum: LABEL_COLORS, default: 'gray' }
      }
    ],
    // Only for formula columns, such as "{Price} * {Quantity}"; worked out on screen
    formula: { type: String, trim: true, maxlength: 300, default: '' },
    // Only for date columns: how many days before the date people are told, such as [30, 7, 0]
    alertDays: { type: [Number], default: undefined },
    // null shows the column on every board.
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const BoardColumn = mongoose.models.BoardColumn || mongoose.model('BoardColumn', boardColumnSchema);
export default BoardColumn;
