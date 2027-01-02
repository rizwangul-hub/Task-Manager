import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { importController } from '../src/controllers/import.controller.js';
import { contactController } from '../src/controllers/contact.controller.js';
import { BoardColumn } from '../src/models/boardColumn.model.js';
import { Comment } from '../src/models/comment.model.js';
import { Contact } from '../src/models/contact.model.js';
import { Project } from '../src/models/project.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { checkDeadlinesAndOverdue } from '../src/services/scheduler.service.js';
import { repairImportOrder } from '../src/services/taskOrder.service.js';
import { emailService } from '../src/services/email.service.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), role: 'Admin', name: 'Admin' };
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'populate', 'limit', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const call = (handler, body, params = {}) => new Promise((resolve, reject) => {
  const res = { status(code) { this.code = code; return this; }, json(data) { resolve({ code: this.code, ...data }); return this; } };
  Promise.resolve(handler({ params, body, user: admin }, res, reject)).catch(reject);
});
const people = [{ name: 'Me', isMe: true }, { name: 'Sana', email: 'sana@demo.co' }];
const item = (more) => ({ id: '1', parent: null, number: 1, title: 'MOT', group: 'Cars', status: 'To Do', priority: 'High', people: ['Sana'], fields: {}, ...more });

test('imported tasks keep their data, stay quiet when late, and are not added twice', async (t) => {
  const project = { _id: id(), projectKey: 'VEHI' };
  const sana = { _id: id() };
  let known = [];
  const saved = [];
  t.mock.method(Project, 'findOne', () => chain(project));
  t.mock.method(User, 'findOne', () => chain(sana));
  t.mock.method(BoardColumn, 'find', () => chain([{ key: 'custom_m7_1', label: 'Tax', type: 'Date' }]));
  t.mock.method(Task, 'find', () => chain(known));
  t.mock.method(Task, 'insertMany', async (docs) => { for (const doc of docs) await doc.validate(); saved.push(...docs); });
  const send = t.mock.method(emailService, 'sendEmail', async () => ({ success: true }));
  const body = {
    boardId: '7', people, items: [
      item({ due: '2020-01-01T00:00:00.000Z', created: '2019-12-01T10:00:00Z', fields: { custom_m7_1: '2020-02-01T00:00:00.000Z', other: 'x' } }),
      item({ id: '2', number: 2, parent: '1', due: '2999-01-01T00:00:00.000Z', people: ['Me'] })
    ]
  };
  assert.deepEqual((await call(importController.tasks, body)).data, { added: 2, skipped: 0 });
  const [late, sub] = saved;
  assert.equal(late.taskKey, 'VEHI-1');
  assert.equal(late.createdAt.toISOString(), '2019-12-01T10:00:00.000Z');
  assert.equal(String(late.assignees[0]), String(sana._id));
  assert.deepEqual(late.customFields.map(({ key }) => key), ['custom_m7_1']);
  assert.deepEqual([late.quietOverdue, sub.quietOverdue], [true, false]);
  assert.equal(String(sub.parentTask), String(late._id));
  assert.equal(String(sub.assignees[0]), String(admin._id));
  known = saved.map(({ _id, importId }) => ({ _id, importId }));
  assert.deepEqual((await call(importController.tasks, body)).data, { added: 0, skipped: 2 });
  assert.equal(send.mock.callCount(), 0);
});

test('imported updates keep writer, date and reply; bad files are refused', async (t) => {
  const task = { _id: id(), importId: 'monday:1' };
  const sana = { _id: id() };
  const saved = [];
  t.mock.method(Project, 'findOne', () => chain({ _id: id() }));
  t.mock.method(User, 'findOne', () => chain(sana));
  t.mock.method(Task, 'find', () => chain([task]));
  t.mock.method(Comment, 'find', () => chain([]));
  t.mock.method(Comment, 'insertMany', async (docs) => { for (const doc of docs) await doc.validate(); saved.push(...docs); });
  const update = { id: '5', item: '1', parent: null, user: 'Sana', at: '2024-07-06T14:19:13Z', text: 'Paid', files: [{ id: '9', name: 'a.pdf' }] };
  await call(importController.updates, { boardId: '7', people, updates: [update, { ...update, id: '6', parent: '5', text: 'Thanks' }] });
  assert.equal(String(saved[0].author), String(sana._id));
  assert.equal(saved[0].createdAt.toISOString(), '2024-07-06T14:19:13.000Z');
  assert.equal(saved[0].importFiles[0].name, 'a.pdf');
  assert.equal(String(saved[1].parentComment), String(saved[0]._id));
  await assert.rejects(call(importController.updates, { boardId: { $ne: 1 }, people, updates: [] }), { statusCode: 400 });
  await assert.rejects(call(importController.updates, { boardId: '7', people, updates: [{ ...update, item: '404' }] }), { statusCode: 409 });
});

test('someone unknown gets a login that is off, and a real one when invited', async (t) => {
  let created;
  t.mock.method(User, 'findOne', () => chain(null));
  t.mock.method(User, 'hashPassword', async () => 'hash');
  t.mock.method(User, 'create', async (data) => { created = data; return { _id: id() }; });
  t.mock.method(Project, 'findOne', () => chain({ _id: id() }));
  t.mock.method(Task, 'find', () => chain([]));
  t.mock.method(BoardColumn, 'find', () => chain([]));
  await call(importController.tasks, { boardId: '7', people, items: [] });
  assert.deepEqual([created.isActive, created.isImported], [false, true]);

  const user = new User({ name: 'Sana', email: 'sana@demo.co', passwordHash: 'hash', isActive: false, isImported: true });
  t.mock.method(user, 'save', async () => user);
  const contact = { _id: id(), fullName: 'Sana', email: 'sana@demo.co', isActive: true, save: async () => {}, populate: async () => {}, toJSON: () => ({}) };
  t.mock.method(Contact, 'findById', async () => contact);
  t.mock.method(Contact, 'exists', async () => null);
  t.mock.method(User, 'findOne', async () => user);
  t.mock.method(User, 'updateOne', async () => {});
  const result = await call(contactController.giveLogin, {}, { id: String(contact._id) });
  assert.deepEqual([user.isActive, user.isImported], [true, false]);
  assert.match(result.data.link, /set-password#/);
});

test('reminder emails skip logins that are off, and quiet tasks are never fetched as overdue', async (t) => {
  const queries = [];
  const task = {
    _id: id(), title: 'T', taskKey: 'T-1', dueDate: new Date(), assignees: [{ email: 'off@demo.co', isActive: false }, { email: 'on@demo.co', isActive: true }]
  };
  t.mock.method(Task, 'find', (query) => { queries.push(query); return chain(queries.length === 1 ? [task] : []); });
  t.mock.method(Task, 'updateOne', async () => {});
  t.mock.method(User, 'find', () => chain([]));
  const sentTo = [];
  t.mock.method(emailService, 'sendEmail', async ({ to }) => { sentTo.push(to); return { success: true }; });
  await checkDeadlinesAndOverdue();
  assert.ok(sentTo.includes('on@demo.co'));
  assert.ok(!sentTo.includes('off@demo.co'));
  assert.deepEqual(queries[1].quietOverdue, { $ne: true });
});

test('an import in parts keeps one order, and boards imported before that are put right once', async (t) => {
  const at = 1_798_630_918_000;
  const objectId = (ms) => mongoose.Types.ObjectId.createFromTime(Math.floor(ms / 1000));
  const project = { _id: id(), projectKey: 'GROU', importOrderBase: at };
  const saved = [];
  t.mock.method(Project, 'findOne', () => chain(project));
  t.mock.method(BoardColumn, 'find', () => chain([]));
  t.mock.method(Task, 'insertMany', async (docs) => { saved.push(...docs); });
  const find = t.mock.method(Task, 'find', () => chain([]));
  for (const number of [1, 51]) await call(importController.tasks, { boardId: '7', people: [], items: [item({ id: String(number), number, people: [] })] });
  assert.deepEqual(saved.map(({ position }) => position), [1 - at, 51 - at]);

  const late = at + 5000;
  const rows = [
    { _id: objectId(at), taskKey: 'GROU-1', position: 1 - at },
    { _id: objectId(at), taskKey: 'GROU-2', position: 50.5 - at }, // dragged
    { _id: objectId(late), taskKey: 'GROU-51', position: 51 - late }
  ];
  find.mock.mockImplementation(() => chain(rows));
  t.mock.method(Project, 'find', () => chain([{ _id: project._id }]));
  const write = t.mock.method(Task, 'bulkWrite', async () => ({}));
  const mark = t.mock.method(Project, 'updateOne', async () => ({}));
  await repairImportOrder();
  assert.deepEqual(write.mock.calls[0].arguments[0].map(({ updateOne }) => [updateOne.filter._id, updateOne.update.$set.position]), [[rows[2]._id, 51 - at]]);
  assert.deepEqual(mark.mock.calls[0].arguments[1], { $set: { importOrderBase: at } });
});
