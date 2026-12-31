import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { contactController } from '../src/controllers/contact.controller.js';
import { userController } from '../src/controllers/user.controller.js';
import { Contact } from '../src/models/contact.model.js';
import { Notification } from '../src/models/notification.model.js';
import { NotificationOutbox } from '../src/models/notificationOutbox.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { contactIdsOf } from '../src/services/access.service.js';
import { emailService } from '../src/services/email.service.js';
import { loginForContact } from '../src/services/loginMatch.service.js';
import { notificationService } from '../src/services/notification.service.js';
import { checkDeadlinesAndOverdue } from '../src/services/scheduler.service.js';
import { reminderRows } from '../src/services/whatsappReminder.service.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), name: 'Boss', role: 'Admin' };
const OFFICE = 'office@demo.co';
const chain = (value) => {
  const query = {};
  for (const name of ['select', 'limit', 'lean', 'sort', 'populate']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const call = (handler, body, params = {}) => new Promise((resolve, reject) => {
  const res = { status() { return this; }, json(data) { resolve(data); return this; } };
  Promise.resolve(handler({ params, body, query: {}, user: admin }, res, reject)).catch(reject);
});
const login = (name, email, more) => new User({ name, email, passwordHash: 'x', role: 'Manager', alertEmail: OFFICE, ...more });

test('a login signs in with its own address while the contact keeps the alert address', async (t) => {
  const mails = [];
  let known = null;
  let contact;
  t.mock.method(User, 'findOne', async ({ email }) => (known?.email === email ? known : null));
  t.mock.method(User, 'hashPassword', async () => 'hash');
  t.mock.method(User, 'create', async (data) => Object.assign(new User(data), { save: async () => {} }));
  t.mock.method(User, 'updateOne', async () => {});
  const create = User.create.mock;
  t.mock.method(Contact, 'findById', async () => contact);
  t.mock.method(Contact, 'exists', async (where) => (where.email ? { _id: id() } : null));
  t.mock.method(emailService, 'sendEmail', async (mail) => { mails.push(mail.to); return { success: true }; });
  const give = (fullName, loginEmail) => {
    contact = { _id: id(), fullName, email: OFFICE, isActive: true, save: async () => {}, populate: async () => {}, toJSON: () => ({}) };
    return call(contactController.giveLogin, { role: 'Manager', sendEmail: true, loginEmail }, { id: String(contact._id) });
  };
  await give('Kamran Ijaz', ' Kamran@Demo.co ');
  assert.deepEqual([create.calls[0].arguments[0].email, create.calls[0].arguments[0].alertEmail], ['kamran@demo.co', OFFICE]);
  assert.deepEqual([mails[0], contact.email], ['kamran@demo.co', OFFICE]);

  known = login('Fahad Rashid', OFFICE, { alertEmail: '' });
  await assert.rejects(give('Khurshid Anwar', ''), { statusCode: 409 });
  known = Object.assign(login('Khurshid Anwar', 'khurshid@demo.co', { alertEmail: '' }), { save: async () => {} });
  await give('Khurshid Anwar', 'khurshid@demo.co');
  assert.deepEqual([known.alertEmail, String(contact.user)], [OFFICE, String(known._id)]);
  await assert.rejects(give('Omar', 'nope'), { statusCode: 400 });
});

test('an Admin changes both addresses, and only a new sign-in address ends sessions', async (t) => {
  const user = login('Fahad Rashid', OFFICE, { alertEmail: '' });
  const contacts = [];
  t.mock.method(User, 'findById', async () => user);
  t.mock.method(User, 'exists', async () => null);
  t.mock.method(User, 'findOneAndUpdate', async (where, { $set }) => { user.set($set); return user; });
  t.mock.method(Contact, 'updateMany', async (where, { $set }) => { contacts.push($set.email); });
  const change = (body) => call(userController.updateLogin, body, { id: String(user._id) });
  await change({ email: 'fahad@demo.co', alertEmail: OFFICE });
  assert.deepEqual([user.email, user.alertEmail], ['fahad@demo.co', OFFICE]);
  const ended = user.passwordChangedAt;
  assert.ok(ended);
  await change({ alertEmail: 'fahad@demo.co' });
  assert.equal(user.alertEmail, '');
  assert.equal(user.passwordChangedAt, ended);
  assert.deepEqual(contacts, [OFFICE, 'fahad@demo.co']);
  await assert.rejects(change({ alertEmail: 'x' }), { statusCode: 400 });
  await assert.rejects(change({ alertEmail: { $ne: 1 } }), { statusCode: 400 });
});

test('changing the address of a contact moves the alerts, not the sign-in address', async (t) => {
  const user = login('Sana Two', 'sana@demo.co');
  t.mock.method(user, 'save', async () => user);
  const contact = { _id: id(), fullName: 'Sana', email: OFFICE, user: user._id, isActive: true, save: async () => {}, populate: async () => {}, toJSON: () => ({}) };
  t.mock.method(Contact, 'findById', async () => contact);
  t.mock.method(User, 'findById', async () => user);
  await call(contactController.update, { email: 'new@demo.co' }, { id: String(contact._id) });
  assert.deepEqual([user.email, user.alertEmail, contact.email], ['sana@demo.co', 'new@demo.co', 'new@demo.co']);
});

test('people with one alert address keep their own work and WhatsApp number', async (t) => {
  const ali = login('Ali One', 'ali@demo.co');
  const sana = login('Sana Two', 'sana@demo.co');
  const contacts = ['Ali Khan', 'Sana', 'Omar'].map((fullName, index) => ({ _id: id(), fullName, email: OFFICE, isActive: true, whatsappNumber: `92300000000${index}` }));
  t.mock.method(Contact, 'find', () => chain(contacts));
  t.mock.method(User, 'find', () => chain([ali, sana]));
  assert.deepEqual(await contactIdsOf({ _id: sana._id, email: sana.email, alertEmail: OFFICE }), [String(contacts[1]._id)]);
  assert.equal(loginForContact(contacts[2], [ali, sana]), null);
  assert.equal(loginForContact(contacts[2], [ali]), null);
  assert.equal(loginForContact({ fullName: 'Ali', email: OFFICE, user: sana._id }, [ali, sana]), sana);
  assert.deepEqual(reminderRows([{ key: 'k', text: 't', users: [ali, sana] }], contacts).map(({ number }) => number), ['+923000000000', '+923000000001']);
});

test('one event sends one email to a shared mailbox, and a bell to each person', async (t) => {
  const people = [login('Ali One', 'ali@demo.co'), login('Sana Two', 'sana@demo.co'), login('Omar', 'omar@demo.co', { alertEmail: '' })];
  const queued = [];
  let bells = 0;
  t.mock.method(User, 'findById', async (key) => people.find((user) => user._id === key));
  t.mock.method(Notification, 'create', async (data) => { bells += 1; return { _id: id(), ...data, toJSON: () => ({}) }; });
  t.mock.method(Notification, 'updateOne', async () => {});
  t.mock.method(NotificationOutbox, 'create', async (data) => { queued.push(data.recipientEmail); return { ...data, attempts: 0, save: async () => {} }; });
  t.mock.method(emailService, 'sendEmail', async () => ({ success: true }));
  const send = (user) => notificationService.dispatch({ recipientId: user._id, type: 'TASK_ASSIGNED', title: 'T', message: 'M', emailTemplate: { subject: 'S', html: 'H', text: 'X' } });
  for (const user of people) await send(user);
  await send(people[0]);
  assert.deepEqual(queued, [OFFICE, 'omar@demo.co', OFFICE]);
  assert.equal(bells, 4);
});

test('due reminders go to the alert address, once', async (t) => {
  const mails = [];
  const people = [login('Ali One', 'ali@demo.co'), login('Sana Two', 'sana@demo.co')];
  let first = true;
  t.mock.method(Task, 'find', () => { const rows = first ? [{ _id: id(), title: 'T', taskKey: 'T-1', dueDate: new Date(), assignees: people, creator: people[0] }] : []; first = false; return chain(rows); });
  t.mock.method(Task, 'updateOne', async () => {});
  t.mock.method(User, 'find', () => chain(people));
  t.mock.method(emailService, 'sendEmail', async (mail) => { mails.push(mail.to); return { success: true }; });
  await checkDeadlinesAndOverdue();
  assert.equal(mails.filter((to) => to === OFFICE).length, 1);
  assert.ok(!mails.some((to) => /ali|sana/.test(to)));
});
