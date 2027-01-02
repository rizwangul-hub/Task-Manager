import mongoose from 'mongoose';

const commentSchema = new mongoose.Schema(
  {
    task: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task',
      required: [true, 'Task reference is required']
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Author user reference is required']
    },
    content: {
      type: String,
      required: [true, 'Comment content cannot be empty'],
      trim: true,
      maxlength: [50000, 'Comment content cannot exceed 50000 characters']
    },
    parentComment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Comment',
      default: null
    },
    // The id this had in the system it was imported from
    importId: { type: String, default: undefined },
    // Files that were on an imported update; the files themselves are StoredFile records
    importFiles: [{ _id: false, id: String, name: String }],
    likes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      }
    ],
    // Everyone who has opened the updates since this one was posted
    seenBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    pinnedAt: { type: Date, default: null },
    editedAt: { type: Date, default: null },
    attachments: [
      {
        url: String,
        fileName: String,
        fileType: String,
        publicId: String
      }
    ]
  },
  {
    timestamps: true
  }
);

// Indexes
commentSchema.index({ task: 1, createdAt: 1 });
commentSchema.index({ author: 1 });
commentSchema.index({ 'importFiles.id': 1 });
commentSchema.index({ importId: 1 }, { unique: true, partialFilterExpression: { importId: { $type: 'string' } } });

commentSchema.methods.toJSON = function () {
  const comment = this.toObject();
  delete comment.__v;
  return comment;
};

export const Comment = mongoose.models.Comment || mongoose.model('Comment', commentSchema);
export default Comment;
