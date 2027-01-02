import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { authController } from '../src/controllers/auth.controller.js';
import { boardController } from '../src/controllers/board.controller.js';
import { commentController } from '../src/controllers/comment.controller.js';
import { contactController } from '../src/controllers/contact.controller.js';
import { projectController } from '../src/controllers/project.controller.js';
import { taskController } from '../src/controllers/task.controller.js';
import { Comment } from '../src/models/comment.model.js';
import { Contact } from '../src/models/contact.model.js';
import { Project } from '../src/models/project.model.js';
import { Task } from '../src/models/task.model.js';
import { TaskEvent } from '../src/models/taskEvent.model.js';
import { User } from '../src/models/user.model.js';
import { taskAccess, visibleTasks } from '../src/services/access.service.js';
import { createPasswordLink, isSessionOutdated, usePasswordLink } from '../src/services/account.service.js';
import { emailService } from '../src/services/email.service.js';
import { notificationService } from '../src/services/notification.service.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), name: 'Admin', role: 'Admin' };
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'populate', 'limit', 'skip', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const call = (handler, req) => new Promise((resolve, reject) => {
  const res = {
    cookies: 0,
    status(code) { this.code = code; return this; },
    json(body) { resolve({ code: this.code, body }); return this; },
    setHeader() {},
    send(body) { resolve({ code: this.code, body }); return this; },
    cookie() { this.cookies += 1; return this; }
  };
  Promise.resolve(handler({ params: {}, query: {}, body: {}, user: admin, ...req }, res, reject)).catch(reject);
});
const member = () => ({ _id: id(), role: 'Member', email: 'sana@a.co' });

test('what a member may do with a task', async (t) => {
  const contact = { _id: id() };
  t.mock.method(Contact, 'find', () => chain([contact]));
  t.mock.method(User, 'find', () => chain([]));
  const user = member();
  const board = (level) => ({ _id: id(), members: [user._id], access: level ? [{ user: user._id, level }] : [] });
  const other = { _id: id(), members: [id()], access: [] };
  const access = (task) => taskAccess(user, { assignees: [], assignedContact: null, project: null, ...task });
  const cases = [
    [{ project: other }, null],
    [{}, null],
    [{ assignedContact: id(), project: other }, null],
    [{ assignedContact: contact._id }, 'own'],
    [{ assignedContact: { _id: contact._id, fullName: 'Sana' }, project: other }, 'own'],
    [{ assignees: [user._id] }, 'own'],
    [{ project: board() }, 'view'],
    [{ project: board('own') }, 'view'],
    [{ project: board('own'), assignedContact: contact._id }, 'own'],
    [{ project: board('view'), assignedContact: contact._id }, 'view'],
    [{ project: board('edit') }, 'board'],
    [{ project: { ...other, manager: user._id } }, 'board']
  ];
  for (const [task, expected] of cases) assert.equal(await access(task), expected, JSON.stringify(task));
  assert.equal(await taskAccess({ _id: id(), role: 'Manager' }, { project: other }), 'manage');
});

test('whoever has a task also has its subitems', async (t) => {
  const contact = { _id: id() };
  t.mock.method(Contact, 'find', () => chain([contact]));
  t.mock.method(User, 'find', () => chain([]));
  let parent = { assignees: [], assignedContact: contact._id };
  t.mock.method(Task, 'findById', () => chain(parent));
  const subitem = { assignees: [], assignedContact: id(), project: null, parentTask: id() };
  assert.equal(await taskAccess(member(), subitem), 'own');
  parent = { assignees: [], assignedContact: id() };
  assert.equal(await taskAccess(member(), subitem), null);
});

test('members only list tasks of their boards and their own', async (t) => {
  const contact = { _id: id() };
  const user = member();
  const board = { _id: id(), members: [user._id], access: [{ user: user._id, level: 'view' }] };
  t.mock.method(Contact, 'find', () => chain([contact]));
  t.mock.method(User, 'find', () => chain([]));
  t.mock.method(Project, 'find', () => chain([board]));
  const { filter, accessTo } = await visibleTasks(user);
  assert.deepEqual(filter.$or, [{ assignees: user._id }, { assignedContact: { $in: [String(contact._id)] } }, { project: { $in: [board._id] } }]);
  assert.equal(accessTo({ project: board, assignees: [] }), 'view');
  assert.equal((await visibleTasks(admin)).filter, null);

  let query;
  t.mock.method(Task, 'find', (value) => { query = value; return chain([]); });
  t.mock.method(Task, 'countDocuments', async () => 0);
  for (const handler of [taskController.getTasks, taskController.exportTasksCsv]) {
    await call(handler, { user, query: { project: String(id()) } });
    assert.deepEqual(query.$and.at(-1), filter);
  }
});

test('members cannot open, change or comment on work that is not theirs', async (t) => {
  t.mock.method(Contact, 'find', () => chain([]));
  const user = member();
  const viewBoard = { _id: id(), members: [user._id], access: [{ user: user._id, level: 'view' }] };
  let task = { _id: id(), assignees: [], assignedContact: id(), project: { _id: id(), members: [], access: [] } };
  t.mock.method(Task, 'findById', () => chain(task));
  t.mock.method(Task, 'updateMany', async () => {});
  t.mock.method(Project, 'find', () => chain([]));
  const request = (body = {}) => ({ user, params: { id: String(task._id) }, body });
  await assert.rejects(call(taskController.getTaskById, request()), { statusCode: 403 });
  await assert.rejects(call(commentController.getComments, request()), { statusCode: 403 });
  task = { ...task, project: viewBoard };
  await assert.rejects(call(taskController.updateTask, request({ status: 'Done' })), { statusCode: 403 });
  await assert.rejects(call(taskController.changeStatus, request({ status: 'Done' })), { statusCode: 403 });
  await assert.rejects(call(commentController.createComment, request({ content: 'hi' })), { statusCode: 403 });
  await assert.rejects(call(boardController.moveTask, request({ groupTitle: 'Group' })), { statusCode: 403 });
  task = { ...task, project: { ...viewBoard, access: [{ user: user._id, level: 'edit' }] } };
  await assert.rejects(call(taskController.updateTask, request({ contactId: String(id()) })), /Only managers/);
  await assert.rejects(call(taskController.updateTask, request({ project: String(id()) })), /Only managers/);
});

test('colleagues see names, not phone numbers', async (t) => {
  let fields;
  const query = chain([{ fullName: 'Ali' }]);
  query.select = (value) => { fields = value; return query; };
  t.mock.method(Contact, 'find', () => query);
  await call(contactController.list, { user: member(), query: {} });
  assert.equal(fields, 'fullName jobTitle isActive');
});

const contactSetup = (t, { contact, user }) => {
  const state = { created: [], mails: [], user };
  const doc = { isActive: true, save: async () => {}, populate: async () => {}, toJSON() { return { ...this }; }, ...contact };
  t.mock.method(Contact, 'findById', async () => doc);
  t.mock.method(Contact, 'exists', async () => null);
  t.mock.method(User, 'findById', async () => state.user);
  t.mock.method(User, 'findOne', async () => state.user || null);
  t.mock.method(User, 'create', async (data) => { state.user = { _id: id(), isActive: true, ...data }; state.created.push(state.user); return state.user; });
  t.mock.method(User, 'updateOne', async (filter, update) => { state.token = update.$set; });
  t.mock.method(emailService, 'sendEmail', async (mail) => { state.mails.push(mail); return { success: true }; });
  return Object.assign(state, { doc });
};

test('a contact gets a login and a one-time link; email only when asked', async (t) => {
  const state = contactSetup(t, { contact: { _id: id(), fullName: 'Sana', email: 'sana@a.co' } });
  const request = { params: { id: String(state.doc._id) } };
  const { code, body } = await call(contactController.giveLogin, request);
  assert.equal(code, 201);
  assert.equal(state.created[0].role, 'Member');
  assert.equal(state.doc.user, state.created[0]._id);
  const token = body.data.link.split('#')[1];
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(state.token).includes(token));
  assert.equal(state.mails.length, 0);
  const again = await call(contactController.giveLogin, { ...request, body: { sendEmail: true } });
  assert.equal(state.created.length, 1);
  assert.notEqual(again.body.data.link, body.data.link);
  assert.equal(state.mails[0].to, 'sana@a.co');
  assert.equal(again.body.data.emailed, true);
});

test('logins: no email, wrong role, admins and existing accounts', async (t) => {
  const state = contactSetup(t, { contact: { _id: id(), fullName: 'Sana', email: '' } });
  const request = (body) => ({ params: { id: String(state.doc._id) }, body });
  await assert.rejects(call(contactController.giveLogin, request()), /email address/);
  await assert.rejects(call(contactController.giveLogin, request({ role: 'Admin' })), /Member or Manager/);
  state.doc.email = 'boss@a.co';
  state.user = { _id: id(), role: 'Admin', isActive: true, email: 'boss@a.co', save: async () => {} };
  const { body } = await call(contactController.giveLogin, request());
  assert.equal(body.data.link, null);
  await assert.rejects(call(contactController.giveLogin, request()), /login page/);
  await assert.rejects(call(contactController.updateLogin, request({ isActive: false })), { statusCode: 403 });
  state.user.role = 'Member';
  await call(contactController.updateLogin, request({ isActive: false, role: 'Manager' }));
  assert.deepEqual([state.user.isActive, state.user.role], [false, 'Manager']);
  await assert.rejects(call(contactController.giveLogin, request()), /Turn this login on/);
});

test('a password link works once and ends older sessions', async (t) => {
  const user = new User({ name: 'Sana', email: 'sana@a.co', passwordHash: 'x' });
  let saved;
  t.mock.method(User, 'updateOne', async (filter, update) => { saved = update.$set; });
  t.mock.method(User, 'findOneAndUpdate', async (filter, update) => {
    if (!saved || filter.passwordTokenHash !== saved.passwordTokenHash || !(saved.passwordTokenExpires > filter.passwordTokenExpires.$gt)) return null;
    saved = null;
    return Object.assign(user, update.$set);
  });
  const token = (await createPasswordLink(user, 1000)).split('#')[1];
  await assert.rejects(call(authController.setPassword, { body: { token, password: 'short' } }), /8 to 72/);
  await assert.rejects(call(authController.setPassword, { body: { token: { $ne: null }, password: 'long enough' } }), /already used/);
  const { body } = await call(authController.setPassword, { body: { token, password: 'long enough' } });
  assert.ok(body.data.accessToken);
  assert.ok(!JSON.stringify(body.data.user).includes('passwordHash'));
  assert.equal(await usePasswordLink(token, 'long enough'), null);
  const now = Math.floor(user.passwordChangedAt.getTime() / 1000);
  assert.equal(isSessionOutdated(user, { iat: now - 1 }), true);
  assert.equal(isSessionOutdated(user, { iat: now }), false);
  assert.equal(isSessionOutdated({}, { iat: 1 }), false);
  const old = (await createPasswordLink(user, -1)).split('#')[1];
  assert.equal(await usePasswordLink(old, 'long enough'), null);
});

test('asking for a password email does not tell who has an account', async (t) => {
  let user = null;
  const mails = [];
  t.mock.method(User, 'findOne', async () => user);
  t.mock.method(User, 'updateOne', async () => {});
  t.mock.method(emailService, 'sendEmail', async (mail) => { mails.push(mail); });
  const unknown = await call(authController.requestPasswordLink, { body: { email: 'x@a.co' } });
  user = { _id: id(), name: 'Sana', email: 'sana@a.co' };
  const known = await call(authController.requestPasswordLink, { body: { email: 'sana@a.co' } });
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.deepEqual(known, unknown);
  assert.deepEqual(mails.map(({ to }) => to), ['sana@a.co']);
});

test('board access keeps managers, ignores strangers and tells new people', async (t) => {
  const [sana, ali, boss, off] = [id(), id(), id(), id()];
  const project = { members: [boss, ali], access: [], save: async () => {} };
  t.mock.method(Project, 'findById', async () => project);
  t.mock.method(User, 'find', () => chain([
    { _id: sana, role: 'Member', isActive: true }, { _id: ali, role: 'EMPLOYEE', isActive: true },
    { _id: boss, role: 'Manager', isActive: true }, { _id: off, role: 'Member', isActive: false }
  ]));
  let told;
  t.mock.method(notificationService, 'notifyProjectMemberAdded', async (board, actor, ids) => { told = ids; });
  const save = (people) => call(projectController.saveAccess, { params: { id: String(id()) }, body: { people } });
  await assert.rejects(save([{ user: String(sana), level: 'owner' }]), { statusCode: 400 });
  await save([{ user: String(sana), level: 'edit' }, { user: String(off), level: 'view' }, { user: String(boss), level: 'view' }]);
  assert.deepEqual(project.members.map(String), [String(boss), String(sana)]);
  assert.deepEqual(project.access.map(({ user, level }) => [String(user), level]), [[String(sana), 'edit']]);
  assert.deepEqual(told, [String(sana)]);
});

test('updates: replies stay one level deep, tell the writer, and need edit rights', async (t) => {
  const writer = id();
  const parent = { _id: id(), parentComment: id(), author: writer };
  const task = { _id: id(), assignees: [], project: null };
  const created = [];
  let told;
  t.mock.method(Task, 'findById', () => chain(task));
  t.mock.method(Comment, 'findOne', () => chain(parent));
  t.mock.method(Comment, 'create', async (data) => { created.push(data); return { _id: id(), ...data }; });
  t.mock.method(Comment, 'findById', () => chain({ toJSON: () => created.at(-1) }));
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(notificationService, 'notifyTaskComment', async (...args) => { told = args[3]; return []; });
  const request = (parentComment) => ({ params: { id: String(task._id) }, body: { content: 'ok', parentComment } });
  await call(commentController.createComment, request(String(parent._id)));
  assert.equal(created[0].parentComment, parent.parentComment);
  assert.equal(told, writer);
  await assert.rejects(call(commentController.createComment, request({ $ne: null })), { statusCode: 404 });
});

test('a like can be given and taken back by whoever sees the task', async (t) => {
  const comment = { likes: [] };
  const updates = [];
  t.mock.method(Contact, 'find', () => chain([]));
  let project = null;
  t.mock.method(Task, 'findById', () => chain({ _id: id(), assignees: [], project }));
  t.mock.method(Comment, 'findOne', async () => comment);
  t.mock.method(Comment, 'findByIdAndUpdate', (value, update) => { updates.push(Object.keys(update)[0]); return chain({ likes: [] }); });
  const user = member();
  const like = () => call(commentController.toggleLike, { user, params: { id: String(id()), commentId: String(id()) } });
  await assert.rejects(like(), { statusCode: 403 });
  project = { _id: id(), members: [user._id], access: [{ user: user._id, level: 'view' }] };
  await like();
  comment.likes = [user._id];
  await like();
  assert.deepEqual(updates, ['$addToSet', '$pull']);
});
