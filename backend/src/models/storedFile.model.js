import mongoose from 'mongoose';

/** A file kept on our own server; see fileStore.service.js. Updates point to it by its import id. */
const storedFileSchema = new mongoose.Schema(
  {
    importId: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 255 },
    bytes: { type: Number, required: true, min: 0 },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export const StoredFile = mongoose.models.StoredFile || mongoose.model('StoredFile', storedFileSchema);
export default StoredFile;
