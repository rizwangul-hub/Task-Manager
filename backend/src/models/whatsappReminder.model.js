import mongoose from 'mongoose';

/** One reminder line for one WhatsApp number. The key stops the same reminder from going out twice. */
const whatsappReminderSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  number: { type: String, required: true },
  name: { type: String, default: '' },
  text: { type: String, required: true },
  hasLogin: { type: Boolean, default: false },
  status: { type: String, enum: ['waiting', 'sent', 'failed'], default: 'waiting', index: true },
  reason: { type: String, default: '' },
  // Longer than any task keeps asking for the same reminder
  createdAt: { type: Date, default: Date.now, expires: 400 * 24 * 60 * 60 }
});

export const WhatsAppReminder = mongoose.models.WhatsAppReminder || mongoose.model('WhatsAppReminder', whatsappReminderSchema);
export default WhatsAppReminder;
