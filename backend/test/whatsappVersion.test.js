import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppService } from '../src/services/whatsappService.js';
import { FALLBACK_WHATSAPP_VERSION, resolveWhatsAppVersion } from '../src/services/whatsappVersion.service.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const resolveWith = (fetchVersion) => resolveWhatsAppVersion({ fetchVersion, serviceLogger: quiet });

test('a failed lookup never falls back to the outdated bundled version', async () => {
  assert.deepEqual(await resolveWith(async () => ({ version: [2, 3000, 1], isLatest: false })), FALLBACK_WHATSAPP_VERSION);
  assert.deepEqual(await resolveWith(async () => { throw new Error('offline'); }), FALLBACK_WHATSAPP_VERSION);
  assert.deepEqual(await resolveWith(async () => ({ version: 'bad', isLatest: true })), FALLBACK_WHATSAPP_VERSION);
});

test('the current version is used and remembered for later failures', async () => {
  const current = [2, 3000, 1999999999];
  assert.deepEqual(await resolveWith(async () => ({ version: current, isLatest: true })), current);
  assert.deepEqual(await resolveWith(async () => { throw new Error('offline'); }), current);
});

test('the resolved version is passed to the WhatsApp socket', async () => {
  let config;
  const service = createWhatsAppService({
    authInfoPath: 'backend/test-auth-version',
    authStateFactory: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
    versionFactory: async () => [2, 3000, 42],
    socketFactory: (options) => {
      config = options;
      return { ws: { readyState: 1 }, ev: { on() {}, removeAllListeners() {} }, end() {} };
    },
    serviceLogger: quiet
  });
  await service.initialize();
  await service.close();
  assert.deepEqual(config.version, [2, 3000, 42]);
});
