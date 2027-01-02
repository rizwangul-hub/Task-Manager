import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { commentController } from '../src/controllers/comment.controller.js';
import { Comment } from '../src/models/comment.model.js';
import { Task } from '../src/models/task.model.js';
import { UpdateReminder } from '../src/models/updateReminder.model.js';
import { User } from '../src/models/user.model.js';
import { isAlertAllowed } from '../src/services/alertPreferences.js';
import { notificationService } from '../src/services/notification.service.js';
import { parseRemindAt, runUpdateReminders } from '../src/services/updateReminder.service.js';
import { whatsappReminderService } from '../src/services/whatsappReminder.service.js';
import { reminderChoices } from '../../frontend/src/utils/reminderTimes.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'populate', 'limit', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const call = (handler, req) => new Promise((resolve, reject) => {
  const res = { status(code) { this.code = code; return this; }, json(body) { resolve({ code: this.code, ...body }); } };
  Promise.resolve(handler(req, res, reject)).catch(reject);
});

test('a reminder needs a time that is still to come', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  assert.equal(parseRemindAt('2027-01-02T12:20:00Z', now).toISOString(), '2027-01-02T12:20:00.000Z');
  for (const wrong of [undefined, null, 5, 'soon', '2027-01-02T11:59:00Z', '2030-01-01T00:00:00Z']) assert.throws(() => parseRemindAt(wrong, now), { statusCode: 400 });
});

test('the quick choices: tomorrow at the same time, next week on its Monday', () => {
  const days = (now) => reminderChoices(now).slice(3).map(({ at }) => [at.getDate(), at.getHours()]);
  assert.deepEqual(days(new Date(2027, 0, 2, 14, 41)), [[3, 14], [4, 14]]); // Saturday
  assert.deepEqual(days(new Date(2027, 0, 4, 9, 0)), [[5, 9], [11, 9]]); // Monday
  assert.deepEqual(days(new Date(2027, 0, 3, 9, 0)), [[4, 9], [4, 9]]); // Sunday
});

test('a reminder asked for is emailed unless all emails are off', () => {
  assert.equal(isAlertAllowed({}, 'TASK_REMINDER', 'email'), true);
  assert.equal(isAlertAllowed({ notificationPreferences: { emailNotifications: false } }, 'TASK_REMINDER', 'email'), false);
  assert.equal(isAlertAllowed({ notificationPreferences: { emailNotifications: false } }, 'TASK_REMINDER'), true);
});

test('each due reminder is sent once, kept when sending fails, and dropped when the update is gone', async (t) => {
  const now = new Date('2027-01-02T12:00:00Z');
  const user = { _id: id(), isActive: true, role: 'Admin', name: 'Me' };
  const task = { _id: id(), title: 'Rent', taskKey: 'T-1', project: null };
  const update = { _id: id(), content: 'Received 200', author: { name: 'Sana' } };
  const row = (comment) => ({ _id: id(), user: user._id, comment, task: task._id, remindAt: new Date(now.getTime() - 1000), claimedAt: null });
  let rows = [row(update._id), row(id())];
  t.mock.method(UpdateReminder, 'find', () => chain(rows.filter((item) => !item.claimedAt)));
  t.mock.method(UpdateReminder, 'updateOne', async ({ _id }, { $set }) => {
    const found = rows.find((item) => item._id === _id && !item.claimedAt);
    if (found) Object.assign(found, $set);
    return { modifiedCount: found ? 1 : 0 };
  });
  t.mock.method(UpdateReminder, 'deleteOne', async ({ _id }) => { rows = rows.filter((item) => item._id !== _id); });
  t.mock.method(User, 'findById', async () => user);
  t.mock.method(Task, 'findById', () => chain(task));
  t.mock.method(Comment, 'findById', (value) => chain(value === update._id ? update : null));
  t.mock.method(whatsappReminderService, 'deliver', async () => 0);
  const whatsapp = t.mock.method(whatsappReminderService, 'collect', async () => {});
  let works = false;
  const send = t.mock.method(notificationService, 'dispatch', async () => (works ? { _id: id() } : null));

  await runUpdateReminders(now);
  assert.deepEqual(rows.map(({ comment }) => comment), [update._id]);
  await runUpdateReminders(now);
  assert.equal(send.mock.callCount(), 1);

  works = true;
  rows[0].claimedAt = null;
  await Promise.all([runUpdateReminders(now), runUpdateReminders(now)]);
  assert.equal(send.mock.callCount(), 2);
  assert.equal(rows.length, 0);
  assert.equal(whatsapp.mock.callCount(), 1);
  const [alert] = send.mock.calls[1].arguments;
  assert.equal(String(alert.recipientId), String(user._id));
  assert.match(alert.emailTemplate.text, new RegExp(`tab=comments&update=${update._id}`));
});

test('people edit only their own updates, and cannot touch one they may not see', async (t) => {
  const author = { _id: id(), role: 'Member' };
  const manager = { _id: id(), role: 'Manager' };
  const admin = { _id: id(), role: 'Admin' };
  const comment = { _id: id(), author: author._id, content: 'old', parentComment: null, save: async () => {} };
  const task = { _id: id(), assignees: [author._id], project: null };
  t.mock.method(Task, 'findById', () => chain(task));
  t.mock.method(Comment, 'findOne', () => chain(comment));
  t.mock.method((await import('../src/models/contact.model.js')).Contact, 'find', () => chain([]));
  const req = (user, body) => ({ user, body, params: { id: String(task._id), commentId: String(comment._id) } });
  await assert.rejects(call(commentController.editComment, req(manager, { content: 'x' })), { statusCode: 403 });
  await assert.rejects(call(commentController.editComment, req(author, { content: '  ' })), { statusCode: 400 });
  assert.equal((await call(commentController.editComment, req(author, { content: ' new ' }))).data.content, 'new');
  assert.equal((await call(commentController.editComment, req(admin, { content: 'by admin' }))).data.content, 'by admin');
  await assert.rejects(call(commentController.setReminder, req({ _id: id(), role: 'Member' }, { remindAt: new Date(Date.now() + 60000).toISOString() })), { statusCode: 403 });
});
