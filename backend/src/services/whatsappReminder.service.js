import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { Contact, normalizeContactWhatsAppNumber } from '../models/contact.model.js';
import { WhatsAppReminder } from '../models/whatsappReminder.model.js';
import { firstName } from './loginMatch.service.js';
import { logger } from '../utils/logger.js';

const DAY = 24 * 60 * 60 * 1000;
const MAX_LINES = 25;
// Hours in UTC. This is daytime in the UK and noon to 11 at night in Pakistan.
const FIRST_HOUR = 7;
const LAST_HOUR = 18;
const lower = (email) => email?.trim().toLowerCase() || '';

/** A login has its own number, or the number of the one contact that belongs to it. */
const numberOfUser = (user, contacts) => {
  if (user.whatsappNumber) return user.whatsappNumber;
  const linked = contacts.find((contact) => contact.user && String(contact.user) === String(user._id));
  if (linked) return linked.whatsappNumber;
  // Several people may share one address; then nobody can tell whose number is meant
  const same = contacts.filter((contact) => !contact.user && contact.email && [lower(user.email), lower(user.alertEmail)].includes(lower(contact.email)));
  const named = same.filter((contact) => firstName(contact.fullName) === firstName(user.name));
  if (named.length === 1) return named[0].whatsappNumber;
  return same.length === 1 && lower(same[0].email) === lower(user.email) ? same[0].whatsappNumber : '';
};

/** One row per reminder and number. Each entry is { key, text, users, contact }. */
export const reminderRows = (entries, contacts) => entries.flatMap(({ key, text, users = [], contact }) => {
  const people = new Map();
  const add = (value, name, hasLogin) => {
    const number = normalizeContactWhatsAppNumber(value);
    if (number && !people.has(number)) people.set(number, { number, name, hasLogin });
  };
  users.forEach((user) => add(numberOfUser(user, contacts), user.name, true));
  if (contact?.isActive) add(contact.whatsappNumber, contact.fullName, false);
  return [...people.values()].map((person) => ({ ...person, key: `${key}-${person.number}`, text }));
});

export const reminderMessage = (name, rows) => [
  '*Task Manager reminder*',
  '',
  `Hello ${name || 'there'},`,
  '',
  ...rows.slice(0, MAX_LINES).map(({ text }) => `• ${text}`),
  ...(rows.length > MAX_LINES ? [`and ${rows.length - MAX_LINES} more`] : []),
  ...(rows.some(({ hasLogin }) => hasLogin) ? ['', env.FRONTEND_URL] : [])
].join('\n');

let delivering = null;

const deliver = async ({ now, isReady, send }) => {
  const hour = now.getUTCHours();
  if (hour < FIRST_HOUR || hour >= LAST_HOUR || !isReady()) return 0;
  // While WhatsApp is not connected reminders wait for a day at most; the email has gone out already
  const waiting = await WhatsAppReminder.find({ status: 'waiting', createdAt: { $gt: new Date(now.getTime() - DAY) } })
    .sort({ _id: 1 }).limit(500).lean();
  const byNumber = new Map();
  for (const row of waiting) byNumber.set(row.number, [...(byNumber.get(row.number) || []), row]);
  let sent = 0;
  for (const [number, rows] of byNumber) {
    const result = await send(number, reminderMessage(rows[0].name, rows));
    if (!result.success && result.retryable) {
      if (!isReady()) break;
      continue;
    }
    await WhatsAppReminder.updateMany(
      { _id: { $in: rows.map(({ _id }) => _id) } },
      { $set: result.success ? { status: 'sent' } : { status: 'failed', reason: result.reason || '' } }
    );
    if (result.success) sent += 1;
  }
  if (sent) logger.info(`[WA_REMINDER] ${sent} reminder message(s) sent.`);
  return sent;
};

/** Reminders on WhatsApp, next to the emails. Problems here never stop an email. */
export const whatsappReminderService = {
  collect: async (entries) => {
    if (!entries.length || mongoose.connection.readyState !== 1) return;
    try {
      const contacts = await Contact.find({ isActive: true }).select('fullName email whatsappNumber user').lean();
      const rows = reminderRows(entries, contacts);
      if (!rows.length) return;
      await WhatsAppReminder.bulkWrite(rows.map((row) => ({
        updateOne: { filter: { key: row.key }, update: { $setOnInsert: { ...row, status: 'waiting', createdAt: new Date() } }, upsert: true }
      })), { ordered: false });
    } catch (error) {
      logger.error(`[WA_REMINDER] Could not save reminders: ${error.message}`);
    }
  },

  /** One message per number with everything that waits. Two runs at once would send it twice, so they share one. */
  deliver: async (options = {}) => {
    delivering ??= (async () => {
      try {
        const whatsapp = options.send ? null : await import('./whatsappService.js');
        return await deliver({
          now: new Date(),
          isReady: () => whatsapp.getWhatsAppDiagnostics().sendingCapabilityStatus === 'ready',
          send: whatsapp?.sendWhatsAppTaskNotification,
          ...options
        });
      } catch (error) {
        logger.error(`[WA_REMINDER] Sending failed: ${error.message}`);
        return 0;
      } finally {
        delivering = null;
      }
    })();
    return delivering;
  }
};
