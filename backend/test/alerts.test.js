import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { commentController } from '../src/controllers/comment.controller.js';
import { notificationController } from '../src/controllers/notification.controller.js';
import { Comment } from '../src/models/comment.model.js';
import { Contact } from '../src/models/contact.model.js';
import { Notification } from '../src/models/notification.model.js';
import { Task } from '../src/models/task.model.js';
import { TaskEvent } from '../src/models/taskEvent.model.js';
import { User } from '../src/models/user.model.js';
import { alertPreferencesOf, isAlertAllowed, mergeAlertPreferences } from '../src/services/alertPreferences.js';
import { emailService } from '../src/services/email.service.js';
import { notificationService } from '../src/services/notification.service.js';
import { schedulerService } from '../src/services/scheduler.service.js';
import { findMentions } from '../src/utils/mentions.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'populate', 'limit', 'skip', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const call = (handler, req) => new Promise((resolve, reject) => {
  const res = { status(code) { this.code = code; return this; }, json(body) { resolve({ code: this.code, body }); return this; } };
  Promise.resolve(handler({ params: {}, query: {}, body: {}, ...req }, res, reject)).catch(reject);
});

test('mentions use the longest name and ignore email addresses', () => {
  const people = [{ name: 'Sana' }, { name: 'Sana Khan' }, { name: 'Ali' }];
  const names = (text) => findMentions(text, people).map(({ name }) => name);
  assert.deepEqual(names('Hi @sana khan, see this'), ['Sana Khan']);
  assert.deepEqual(names('@Sana and @Ali.'), ['Sana', 'Ali']);
  assert.deepEqual(names('@Alina or boss@ali.com'), []);
});

test('each alert has its own bell and email choice', () => {
  const standard = alertPreferencesOf({});
  assert.equal(standard.taskComments, true);
  assert.equal(standard.email.taskComments, false);
  assert.equal(standard.email.mentions, true);
  // Switched off before email had its own switch: stays off
  assert.equal(alertPreferencesOf({ notificationPreferences: { taskAssigned: false } }).email.taskAssigned, false);
  const user = { notificationPreferences: mergeAlertPreferences({}, { taskAssigned: false, email: { taskAssigned: true, taskComments: 'x' }, hack: true }) };
  assert.equal(isAlertAllowed(user, 'TASK_ASSIGNED'), false);
  assert.equal(isAlertAllowed(user, 'TASK_ASSIGNED', 'email'), true);
  assert.equal(user.notificationPreferences.email.taskComments, false);
  assert.equal('hack' in user.notificationPreferences, false);
  user.notificationPreferences.emailNotifications = false;
  assert.equal(isAlertAllowed(user, 'TASK_ASSIGNED', 'email'), false);
});

const commentSetup = (t, { users = [], contacts = [], task }) => {
  const sent = [];
  const emails = [];
  t.mock.method(User, 'find', () => chain(users));
  t.mock.method(User, 'findOne', ({ email }) => chain(users.find((user) => user.email === email) || null));
  t.mock.method(Contact, 'find', () => chain(contacts));
  t.mock.method(notificationService, 'dispatch', async (alert) => { sent.push(alert); });
  t.mock.method(emailService, 'sendEmail', async (email) => { emails.push(email); return { success: true }; });
  t.mock.method(Task, 'findById', () => chain(task));
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(Comment, 'create', async (value) => ({ _id: id(), ...value }));
  t.mock.method(Comment, 'findById', () => chain({ toJSON: () => ({}) }));
  return { sent, emails };
};

test('a comment on a task without a board tells the right people once', async (t) => {
  const boss = { _id: id(), name: 'Boss', email: 'boss@a.co', role: 'Admin' };
  const sana = { _id: id(), name: 'Sana Login', email: 'sana@a.co' };
  const creator = { _id: id(), name: 'Creator', email: 'c@a.co' };
  const task = { _id: id(), taskKey: 'TASK-1', title: 'Fix <b>door</b>', project: null, assignees: [], creator: creator._id,
    assignedContact: { fullName: 'Sana', email: 'Sana@a.co' } };
  const { sent, emails } = commentSetup(t, {
    task,
    users: [boss, sana, creator],
    contacts: [{ _id: id(), fullName: 'Sana', email: 'sana@a.co' }, { _id: id(), fullName: 'Bilal', email: 'bilal@a.co' }, { _id: id(), fullName: 'No Mail', email: '' }]
  });
  const { code, body } = await call(commentController.createComment, {
    params: { id: task._id }, user: boss, body: { content: '@Sana @Bilal @No Mail @Boss <i>look</i>' }
  });
  assert.equal(code, 201);
  assert.deepEqual(sent.map(({ recipientId, type }) => [String(recipientId), type]), [
    [String(sana._id), 'TASK_MENTION'], [String(creator._id), 'TASK_COMMENT_ADDED']
  ]);
  assert.match(sent[0].emailTemplate.text, /all-tasks\?task=.+&tab=comments/);
  assert.deepEqual(emails.map(({ to }) => to), ['bilal@a.co']);
  assert.doesNotMatch(emails[0].html, /<i>look|<b>door|all-tasks/);
  assert.deepEqual(body.data.mentioned, [{ name: 'Sana Login', told: true }, { name: 'Bilal', told: true }, { name: 'No Mail', told: false }]);
});

test('status and due date changes reach the login of the assigned contact, never the person who changed them', async (t) => {
  const sana = { _id: id(), name: 'Sana', email: 'sana@a.co' };
  const creator = { _id: id(), name: 'Creator' };
  const task = { _id: id(), taskKey: 'T-1', title: 'Job', assignees: [], creator, assignedContact: { _id: id(), fullName: 'Sana' } };
  const { sent } = commentSetup(t, { task, users: [sana] });
  t.mock.method(Contact, 'findById', () => chain({ email: 'sana@a.co', user: null }));
  await notificationService.notifyTaskStatusChanged(task, creator, 'To Do', 'Done');
  await notificationService.notifyTaskDueDateChanged(task, creator, null);
  await notificationService.notifyTaskDueDateChanged(task, sana, new Date('2027-01-05'));
  assert.deepEqual(sent.map(({ recipientId, title }) => [String(recipientId), title]), [
    [String(sana._id), 'Creator moved a task to Done'], [String(sana._id), 'Creator removed a due date']
  ]);
});

test('an alert can be read and removed, and a removed one does not come back', async (t) => {
  const user = { _id: id() };
  const alert = { _id: id(), save: async () => {}, toJSON() { return this; } };
  let removed = 0;
  t.mock.method(Notification, 'findOne', async () => alert);
  t.mock.method(Notification, 'deleteOne', async () => { removed += 1; });
  assert.equal((await call(notificationController.markAsRead, { params: { id: String(alert._id) }, user })).code, 200);
  assert.equal(alert.isRead, true);
  assert.equal((await call(notificationController.deleteNotification, { params: { id: String(alert._id) }, user })).code, 200);
  assert.ok(alert.dismissedAt instanceof Date);
  assert.equal(removed, 0);
});

test('due alerts go to the bell once, and email choices are respected', async (t) => {
  const creator = { _id: id(), email: 'creator@a.co', notificationPreferences: { emailNotifications: false } };
  const sana = { _id: id(), email: 'sana@a.co' };
  const late = { _id: id(), taskKey: 'T-1', title: 'Late', dueDate: new Date('2026-01-02'), assignees: [], creator, assignedContact: { fullName: 'Sana', email: 'sana@a.co', isActive: true } };
  const alone = { _id: id(), taskKey: 'T-2', title: 'Alone', dueDate: new Date('2026-01-02'), assignees: [], creator, assignedContact: null };
  const { sent, emails } = commentSetup(t, { users: [creator, sana] });
  t.mock.method(Task, 'find', (query) => chain(query.dueDate.$lt || query.dueDate.$gt ? [late, alone] : []));
  t.mock.method(Task, 'updateOne', async () => {});
  t.mock.method(Task, 'updateMany', async () => {});
  let known = [];
  t.mock.method(Notification, 'find', () => chain(known));
  await schedulerService.runDueRemindersCheck();
  assert.deepEqual(sent.map(({ recipientId }) => String(recipientId)), [String(sana._id), String(creator._id)]);
  assert.ok(!emails.some(({ to }) => to === 'creator@a.co'));
  assert.ok(emails.some(({ to }) => to === 'sana@a.co'));
  known = sent.map(({ dedupKey }) => ({ dedupKey }));
  sent.length = 0;
  await schedulerService.runDueRemindersCheck();
  assert.equal(sent.length, 0);
});
