import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { boardController } from '../src/controllers/board.controller.js';
import { BoardColumn } from '../src/models/boardColumn.model.js';
import { DateAlert } from '../src/models/dateAlert.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { alertStage, runDateAlerts } from '../src/services/dateAlert.service.js';
import { emailService } from '../src/services/email.service.js';
import { notificationService } from '../src/services/notification.service.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => {
  const query = {};
  for (const name of ['select', 'populate', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};

test('only the closest alert that has been reached applies, and never for a past date', () => {
  assert.deepEqual([31, 30, 12, 7, 1, 0, -1].map((left) => alertStage([30, 7, 0], left)), [null, 30, 30, 7, 7, 0, null]);
});

test('each person gets one email per run with all dates, once per stage, and a failed email is tried again', async (t) => {
  const now = new Date('2026-12-30T10:00:00Z');
  const boss = { _id: id(), name: 'Boss', email: 'boss@demo.co', role: 'Admin' };
  const sana = { _id: id(), name: 'Sana', email: 'sana@demo.co', role: 'Member' };
  const task = (title, value, more) => ({
    _id: id(), title, taskKey: 'V-1', project: { _id: id(), name: 'Vehicles' }, creator: boss._id, assignees: [],
    customFields: [{ key: 'custom_mot', value }], ...more
  });
  const tasks = [
    task('Tesla', '2027-01-06', { assignees: [sana._id] }),
    task('Toyota <b>', '2027-01-20T00:00:00.000Z', { assignees: [id()] }),
    task('Van', '2026-12-31', { creator: id(), assignedContact: { fullName: 'Ali', email: 'Ali@demo.co', isActive: true } }),
    task('Old login only', '2027-01-29', { creator: id() })
  ];
  const rows = new Map();
  let query;
  t.mock.method(BoardColumn, 'find', () => chain([{ key: 'custom_mot', label: 'MOT', alertDays: [30, 7] }]));
  t.mock.method(User, 'find', () => chain([boss, sana]));
  t.mock.method(Task, 'find', (where) => { query = where; return chain(tasks); });
  t.mock.method(DateAlert, 'updateOne', async ({ key, claimedAt }, { $set }) => {
    const row = rows.get(key);
    if (row && (row.sentAt || row.claimedAt >= claimedAt.$lt)) throw Object.assign(new Error('duplicate'), { code: 11000 });
    rows.set(key, { sentAt: null, ...$set });
  });
  t.mock.method(DateAlert, 'updateMany', async ({ key }, { $set }) => key.$in.forEach((one) => Object.assign(rows.get(one), $set)));
  const bell = t.mock.method(notificationService, 'dispatch', async () => ({}));
  let works = true;
  const mails = [];
  t.mock.method(emailService, 'sendEmail', async (mail) => { mails.push(mail); return { success: works || mail.to !== 'boss@demo.co' }; });

  works = false;
  assert.deepEqual(await runDateAlerts(now), { alerts: 5, emails: 2 });
  assert.deepEqual(query.customFields.$elemMatch.value, { $gte: '2026-12-30', $lt: '2027-01-30' });
  assert.deepEqual(mails.map(({ to }) => to).sort(), ['ali@demo.co', 'boss@demo.co', 'sana@demo.co']);
  assert.equal(bell.mock.calls[0].arguments[0].title, 'MOT in 7 days: 6 January 2027');
  const contactMail = mails.find(({ to }) => to === 'ali@demo.co');
  assert.equal(contactMail.subject, '[Reminder] MOT tomorrow: Van');
  assert.doesNotMatch(contactMail.html, /all-tasks/);
  const bossMail = mails.find(({ to }) => to === 'boss@demo.co');
  assert.equal(bossMail.subject, '[Reminder] 3 dates are coming up');
  assert.match(bossMail.html, /Toyota &lt;b&gt;/);

  // The failed email goes out on the next run, and only that one
  mails.length = 0;
  works = true;
  assert.deepEqual(await runDateAlerts(new Date(now.getTime() + 3600000)), { alerts: 3, emails: 1 });
  assert.deepEqual(mails.map(({ to }) => to), ['boss@demo.co']);
  assert.deepEqual(await runDateAlerts(new Date(now.getTime() + 7200000)), { alerts: 0, emails: 0 });

  // A new stage, and a renewed date, are told again
  tasks.splice(1);
  tasks[0].customFields[0].value = '2027-01-29';
  assert.equal((await runDateAlerts(new Date(now.getTime() + 7200000))).alerts, 2);
  assert.equal((await runDateAlerts(new Date('2027-01-22T10:00:00Z'))).alerts, 2);
});

test('alerts can only be set on date columns, with sensible days', async (t) => {
  const update = t.mock.method(BoardColumn, 'findOneAndUpdate', (where, change) => chain(where.type === 'Date' ? { alertDays: change.$set.alertDays } : null));
  const call = (alertDays) => new Promise((resolve, reject) => {
    boardController.updateColumn({ params: { id: String(id()) }, body: { alertDays } }, { status() { return this; }, json: resolve }, reject);
  });
  assert.deepEqual((await call([1, 30, 7, 7])).data.column.alertDays, [30, 7, 1]);
  assert.deepEqual((await call([])).data.column.alertDays, []);
  for (const bad of ['7', [-1], [366], [1.5], [1, 2, 3, 4, 5, 6, 7]]) await assert.rejects(call(bad), { statusCode: 400 });
  assert.equal(update.mock.callCount(), 2);
});

test('people who share an address get one email with their names, and each their own bell', async (t) => {
  const ali = { _id: id(), name: 'Ali', email: 'ali@demo.co', alertEmail: 'office@demo.co', role: 'Manager', notificationPreferences: { emailNotifications: false } };
  const sana = { _id: id(), name: 'Sana', email: 'sana@demo.co', alertEmail: 'office@demo.co', role: 'Manager' };
  t.mock.method(BoardColumn, 'find', () => chain([{ key: 'custom_mot', label: 'MOT', alertDays: [7] }]));
  t.mock.method(User, 'find', () => chain([ali, sana]));
  t.mock.method(Task, 'find', () => chain([{
    _id: id(), title: 'Tesla', taskKey: 'V-1', creator: ali._id, assignees: [], customFields: [{ key: 'custom_mot', value: '2027-01-06' }],
    assignedContact: { fullName: 'Sana Two', email: 'office@demo.co', isActive: true }
  }]));
  t.mock.method(DateAlert, 'updateOne', async () => {});
  t.mock.method(DateAlert, 'updateMany', async () => {});
  const bell = t.mock.method(notificationService, 'dispatch', async () => ({}));
  const mail = t.mock.method(emailService, 'sendEmail', async () => ({ success: true }));
  assert.deepEqual(await runDateAlerts(new Date('2026-12-30T10:00:00Z')), { alerts: 1, emails: 1 });
  assert.deepEqual(bell.mock.calls.map((call) => String(call.arguments[0].recipientId)), [String(ali._id), String(sana._id)]);
  assert.equal(new Set(bell.mock.calls.map((call) => call.arguments[0].dedupKey)).size, 2);
  assert.match(mail.mock.calls[0].arguments[0].html, /Ali, Sana/);
  assert.equal(mail.mock.calls[0].arguments[0].to, 'office@demo.co');
});
