import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { BoardColumn } from '../src/models/boardColumn.model.js';
import { DateAlert } from '../src/models/dateAlert.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { WhatsAppReminder } from '../src/models/whatsappReminder.model.js';
import { runDateAlerts } from '../src/services/dateAlert.service.js';
import { emailService } from '../src/services/email.service.js';
import { notificationService } from '../src/services/notification.service.js';
import { checkDeadlinesAndOverdue } from '../src/services/scheduler.service.js';
import { reminderRows, whatsappReminderService } from '../src/services/whatsappReminder.service.js';
import { createWhatsAppService } from '../src/services/whatsappService.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => {
  const query = {};
  for (const name of ['select', 'populate', 'lean', 'sort', 'limit']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const noon = new Date('2026-12-30T12:00:00Z');

test('who gets a reminder, and on which number', () => {
  const sana = { _id: id(), name: 'Sana', email: 'sana@a.co' };
  const contacts = [
    { email: 'Sana@a.co', whatsappNumber: '+447700900001' },
    { email: 'team@a.co', whatsappNumber: '+447700900002' },
    { email: 'team@a.co', whatsappNumber: '+447700900003' }
  ];
  const numbers = (entry) => reminderRows([{ key: 'k', text: 't', ...entry }], contacts).map(({ number }) => number);
  assert.deepEqual(numbers({ users: [sana] }), ['+447700900001']);
  assert.deepEqual(numbers({ users: [{ ...sana, whatsappNumber: '03001234567' }] }), ['+923001234567']);
  assert.deepEqual(numbers({ users: [{ _id: id(), email: 'team@a.co' }] }), []);
  assert.deepEqual(numbers({ contact: { isActive: true, whatsappNumber: '+447700900003', fullName: 'Ali' } }), ['+447700900003']);
  assert.deepEqual(numbers({ contact: { isActive: false, whatsappNumber: '+447700900003' } }), []);
  assert.deepEqual(numbers({ users: [sana], contact: { isActive: true, whatsappNumber: '+447700900001' } }), ['+447700900001']);
});

const waiting = (t, rows) => {
  const changes = [];
  t.mock.method(WhatsAppReminder, 'find', () => chain(rows));
  t.mock.method(WhatsAppReminder, 'updateMany', async ({ _id }, { $set }) => changes.push([_id.$in, $set.status]));
  return changes;
};

test('one message per number with all lines, and a link only for people with a login', async (t) => {
  const changes = waiting(t, [
    { _id: 1, number: '+1', name: 'Sana', text: 'MOT tomorrow', hasLogin: true },
    { _id: 2, number: '+2', name: 'Ali', text: 'Tax today' },
    { _id: 3, number: '+1', name: 'Sana', text: 'Overdue task', hasLogin: true },
    { _id: 4, number: '+3', name: 'Wrong', text: 'x' },
    { _id: 5, number: '+4', name: 'Later', text: 'x' }
  ]);
  const messages = [];
  const results = { '+3': { success: false, retryable: false, reason: 'Number not on WhatsApp' }, '+4': { success: false, retryable: true } };
  const send = async (number, text) => { messages.push([number, text]); return results[number] || { success: true }; };
  const [first, second] = await Promise.all([
    whatsappReminderService.deliver({ now: noon, isReady: () => true, send }),
    whatsappReminderService.deliver({ now: noon, isReady: () => true, send })
  ]);
  assert.deepEqual([first, second, messages.length], [2, 2, 4]);
  assert.match(messages[0][1], /Hello Sana[\s\S]*• MOT tomorrow\n• Overdue task[\s\S]*http/);
  assert.doesNotMatch(messages[1][1], /http/);
  assert.deepEqual(changes, [[[1, 3], 'sent'], [[2], 'sent'], [[4], 'failed']]);
});

test('nothing goes out at night or while WhatsApp is not connected', async (t) => {
  waiting(t, [{ _id: 1, number: '+1', text: 'x' }]);
  const send = t.mock.fn(async () => ({ success: true }));
  for (const [now, ready] of [[new Date('2026-12-30T02:00:00Z'), true], [new Date('2026-12-30T18:00:00Z'), true], [noon, false]]) {
    assert.equal(await whatsappReminderService.deliver({ now, isReady: () => ready, send }), 0);
  }
  assert.equal(send.mock.callCount(), 0);
});

test('due tasks and board dates are collected for the people who get the email', async (t) => {
  const boss = { _id: id(), name: 'Boss', email: 'boss@a.co', role: 'Admin', isActive: true };
  const quiet = { _id: id(), name: 'Quiet', email: 'quiet@a.co', isActive: true, notificationPreferences: { emailNotifications: false } };
  const collected = [];
  t.mock.method(whatsappReminderService, 'collect', async (entries) => { collected.push(...entries); });
  t.mock.method(emailService, 'sendEmail', async () => ({ success: true }));
  t.mock.method(notificationService, 'dispatch', async () => ({}));
  t.mock.method(User, 'find', () => chain([boss, quiet]));
  t.mock.method(Task, 'updateOne', async () => {});
  const task = {
    _id: id(), taskKey: 'T-1', title: 'Pay rent', dueDate: new Date('2026-12-20'), assignees: [quiet], creator: boss, project: { name: 'Office' },
    assignedContact: { fullName: 'Ali', email: 'ali@a.co', isActive: true, whatsappNumber: '+447700900003' }
  };
  const find = t.mock.method(Task, 'find', (query) => chain(query.overdueAlertSent ? [task] : []));
  await checkDeadlinesAndOverdue();
  assert.equal(collected[0].text, 'Overdue since 20 December 2026: Pay rent (Office)');
  assert.deepEqual([collected[0].users.map(({ name }) => name), collected[0].contact.fullName], [['Boss'], 'Ali']);

  collected.length = 0;
  t.mock.method(BoardColumn, 'find', () => chain([{ key: 'custom_mot', label: 'MOT', alertDays: [7] }]));
  t.mock.method(DateAlert, 'updateOne', async () => {});
  t.mock.method(DateAlert, 'updateMany', async () => {});
  find.mock.mockImplementation(() => chain([{ ...task, creator: boss._id, assignees: [quiet._id], customFields: [{ key: 'custom_mot', value: '2026-12-31' }] }]));
  await runDateAlerts(noon);
  assert.equal(collected[0].text, 'MOT tomorrow (31 December 2026): Pay rent (Office)');
  assert.deepEqual([collected[0].users.map(({ name }) => name), collected[0].contact.fullName], [['Boss'], 'Ali']);
});

test('incoming messages are not read while tasks from messages are off', async () => {
  for (const readsMessages of [false, true]) {
    const socket = Object.assign(new EventEmitter(), { user: { id: '1' } });
    let read = 0;
    const service = createWhatsAppService({
      socketFactory: () => ({ ev: socket, user: socket.user, end() {} }),
      authStateFactory: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
      serviceLogger: { info() {}, warn() {}, error() {}, debug() {} },
      readsMessages
    });
    await service.initialize();
    socket.emit('messages.upsert', { type: 'other', get messages() { read += 1; return []; } });
    assert.equal(read > 0, readsMessages);
    await service.close();
  }
});
