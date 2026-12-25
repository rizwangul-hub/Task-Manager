import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppService } from '../src/services/whatsappService.js';
import { getHealth } from '../src/controllers/health.controller.js';

const warnings = [];
const serviceLogger = { info() {}, warn(message) { warnings.push(message); }, error() {}, debug() {} };

test('a login taken by another copy is retried more and more slowly', async () => {
  const sockets = [];
  const service = createWhatsAppService({
    authInfoPath: 'backend/test-auth-replaced',
    authStateFactory: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
    socketFactory: () => {
      const handlers = {};
      const socket = {
        ws: { readyState: 1 }, user: { id: '920000000000:1@s.whatsapp.net' }, handlers,
        ev: { on(event, handler) { handlers[event] = handler; }, removeAllListeners() {} }, end() {}
      };
      sockets.push(socket);
      return socket;
    },
    reconnectDelaysMs: [0],
    replacedDelaysMs: [20, 60_000],
    onReady: async () => {},
    inboundDependencies: { getMonitoredGroups: async () => [] },
    serviceLogger
  });
  const replace = () => {
    sockets.at(-1).handlers['connection.update']({ connection: 'open' });
    sockets.at(-1).handlers['connection.update']({
      connection: 'close', lastDisconnect: { error: { output: { statusCode: 440 } } }
    });
  };
  await service.initialize();
  replace();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(sockets.length, 2, 'the first retry is quick, so a normal restart recovers');
  replace();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(sockets.length, 2, 'the second retry must wait');
  assert.match(service.getDiagnostics().lastError, /Another copy/);
  assert.match(warnings.at(-1), /60s/);
  await service.reconnect();
  assert.equal(sockets.length, 3, 'a manual reconnect does not wait');
  await service.close();
});

test('the public health page has no WhatsApp activity or phone number', async () => {
  let body;
  await getHealth({}, { status() { return this; }, json(data) { body = data; } }, (error) => { throw error; });
  assert.deepEqual(Object.keys(body.services.whatsapp).sort(), ['connectionStatus', 'lastConnectionAt', 'stats']);
});
