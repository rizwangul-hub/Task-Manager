import { fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import { logger } from '../utils/logger.js';

// WhatsApp rejects outdated web versions with status 405 before issuing a QR code,
// and the version bundled with Baileys 6.7.24 is already rejected.
// This one was confirmed to receive a pairing QR on 2026-12-25.
export const FALLBACK_WHATSAPP_VERSION = [2, 3000, 1060740457];
const LOOKUP_TIMEOUT_MS = 8_000;

const isValidVersion = (version) =>
  Array.isArray(version) && version.length === 3 && version.every((part) => Number.isInteger(part) && part >= 0);

let lastKnownVersion = FALLBACK_WHATSAPP_VERSION;

/** Current WhatsApp Web version published by Baileys; never throws. */
export const resolveWhatsAppVersion = async ({ fetchVersion = fetchLatestBaileysVersion, serviceLogger = logger } = {}) => {
  try {
    const { version, isLatest } = await fetchVersion({ timeout: LOOKUP_TIMEOUT_MS });
    // On a failed lookup Baileys returns its outdated bundled version with isLatest false.
    if (isLatest && isValidVersion(version)) {
      lastKnownVersion = version;
      return version;
    }
  } catch {
    // Use the last known version below.
  }
  serviceLogger.warn(`[WA] Could not look up the current WhatsApp version. Using ${lastKnownVersion.join('.')}.`);
  return lastKnownVersion;
};
