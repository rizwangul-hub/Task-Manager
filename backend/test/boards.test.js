import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { boardController, parseFieldValue, parseGroups } from '../src/controllers/board.controller.js';
import { taskController } from '../src/controllers/task.controller.js';
import { Automation } from '../src/models/automation.model.js';
import { AutomationRun } from '../src/models/automationRun.model.js';
import { BoardColumn } from '../src/models/boardColumn.model.js';
import { BoardGroups } from '../src/models/boardGroup.model.js';
import { Contact } from '../src/models/contact.model.js';
import { Comment } from '../src/models/comment.model.js';
import { DateAlert } from '../src/models/dateAlert.model.js';
import { Project } from '../src/models/project.model.js';
import { Task } from '../src/models/task.model.js';
import { TaskEvent } from '../src/models/taskEvent.model.js';
import { User } from '../src/models/user.model.js';
import { runAutomations, runDateAutomations, runOverdueAutomations, runStatusAutomations, validateAutomation } from '../src/services/automation.service.js';
import { emailService } from '../src/services/email.service.js';
import { notificationService } from '../src/services/notification.service.js';
import { taskAssignmentEmailService } from '../src/services/taskAssignmentEmail.service.js';
import { taskAssignmentNotificationService } from '../src/services/taskAssignmentNotification.service.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), role: 'Admin' };
const call = (handler, req) => new Promise((resolve, reject) => {
  const res = { status(code) { this.code = code; return this; }, json(body) { resolve({ code: this.code, body }); return this; } };
  Promise.resolve(handler({ params: {}, query: {}, body: {}, user: admin, ...req }, res, reject)).catch(reject);
});
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'populate', 'limit', 'skip', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};

test('column values are checked against the column type', () => {
  const dropdown = { type: 'Dropdown', options: [{ label: 'Paid' }] };
  assert.equal(parseFieldValue(dropdown, 'Paid'), 'Paid');
  assert.equal(parseFieldValue(dropdown, 'Other'), undefined);
  assert.equal(parseFieldValue({ type: 'Number' }, 12.5), 12.5);
  assert.equal(parseFieldValue({ type: 'Number' }, '12'), undefined);
  assert.equal(parseFieldValue({ type: 'Checkbox' }, false), false);
  assert.equal(parseFieldValue({ type: 'Date' }, 'soon'), undefined);
  assert.equal(parseFieldValue({ type: 'Text' }, { $gt: '' }), undefined);
  assert.equal(parseFieldValue({ type: 'Text' }, ''), null);
});

test('a member can only fill cells on their own tasks', async (t) => {
  const member = { _id: id(), role: 'Member' };
  const updates = [];
  let assignees = [id()];
  t.mock.method(Contact, 'find', () => chain([]));
  t.mock.method(Task, 'findById', () => chain({ assignees, project: null }));
  t.mock.method(BoardColumn, 'findOne', async () => ({ key: 'custom_abcd', label: 'Cost', type: 'Number', options: [] }));
  t.mock.method(Task, 'updateOne', async (filter, update) => { updates.push(update); return { matchedCount: 0 }; });
  const request = { params: { id: String(id()) }, body: { key: 'custom_abcd', value: 5 }, user: member };
  await assert.rejects(call(boardController.setTaskField, request), /cannot edit/);
  assert.equal(updates.length, 0);
  assignees = [member._id];
  assert.equal((await call(boardController.setTaskField, request)).code, 200);
  assert.equal(updates[1].$push.customFields.value, 5);
});

test('columns: duplicate names, empty dropdowns and old keys', async (t) => {
  let existing = [];
  t.mock.method(BoardColumn, 'find', () => chain(existing));
  t.mock.method(BoardColumn, 'create', async (data) => data);
  const create = (body) => call(boardController.createColumn, { body });
  await assert.rejects(create({ label: 'Stage', type: 'Dropdown', options: [] }), /at least one label/);
  const { body } = await create({ label: 'Stage', type: 'Dropdown', options: [{ label: 'New' }, { label: 'new' }], key: 'custom_m1abcd' });
  assert.equal(body.data.column.key, 'custom_m1abcd');
  assert.equal(body.data.column.options.length, 1);
  existing = [{ key: 'x', label: 'STAGE', project: null }];
  await assert.rejects(create({ label: 'Stage', type: 'Text' }), /already exists/);
});

test('automation rules are validated', () => {
  const rule = (actions, trigger = { type: 'status_changed', value: 'Done' }) => validateAutomation({ name: 'R', trigger, actions });
  assert.equal(rule([{ type: 'set_priority', value: 'High' }]), null);
  assert.match(rule([]), /at least one/);
  assert.match(rule([{ type: 'set_status', value: 'Nope' }]), /valid status/);
  assert.match(rule([{ type: 'notify_contact', value: 'x' }]), /contact/);
  assert.match(rule([{ type: 'set_due_in_days', value: '-2' }]), /whole number/);
  assert.match(rule([{ type: 'archive' }], { type: 'other' }), /when/);
});

const automationSetup = (t, rules, taskFields = {}) => {
  t.mock.method(User, 'findOne', () => chain(null));
  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
  t.after(() => { delete mongoose.connection.readyState; });
  const log = { emails: [], assigned: [], ruleUpdates: [], created: [], childUpdates: [], runs: [], comments: [], saves: 0 };
  const task = {
    _id: id(), title: 'Fix <b>login', taskKey: 'TASK-1', status: 'Done', priority: 'Low', project: null, creator: id(),
    groupTitle: 'General Tasks', assignedContact: null, async save() { log.saves += 1; }, ...taskFields
  };
  t.mock.method(Automation, 'find', () => chain(rules.map((rule) => ({
    _id: id(), name: 'Rule', project: null, activeSince: new Date('2026-12-01'), ...rule
  }))));
  t.mock.method(Automation, 'updateOne', async (filter, update) => { log.ruleUpdates.push(update); });
  t.mock.method(AutomationRun, 'create', async (data) => { log.runs.push(data); return { ...data, _id: id() }; });
  t.mock.method(AutomationRun, 'updateOne', async () => {});
  t.mock.method(Comment, 'create', async (data) => { log.comments.push(data); });
  t.mock.method(Task, 'findById', () => chain(task));
  t.mock.method(Task, 'updateMany', async (filter, update) => { log.childUpdates.push(update); });
  t.mock.method(Task, 'countDocuments', async () => 0);
  t.mock.method(Task, 'exists', async () => null);
  t.mock.method(Task, 'create', async (data) => { log.created.push(data); return data; });
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(emailService, 'sendEmail', async (message) => { log.emails.push(message); return { success: true }; });
  t.mock.method(taskAssignmentNotificationService, 'enqueue', async (_task, contact) => { log.assigned.push(contact); });
  t.mock.method(taskAssignmentEmailService, 'enqueue', async () => {});
  return { log, task };
};
const onDone = { type: 'status_changed', value: 'Done' };

test('only matching rules run, and one rule can do several things', async (t) => {
  const { log, task } = automationSetup(t, [
    { trigger: onDone, actions: [{ type: 'move_to_group', value: 'Completed' }, { type: 'set_priority', value: 'High' }, { type: 'add_subitem', value: 'Send invoice' }] },
    { trigger: { type: 'status_changed', value: 'Stuck' }, actions: [{ type: 'archive', value: '' }] },
    { trigger: onDone, project: id(), actions: [{ type: 'archive', value: '' }] }
  ]);
  const { ran } = await runAutomations('status_changed', task, { actorId: admin._id, value: 'Done' });
  assert.equal(ran, 1);
  assert.equal(task.groupTitle, 'Completed');
  assert.equal(task.priority, 'High');
  assert.equal(task.isArchived, undefined);
  assert.equal(log.created[0].title, 'Send invoice');
  assert.equal(String(log.created[0].parentTask), String(task._id));
});

test('a new task keeps its person, and an unassigned one is assigned and told', async (t) => {
  const contact = { _id: id(), fullName: 'Sana', whatsappNumber: '', email: 'sana@pixx.test-mail.com' };
  const { log, task } = automationSetup(t, [{ trigger: { type: 'task_created', value: '' }, actions: [{ type: 'assign_contact', value: String(contact._id) }] }]);
  t.mock.method(Contact, 'findOne', async () => contact);
  await runAutomations('task_created', task);
  assert.equal(task.assignedContact, contact._id);
  assert.ok(task.contactAssignmentId);
  assert.deepEqual(log.assigned, [contact]);
  task.assignedContact = id();
  await runAutomations('task_created', task);
  assert.equal(log.assigned.length, 1);
});

test('messages are escaped, and delivery problems are recorded on the rule', async (t) => {
  const boss = { _id: id(), fullName: 'Boss', whatsappNumber: '', email: 'boss@pixx.test-mail.com' };
  const { log, task } = automationSetup(t, [{ trigger: onDone, actions: [{ type: 'notify_contact', value: String(boss._id) }] }]);
  t.mock.method(Contact, 'findOne', async () => boss);
  await (await runAutomations('status_changed', task, { value: 'Done' })).sending;
  assert.equal(log.emails[0].to, boss.email);
  assert.ok(!log.emails[0].html.includes('<b>login'));
  emailService.sendEmail.mock.mockImplementation(async () => ({ success: false, error: 'SMTP down' }));
  await (await runAutomations('status_changed', task, { value: 'Done' })).sending;
  assert.match(log.ruleUpdates.at(-1).$set.lastError, /SMTP down/);
});

test('a broken rule is recorded and never fails the user\'s change', async (t) => {
  const { log, task } = automationSetup(t, [{ trigger: onDone, actions: [{ type: 'assign_contact', value: String(id()) }] }]);
  t.mock.method(Contact, 'findOne', async () => null);
  await runAutomations('status_changed', task, { value: 'Done' });
  assert.equal(log.saves, 0);
  assert.match(log.ruleUpdates[0].$set.lastError, /missing or inactive/);
});

test('an overdue rule runs once per task and skips tasks late before it existed', async (t) => {
  const { log, task } = automationSetup(t, [{ trigger: { type: 'overdue', value: '' }, actions: [{ type: 'set_priority', value: 'Urgent' }] }], { status: 'To Do' });
  let filter;
  let claimed = false;
  t.mock.method(Task, 'find', (query) => { filter = query; return chain([{ _id: task._id }]); });
  t.mock.method(Task, 'updateOne', async () => { const modifiedCount = claimed ? 0 : 1; claimed = true; return { modifiedCount }; });
  const now = new Date('2026-12-20T09:00:00Z');
  assert.equal(await runOverdueAutomations(now), 1);
  assert.equal(await runOverdueAutomations(now), 0);
  assert.equal(task.priority, 'Urgent');
  assert.equal(log.saves, 1);
  assert.equal(filter.dueDate.$lte.toISOString(), '2026-12-19T09:00:00.000Z');
  assert.equal(filter.dueDate.$gte.toISOString(), '2026-11-30T00:00:00.000Z');
});

test('columns, conditions and dates of a rule are validated', () => {
  const board = id();
  const columns = [
    { key: 'custom_date', type: 'Date', label: 'Renewal', project: board, options: [] },
    { key: 'custom_stage', type: 'Dropdown', label: 'Stage', project: null, options: [{ label: 'New' }] }
  ];
  const rule = (change) => validateAutomation({ name: 'R', project: String(board), trigger: { type: 'task_created' }, actions: [{ type: 'archive' }], ...change }, columns);
  assert.equal(rule({ trigger: { type: 'date_arrives', column: 'custom_date', days: 30 }, conditions: [{ field: 'custom_stage', value: 'New' }] }), null);
  assert.equal(rule({ trigger: { type: 'date_arrives', column: 'dueDate', days: -2 } }), null);
  assert.match(rule({ trigger: { type: 'date_arrives', column: 'custom_stage', days: 1 } }), /date column/);
  assert.match(rule({ trigger: { type: 'date_arrives', column: 'custom_date', days: 1.5 } }), /whole number/);
  assert.match(rule({ project: null, trigger: { type: 'date_arrives', column: 'custom_date', days: 1 } }), /date column/);
  assert.match(rule({ trigger: { type: 'column_changed', column: 'gone' } }), /Choose a column/);
  assert.match(rule({ conditions: [{ field: 'creator', value: 'x' }] }), /condition/);
  assert.match(rule({ conditions: Array(4).fill({ field: 'status', value: 'Done' }) }), /up to 3/);
  assert.match(rule({ actions: [{ type: 'set_column', column: 'custom_stage', value: 'Old' }] }), /fits the "Stage"/);
  assert.equal(rule({ actions: [{ type: 'set_column', column: 'custom_date', value: '14' }] }), null);
  assert.match(rule({ actions: [{ type: 'move_to_board', value: 'x' }] }), /board/);
  assert.match(rule({ actions: [{ type: 'post_update', text: ' ' }] }), /Write the update/);
});

test('a rule only runs when all its conditions are true', async (t) => {
  const person = id();
  const rule = (conditions, value) => ({ trigger: onDone, conditions, actions: [{ type: 'set_priority', value }] });
  const { log, task } = automationSetup(t, [
    rule([{ field: 'groupTitle', isNot: true, value: 'General Tasks' }], 'High'),
    rule([{ field: 'custom_vip', isNot: false, value: 'true' }], 'High'),
    rule([{ field: 'assignedContact', isNot: false, value: String(person) }, { field: 'custom_people', isNot: false, value: String(person) }, { field: 'custom_vip', isNot: false, value: 'false' }], 'Urgent')
  ], { assignedContact: person, customFields: [{ key: 'custom_people', value: [String(person)] }] });
  await runAutomations('status_changed', task, { value: 'Done' });
  assert.equal(task.priority, 'Urgent');
  assert.equal(log.saves, 1);
  assert.equal(log.runs.length, 1);
});

test('a rule can move to another board, fill a column, write an update and use own words', async (t) => {
  const board = { _id: id(), name: 'Archive', projectKey: 'ARC' };
  const boss = { _id: id(), fullName: 'Boss', whatsappNumber: '', email: 'boss@pixx.test-mail.com' };
  const { log, task } = automationSetup(t, [{
    trigger: { type: 'column_changed', column: 'custom_stage', value: 'New' },
    actions: [
      { type: 'move_to_board', value: String(board._id) },
      { type: 'set_column', column: 'custom_paid', value: 'true' },
      { type: 'create_item', value: 'Follow up: {item}' },
      { type: 'post_update', text: 'Now {status} {constructor}' },
      { type: 'notify_contact', value: String(boss._id), text: 'Look at {item}' }
    ]
  }], { customFields: [] });
  t.mock.method(Project, 'findOne', async () => board);
  t.mock.method(Project, 'findById', async () => board);
  t.mock.method(BoardGroups, 'findOne', () => chain({ groups: [{ title: 'Old work' }] }));
  t.mock.method(BoardColumn, 'findOne', () => chain({ key: 'custom_paid', label: 'Paid', type: 'Checkbox', project: null }));
  t.mock.method(Contact, 'findOne', async () => boss);
  assert.equal((await runAutomations('column_changed', task, { column: 'custom_other', value: 'New' })).ran, 0);
  assert.equal((await runAutomations('column_changed', task, { column: 'custom_stage', value: 'Old' })).ran, 0);
  await (await runAutomations('column_changed', task, { column: 'custom_stage', value: 'New', actorId: admin._id })).sending;
  assert.equal(task.project, board._id);
  assert.equal(task.groupTitle, 'Old work');
  assert.equal(log.childUpdates[0].$set.project, board._id);
  assert.equal(task.customFields[0].value, true);
  assert.equal(log.created[0].title, 'Follow up: Fix <b>login');
  assert.match(log.comments[0].content, /^Now Done \{constructor\}\n\nAutomation: Rule$/);
  assert.match(log.emails[0].html, /Look at Fix &#60;b&#62;login/);
});

test('a date rule runs once for each date, in the morning, and not for dates before it existed', async (t) => {
  const { log, task } = automationSetup(t, [{
    _id: id(), trigger: { type: 'date_arrives', column: 'custom_date', days: 7 }, activeSince: new Date('2026-12-20T15:00:00Z'), actions: [{ type: 'set_priority', value: 'High' }]
  }], { customFields: [{ key: 'custom_date', value: '2026-12-28' }] });
  const claimed = new Set();
  t.mock.method(DateAlert, 'create', async ({ key }) => {
    if (claimed.has(key)) throw Object.assign(new Error('twice'), { code: 11000 });
    claimed.add(key);
  });
  let filter;
  t.mock.method(Task, 'find', (query) => { filter = query; return chain([task]); });
  assert.equal(await runDateAutomations(new Date('2026-12-21T05:00:00Z')), 0);
  assert.equal(await runDateAutomations(new Date('2026-12-21T09:00:00Z')), 1);
  assert.equal(await runDateAutomations(new Date('2026-12-21T10:00:00Z')), 0);
  assert.deepEqual(filter.customFields.$elemMatch.value, { $gte: '2026-12-27', $lt: '2026-12-29' });
  assert.equal(task.priority, 'High');
  assert.equal(log.saves, 1);
});

test('the parent is told when its last subitem is done', async (t) => {
  const parentId = id();
  const { task } = automationSetup(t, [], { parentTask: null });
  const asked = [];
  t.mock.method(Automation, 'find', (query) => { asked.push(query['trigger.type']); return chain([]); });
  let open = { _id: id() };
  t.mock.method(Task, 'exists', async () => open);
  const child = { ...task, _id: id(), parentTask: parentId };
  await runStatusAutomations(child);
  assert.deepEqual(asked, ['status_changed']);
  open = null;
  await runStatusAutomations(child);
  assert.deepEqual(asked, ['status_changed', 'status_changed', 'subitems_done']);
});

test('bulk edits report the tasks that failed', async (t) => {
  const good = String(id());
  const bad = String(id());
  t.mock.method(Task, 'updateMany', async () => {});
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(Task, 'findById', (value) => chain(value === good ? { _id: good, async save() {} } : null));
  const { body } = await call(boardController.bulkUpdate, { body: { ids: [good, bad, good], changes: { isArchived: true } } });
  assert.equal(body.data.updated, 1);
  assert.equal(body.data.failed[0].id, bad);
  await assert.rejects(call(boardController.bulkUpdate, { body: { ids: [good], changes: { creator: 'x' } } }), /one change/);
  await assert.rejects(call(boardController.bulkUpdate, { body: { ids: [{ $ne: null }], changes: { status: 'Done' } } }), /Select between/);
});

test('subitems take the board and group of their parent and stop at one level', async (t) => {
  const parent = { _id: id(), project: null, groupTitle: 'Website', parentTask: null };
  let created;
  t.mock.method(Task, 'findById', () => chain(created ? { ...created, assignees: [], creator: admin, toJSON() { return {}; } } : parent));
  t.mock.method(Task, 'countDocuments', async () => 0);
  t.mock.method(Task, 'exists', async () => null);
  t.mock.method(Task, 'create', async (data) => { created = { ...data, _id: id() }; return created; });
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(User, 'findById', async () => null);
  t.mock.method(notificationService, 'dispatch', async () => {});
  const request = { body: { title: 'Step 1', parentTask: String(parent._id), assignee: null } };
  assert.equal((await call(taskController.createTask, request)).code, 201);
  assert.equal(created.parentTask, parent._id);
  assert.equal(created.groupTitle, 'Website');
  created = null;
  parent.parentTask = id();
  await assert.rejects(call(taskController.createTask, request), /cannot have its own/);
});

test('changing the due date allows new reminders', async () => {
  const task = Task.hydrate({ _id: id(), title: 'A', taskKey: 'T-1', creator: id(), dueDate: new Date('2026-12-01'), overdueAlertSent: true });
  task.dueDate = new Date('2026-12-30');
  await new Promise((resolve, reject) => Task.schema.s.hooks.execPre('save', task, [], (error) => (error ? reject(error) : resolve())));
  assert.equal(task.overdueAlertSent, false);
  assert.deepEqual([...task.overdueAutomations], []);
});

test('groups are saved with their colour and order', async (t) => {
  assert.throws(() => parseGroups([{ title: 'Shop' }, { title: ' Shop ' }]), /used twice/);
  assert.throws(() => parseGroups([{ title: ' ' }]), /1 to 80/);
  assert.throws(() => parseGroups('x'), /up to/);
  let saved;
  t.mock.method(BoardGroups, 'updateOne', async (filter, update, options) => { saved = { filter, update, options }; });
  const project = id().toString();
  const { body } = await call(boardController.saveGroups, {
    body: { project, groups: [{ title: 'Second', color: 'red' }, { title: 'First', color: 'pink' }] }
  });
  assert.deepEqual(body.data.groups, [{ title: 'Second', color: 'red' }, { title: 'First', color: 'blue' }]);
  assert.equal(saved.filter.project, project);
  assert.equal(saved.options.upsert, true);
});

test('renaming a group keeps its colour and place', async (t) => {
  t.mock.method(Task, 'updateMany', async () => ({ modifiedCount: 2 }));
  const doc = new BoardGroups({ groups: [{ title: 'Old', color: 'red' }, { title: 'Other', color: 'green' }] });
  t.mock.method(doc, 'save', async () => doc);
  let filter;
  t.mock.method(BoardGroups, 'find', async (value) => { filter = value; return [doc]; });
  let left = { _id: id() };
  t.mock.method(Task, 'exists', async () => left);
  const project = id().toString();
  await call(boardController.renameGroup, { body: { from: 'Nothing', to: 'New', project } });
  assert.deepEqual(filter, { project: { $in: [project] } });
  left = null;
  await call(boardController.renameGroup, { body: { from: 'Nothing', to: 'New', project } });
  assert.deepEqual(filter, { project: { $in: [project, null] } });
  await call(boardController.renameGroup, { body: { from: 'Old', to: 'New' } });
  assert.deepEqual(filter, {});
  assert.deepEqual(doc.groups.map(({ title, color }) => [title, color]), [['New', 'red'], ['Other', 'green']]);
  await call(boardController.renameGroup, { body: { from: 'New', to: 'Other' } });
  assert.deepEqual(doc.groups.map(({ title }) => title), ['Other']);
});

test('the activity log names contacts and says when there is more', async (t) => {
  const contact = id();
  const event = { _id: id(), action: 'ASSIGNMENT_CHANGED', createdAt: new Date(), user: { name: 'A' }, task: { title: 'T' },
    details: { previousContactId: null, assignedContactId: contact } };
  let query;
  t.mock.method(TaskEvent, 'find', (value) => { query = value; return chain(Array.from({ length: 51 }, () => event)); });
  t.mock.method(Contact, 'find', () => chain([{ _id: contact, fullName: 'Sana' }]));
  const project = id().toString();
  const { body } = await call(boardController.getActivity, { query: { project, before: '2026-12-01T00:00:00Z' } });
  assert.equal(body.data.activity.length, 50);
  assert.equal(body.data.hasMore, true);
  assert.deepEqual(body.data.activity[0].details, { previousValue: null, newValue: 'Sana' });
  assert.equal(query.project, project);
  assert.ok(query.createdAt.$lt instanceof Date);
  await assert.rejects(call(boardController.getActivity, { query: { before: 'soon' } }), /Invalid date/);
});
