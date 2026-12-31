import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { parseStatuses, planningController } from '../src/controllers/planning.controller.js';
import { taskController } from '../src/controllers/task.controller.js';
import { Automation } from '../src/models/automation.model.js';
import { Contact } from '../src/models/contact.model.js';
import { Project } from '../src/models/project.model.js';
import { RepeatSchedule } from '../src/models/repeatSchedule.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { TaskEvent } from '../src/models/taskEvent.model.js';
import {
  DEFAULT_STATUSES, TaskStatus, getTaskStatuses, isKnownStatus, loadTaskStatuses, statusKeysIn, statusLabel
} from '../src/models/taskStatus.model.js';
import { nextRepeatDate, runRepeatSchedules } from '../src/services/repeat.service.js';
import { emailService } from '../src/services/email.service.js';
import { checkDeadlinesAndOverdue } from '../src/services/scheduler.service.js';
import { startOfDay } from '../src/utils/day.js';
import { taskAssignmentEmailService } from '../src/services/taskAssignmentEmail.service.js';
import { taskAssignmentNotificationService } from '../src/services/taskAssignmentNotification.service.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), role: 'Admin' };
const day = (text) => new Date(`${text}T00:00:00.000Z`);
const call = (handler, req) => new Promise((resolve, reject) => {
  const res = {
    status(code) { this.code = code; return this; }, setHeader() {},
    json(body) { resolve({ code: this.code, body }); return this; }, send(body) { resolve({ code: this.code, body }); return this; }
  };
  Promise.resolve(handler({ params: {}, query: {}, body: {}, user: admin, ...req }, res, reject)).catch(reject);
});
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'populate', 'limit', 'skip', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const connected = (t) => {
  const real = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
  t.after(() => { if (real) Object.defineProperty(mongoose.connection, 'readyState', real); else delete mongoose.connection.readyState; });
};
const plain = () => DEFAULT_STATUSES.map((status) => ({ ...status }));

test('statuses: rename keeps the stored value, new ones get their own', () => {
  const list = plain();
  list.find(({ key }) => key === 'Stuck').label = 'Need help';
  list.push({ label: 'Waiting for client', color: 'sky', category: 'stuck' }, { label: 'Stuck', color: 'red', category: 'active' });
  const saved = parseStatuses(list, DEFAULT_STATUSES);
  assert.equal(saved.find(({ label }) => label === 'Need help').key, 'Stuck');
  assert.equal(saved.find(({ label }) => label === 'Waiting for client').key, 'Waiting for client');
  assert.equal(saved.at(-1).key, 'Stuck (2)');
  assert.deepEqual(saved.map(({ order }) => order), saved.map((_, index) => index));
});

test('statuses: unsafe lists are refused', () => {
  const change = (edit) => { const list = plain(); edit(list); return () => parseStatuses(list, DEFAULT_STATUSES); };
  assert.throws(change((list) => { list[0].label = ' done '; }), /used twice/);
  assert.throws(change((list) => { list[0].label = ''; }), /1 to 40/);
  assert.throws(change((list) => list.shift()), /cannot be deleted/);
  assert.throws(change((list) => { list.at(-1).isHidden = true; }), /cannot be hidden/);
  assert.throws(change((list) => list.push({ label: 'Finished', category: 'done' })), /valid type/);
  assert.throws(change((list) => list.push({ key: 'Gone', label: 'Gone', category: 'active' })), /changed in the meantime/);
});

test('statuses: a saved status works everywhere and a used one cannot be deleted', async (t) => {
  connected(t);
  let saved = [...plain(), { key: 'Waiting', label: 'On hold', color: 'sky', category: 'stuck' }];
  t.mock.method(TaskStatus, 'find', () => chain(saved));
  assert.equal(await isKnownStatus('Waiting'), true);
  assert.equal(await isKnownStatus('Nope'), false);
  assert.equal(await isKnownStatus({ $ne: 1 }), false);
  assert.equal(statusLabel('Waiting'), 'On hold');
  assert.deepEqual(statusKeysIn('stuck'), ['Stuck', 'Blocked', 'Waiting']);
  const task = new Task({ title: 'A', taskKey: 'A-1', creator: id(), status: 'Waiting' });
  assert.equal(task.validateSync(), undefined);
  task.status = 'Nope';
  assert.match(task.validateSync().message, /not a valid task status/);

  let used = { status: 'Waiting' };
  let rule = null;
  t.mock.method(Task, 'findOne', () => chain(used));
  t.mock.method(Task, 'countDocuments', async () => 2);
  t.mock.method(Automation, 'findOne', () => chain(rule));
  t.mock.method(TaskStatus, 'bulkWrite', async () => {});
  const removed = t.mock.method(TaskStatus, 'deleteMany', async () => { saved = plain(); });
  const save = () => call(planningController.saveStatuses, { body: { statuses: plain() } });
  await assert.rejects(save(), /"On hold" is still used by 2 tasks/);
  used = null;
  rule = { name: 'Chase' };
  await assert.rejects(save(), /automation "Chase"/);
  assert.equal(removed.mock.callCount(), 0);
  rule = null;
  assert.equal((await save()).body.data.statuses.length, 9);
  assert.equal(getTaskStatuses().length, 9);
});

test('repeat dates: weekdays, month ends and missed runs', () => {
  const next = (nextDate, today, rest) => nextRepeatDate({ nextDate: day(nextDate), interval: 1, ...rest }, day(today)).toISOString().slice(0, 10);
  assert.equal(next('2027-01-01', '2027-01-01', { frequency: 'weekday' }), '2027-01-04');
  assert.equal(next('2027-01-01', '2027-01-01', { frequency: 'week', interval: 2 }), '2027-01-15');
  assert.equal(next('2027-01-31', '2027-01-31', { frequency: 'month', anchorDay: 31 }), '2027-02-28');
  assert.equal(next('2027-02-28', '2027-02-28', { frequency: 'month', anchorDay: 31 }), '2027-03-31');
  assert.equal(next('2026-12-01', '2026-12-26', { frequency: 'day' }), '2026-12-27');
  assert.equal(next('2026-12-15', '2026-12-15', { frequency: 'month', anchorDay: 15 }), '2027-01-15');
});

const repeatFixture = (t) => {
  connected(t);
  const contact = { _id: id(), fullName: 'Sara', isActive: true };
  const source = { _id: id(), taskKey: 'TASK-1', title: 'Weekly report', description: 'Send it', assignees: [], assignedContact: contact._id, priority: 'High', groupTitle: 'Office', customFields: [], isArchived: true, project: null };
  const schedule = { _id: id(), task: source._id, frequency: 'week', interval: 1, nextDate: day('2027-01-04'), dueInDays: 2, createdBy: admin._id };
  const state = { contact, source, schedule, created: [], updates: [], claimed: 1, subitems: [{ title: 'Check numbers', priority: 'Low' }] };
  t.mock.method(RepeatSchedule, 'find', () => chain([schedule]));
  t.mock.method(RepeatSchedule, 'updateOne', async (filter, update) => { state.updates.push(update); return { modifiedCount: state.claimed }; });
  t.mock.method(Task, 'findById', () => chain(state.source));
  t.mock.method(Task, 'find', () => chain(state.subitems));
  t.mock.method(Task, 'countDocuments', async () => 1);
  t.mock.method(Task, 'exists', async () => null);
  t.mock.method(Task, 'create', async (fields) => { if (state.createError) throw state.createError; const task = { _id: id(), ...fields }; state.created.push(task); return task; });
  t.mock.method(Contact, 'findOne', async () => state.contact);
  t.mock.method(Project, 'findById', async () => null);
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(Automation, 'find', () => chain([]));
  state.whatsapp = t.mock.method(taskAssignmentNotificationService, 'enqueue', async () => {});
  state.email = t.mock.method(taskAssignmentEmailService, 'enqueue', async () => {});
  return state;
};

test('a repeating task is copied with its person, due date and subitems', async (t) => {
  const state = repeatFixture(t);
  assert.equal(await runRepeatSchedules(new Date('2027-01-04T09:30:00Z')), 1);
  const [task, subitem] = state.created;
  assert.equal(task.title, 'Weekly report');
  assert.equal(task.status, 'To Do');
  assert.equal(task.dueDate.toISOString().slice(0, 10), '2027-01-06');
  assert.equal(String(task.assignedContact), String(state.contact._id));
  assert.equal(String(task.repeatSchedule), String(state.schedule._id));
  assert.equal(String(subitem.parentTask), String(task._id));
  assert.equal(state.whatsapp.mock.callCount() + state.email.mock.callCount(), 2);
  assert.equal(state.updates[0].$set.nextDate.toISOString().slice(0, 10), '2027-01-11');
  assert.equal(state.updates.at(-1).$set.lastError, null);
});

test('a repeat never runs twice, and a failed one is tried again', async (t) => {
  const state = repeatFixture(t);
  state.claimed = 0;
  assert.equal(await runRepeatSchedules(day('2027-01-04')), 0);
  assert.equal(state.created.length, 0);

  state.claimed = 1;
  state.createError = new Error('database is busy');
  assert.equal(await runRepeatSchedules(day('2027-01-04')), 0);
  assert.equal(state.updates.at(-1).$set.nextDate, state.schedule.nextDate);
  assert.match(state.updates.at(-1).$set.lastError, /busy/);

  // Once the copy exists, a later problem is reported but the date stays moved.
  state.createError = null;
  state.contact = null;
  assert.equal(await runRepeatSchedules(day('2027-01-04')), 1);
  assert.equal(state.updates.at(-1).$set.nextDate, undefined);
  assert.match(state.updates.at(-1).$set.lastError, /nobody assigned/);
});

test('repeat settings are checked', async (t) => {
  t.mock.method(Task, 'findById', () => chain({ _id: id(), parentTask: id() }));
  t.mock.method(RepeatSchedule, 'findOne', () => chain(null));
  const save = (body) => call(planningController.saveRepeat, { params: { id: String(id()) }, body: { frequency: 'week', nextDate: '2999-01-01', ...body } });
  await assert.rejects(save({ frequency: 'hour' }), /how often/);
  await assert.rejects(save({ interval: 0 }), /1 to 30/);
  await assert.rejects(save({ nextDate: '2020-01-01' }), /in the past/);
  await assert.rejects(save({ nextDate: '2999-02-31x' }), /Choose the date/);
  await assert.rejects(save({ dueInDays: 1.5 }), /0 to 60/);
  await assert.rejects(save({}), /main task/);
});

test('workload counts each task for the right person and shows free people', async (t) => {
  const sara = { _id: id(), fullName: 'Sara', isActive: true };
  const omar = { _id: id(), fullName: 'Omar', isActive: true };
  const user = { _id: id(), name: 'Admin' };
  t.mock.method(Contact, 'find', () => chain([omar, sara]));
  t.mock.method(Task, 'find', () => chain([
    { title: 'A', assignedContact: sara, assignees: [user] },
    { title: 'B', assignedContact: null, assignees: [user] },
    { title: 'C', assignees: [] },
    { title: 'Subitem of nobody', assignees: [], parentTask: id() }
  ]));
  const { body } = await call(planningController.getWorkload, {});
  assert.deepEqual(body.data.people.map(({ name, tasks }) => [name, tasks.map(({ title }) => title)]), [
    ['Omar', []], ['Sara', ['A']], ['Admin', ['B']], ['Nobody assigned', ['C']]
  ]);
});

test('the CSV shows status names and the assigned contact', async (t) => {
  connected(t);
  t.mock.method(TaskStatus, 'find', () => chain([{ key: 'Stuck', label: 'Need help', color: 'red', category: 'stuck' }]));
  await loadTaskStatuses();
  t.mock.method(Task, 'find', () => chain([{ taskKey: 'T-1', title: '=1+1', status: 'Stuck', priority: 'Low', assignedContact: { fullName: 'Sara' } }]));
  const { body } = await call(taskController.exportTasksCsv, {});
  assert.match(body, /"Need help"/);
  assert.match(body, /"Sara"/);
  assert.match(body, /"'=1\+1"/);
});

test('a task due today is not overdue until the day has passed', async (t) => {
  assert.equal(startOfDay(new Date('2026-12-27T09:16:00Z')).toISOString(), '2026-12-27T00:00:00.000Z');
  let query;
  t.mock.method(Task, 'find', (value) => { query = value; return chain([]); });
  t.mock.method(Task, 'countDocuments', async () => 0);
  t.mock.method(Task, 'aggregate', async () => []);
  await call(taskController.getTasks, { query: { dueFilter: 'overdue' } });
  assert.equal(query.dueDate.$lt.toISOString(), startOfDay(new Date()).toISOString());
});

test('My Work includes tasks given to the contact with the same email', async (t) => {
  t.mock.method(User, 'find', () => ({ select() { return this; }, limit() { return this; }, lean: async () => [] }));
  const contact = { _id: id() };
  const queries = [];
  let contactQuery;
  t.mock.method(Contact, 'find', (value) => { contactQuery = value; return chain([contact]); });
  t.mock.method(Task, 'find', (value) => { queries.push(value); return chain([]); });
  t.mock.method(Task, 'countDocuments', async () => 0);
  t.mock.method(Task, 'aggregate', async () => []);
  const user = { ...admin, email: 'Me@Example.com' };
  for (const handler of [taskController.getTasks, taskController.exportTasksCsv]) {
    await call(handler, { user, query: { assignee: 'me', search: 'rent' } });
  }
  assert.deepEqual(contactQuery, { $or: [{ user: admin._id }, { user: null, email: { $in: ['me@example.com'] } }] });
  for (const query of queries) {
    assert.deepEqual(query.$and[0].$or, [{ assignees: admin._id }, { assignedContact: { $in: [String(contact._id)] } }]);
    assert.equal(query.$or.length, 3);
  }
  assert.equal(queries.length, 2);
});

const reminderCheck = (t, tasks, failFor = []) => {
  const sent = [];
  const updates = [];
  const queries = [];
  t.mock.method(Task, 'find', (query) => { queries.push(query); return chain(query.overdueAlertSent ? tasks : []); });
  t.mock.method(User, 'find', () => chain([]));
  t.mock.method(Task, 'updateOne', async (filter, update) => { updates.push({ filter, update }); });
  t.mock.method(emailService, 'sendEmail', async (message) => {
    if (failFor.includes(message.to)) return { success: false, reason: 'refused' };
    sent.push(message);
    return { success: true };
  });
  return { sent, updates, queries };
};
const lateTask = (extra) => ({
  _id: id(), taskKey: 'T-9', title: 'Fix <b>door</b>', dueDate: day('2026-12-20'), assignees: [], creator: { email: 'Boss@shop.co.uk' },
  assignedContact: { fullName: 'Sana', email: 'sana@shop.co.uk', isActive: true }, alertEmailsSentTo: [], ...extra
});

test('the person given the task gets the overdue email, without a link they cannot open', async (t) => {
  const { sent, updates } = reminderCheck(t, [lateTask()]);
  await checkDeadlinesAndOverdue();
  const toContact = sent.filter(({ to }) => to === 'sana@shop.co.uk');
  assert.equal(toContact.length, 1);
  assert.match(toContact[0].text, /Hello Sana[\s\S]*overdue[\s\S]*20 December 2026/);
  assert.doesNotMatch(toContact[0].html, /<b>door|all-tasks/);
  const toBoss = sent.filter(({ to }) => to === 'boss@shop.co.uk');
  assert.equal(toBoss.length, 1);
  assert.doesNotMatch(toBoss[0].html, /<b>door/);
  assert.equal(updates[0].update.$set.overdueAlertSent, true);
});

test('an address that fails is retried without emailing everyone again', async (t) => {
  const task = lateTask();
  const { sent, updates } = reminderCheck(t, [task], ['sana@shop.co.uk']);
  await checkDeadlinesAndOverdue();
  assert.equal(updates[0].update.$set, undefined);
  task.alertEmailsSentTo = updates[0].update.$addToSet.alertEmailsSentTo.$each;
  assert.ok(task.alertEmailsSentTo.includes('overdueAlertSent:boss@shop.co.uk'));
  const before = sent.length;
  await checkDeadlinesAndOverdue();
  assert.equal(sent.length, before);
});

test('contacts who are inactive or have no email are left out', async (t) => {
  const { sent } = reminderCheck(t, [
    lateTask({ assignedContact: { fullName: 'Old', email: 'old@shop.co.uk', isActive: false } }),
    lateTask({ assignedContact: { fullName: 'None', email: '', isActive: true } })
  ]);
  await checkDeadlinesAndOverdue();
  assert.ok(sent.every(({ to }) => to && to !== 'old@shop.co.uk'));
});

test('giving a task to someone else lets that person be reminded', async () => {
  const task = Task.hydrate({ _id: id(), title: 'A', taskKey: 'T-1', creator: id(), assignedContact: id(), overdueAlertSent: true });
  task.assignedContact = id();
  await new Promise((resolve, reject) => Task.schema.s.hooks.execPre('save', task, [], (error) => (error ? reject(error) : resolve())));
  assert.equal(task.overdueAlertSent, false);
});
