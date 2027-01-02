import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { dashboardController } from '../src/controllers/dashboard.controller.js';
import { Contact } from '../src/models/contact.model.js';
import { Dashboard } from '../src/models/dashboard.model.js';
import { Project } from '../src/models/project.model.js';
import { Task } from '../src/models/task.model.js';
import { DEFAULT_STATUSES } from '../src/models/taskStatus.model.js';
import { User } from '../src/models/user.model.js';
import { DEFAULT_WIDGETS, parseWidgets, taskFigures } from '../src/services/dashboard.service.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), role: 'Admin' };
const manager = { _id: id(), role: 'Manager' };
const call = (handler, req = {}) => new Promise((resolve, reject) => {
  const res = { status(code) { this.code = code; return this; }, json(body) { resolve({ code: this.code, body }); return this; } };
  Promise.resolve(handler({ params: {}, query: {}, body: {}, user: admin, ...req }, res, reject)).catch(reject);
});
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'limit', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};

const now = new Date('2027-01-06T09:00:00Z'); // a Wednesday
const day = (text) => new Date(`${text}T00:00:00Z`);
const [bilal, sana, sanaLogin, ali, shop, rent] = Array.from({ length: 6 }, id);
const names = {
  boards: new Map([[String(shop), 'Shop'], [String(rent), 'Rent']]),
  contacts: new Map([[String(bilal), 'Bilal'], [String(sana), 'Sana']]),
  users: new Map([[String(sanaLogin), 'Sana D.'], [String(ali), 'Ali']]),
  contactOfUser: new Map([[String(sanaLogin), String(sana)]])
};
const task = (title, status, more = {}) => ({
  _id: id(), title, status, priority: 'Medium', project: shop, groupTitle: 'Orders', assignees: [], assignedContact: null, customFields: [], dueDate: null, completedAt: null, createdAt: day('2027-01-05'), ...more
});
const tasks = [
  task('Late', 'To Do', { dueDate: day('2027-01-05'), assignedContact: bilal, customFields: [{ key: 'cost', value: 10.1 }] }),
  task('Today', 'Working on it', { dueDate: day('2027-01-06'), assignedContact: sana, assignees: [sanaLogin, ali], customFields: [{ key: 'cost', value: 20.2 }] }),
  task('Next week', 'Stuck', { dueDate: day('2027-01-13'), project: rent, priority: 'Urgent' }),
  task('In six days', 'Stuck', { dueDate: day('2027-01-12'), project: rent, assignedContact: bilal }),
  task('Finished late', 'Done', { dueDate: day('2027-01-01'), completedAt: day('2027-01-04'), createdAt: day('2026-12-27'), assignedContact: bilal }),
  task('No board', 'Backlog', { project: null, groupTitle: undefined, createdAt: day('2020-01-01') })
];
const figures = taskFigures(tasks, { statuses: DEFAULT_STATUSES, names, now });
const count = (show, column) => figures.answer({ type: 'number', show, column }).value;

test('dashboard: numbers count the right items and can add up a column', () => {
  assert.deepEqual(['all', 'open', 'done', 'overdue', 'soon', 'stuck', 'undated'].map((show) => count(show)), [6, 5, 1, 1, 2, 2, 1]);
  assert.equal(count('open', 'cost'), 30.3);
  assert.equal(count('done', 'cost'), 0);
});

test('dashboard: charts group by status, person, board, group, priority and month', () => {
  const rows = (by, show = 'open') => figures.answer({ type: 'chart', show, by }).rows.map(({ label, value }) => [label, value]);
  assert.deepEqual(rows('status', 'all'), [['Backlog', 1], ['To Do', 1], ['Working on it', 1], ['Stuck', 2], ['Done', 1]]);
  // The login of Sana is the same person as the contact Sana
  assert.deepEqual(rows('person'), [['Bilal', 2], ['Nobody assigned', 2], ['Ali', 1], ['Sana', 1]]);
  assert.deepEqual(rows('board'), [['Rent', 2], ['Shop', 2], ['No board', 1]]);
  assert.deepEqual(rows('group'), [['Orders', 4], ['General Tasks', 1]]);
  assert.deepEqual(rows('priority'), [['Urgent', 1], ['Medium', 4]]);
  assert.deepEqual(rows('dueMonth', 'all'), [['2027-01', 5], ['No date', 1]]);
});

test('dashboard: many rows are folded into one, and nothing is lost', () => {
  const many = Array.from({ length: 20 }, (_, index) => task(`T${index}`, 'To Do', { groupTitle: `Group ${index}` }));
  const { rows } = taskFigures(many, { statuses: DEFAULT_STATUSES, names, now }).answer({ type: 'chart', show: 'all', by: 'group' });
  assert.equal(rows.length, 12);
  assert.deepEqual([rows.at(-1).key, rows.at(-1).label, rows.at(-1).value], ['other', '9 others', 9]);
  assert.equal(rows.reduce((sum, row) => sum + row.value, 0), 20);
});

test('dashboard: battery, workload, trend and list', () => {
  const battery = figures.answer({ type: 'battery' });
  assert.deepEqual([battery.done, battery.total], [1, 6]);
  const workload = figures.answer({ type: 'workload' }).rows;
  assert.deepEqual(workload.find(({ label }) => label === 'Bilal'), { key: `contact:${bilal}`, label: 'Bilal', stuck: 1, active: 0, todo: 1, total: 2 });
  const trend = figures.answer({ type: 'trend', weeks: 8 }).rows;
  assert.equal(trend.length, 8);
  assert.deepEqual(trend.at(-1), { key: '2027-01-04', added: 4, finished: 1 });
  // 27 December 2026 is a Sunday, so it belongs to the week of the 21st
  assert.equal(trend.find(({ key }) => key === '2026-12-21').added, 1);
  const list = figures.answer({ type: 'items', show: 'open' });
  assert.equal(list.total, 5);
  assert.equal(list.items[0].title, 'Late');
  assert.deepEqual([list.items[0].board, list.items[0].people], ['Shop', ['Bilal']]);
});

test('dashboard: the moment of an import is not a week in the trend', () => {
  const imported = (createdAt, more) => task('Old', 'Done', { _id: mongoose.Types.ObjectId.createFromTime(now / 1000), importId: 'm:1', createdAt, completedAt: createdAt, ...more });
  const list = [imported(now), imported(day('2027-01-05')), imported(now, { importId: undefined })];
  const { rows } = taskFigures(list, { statuses: DEFAULT_STATUSES, names, now }).answer({ type: 'trend', weeks: 8 });
  assert.deepEqual(rows.at(-1), { key: '2027-01-04', added: 2, finished: 2 });
});

test('dashboard: the items behind a part add up to its number', () => {
  for (const by of ['status', 'person', 'board', 'group', 'priority', 'dueMonth']) {
    for (const row of figures.answer({ type: 'chart', show: 'open', by }).rows) {
      assert.equal(figures.behind('open', [[by, row.key]]).total, row.value, `${by} ${row.key}`);
    }
  }
  const stuck = figures.behind('open', [['person', `contact:${bilal}`], ['category', 'stuck']]);
  assert.deepEqual(stuck.items.map(({ title }) => title), ['In six days']);
  assert.equal(figures.behind('open', [['__proto__', 'x']]).total, 0);
});

test('dashboard: only known settings of a widget are kept', () => {
  assert.equal(parseWidgets(DEFAULT_WIDGETS).length, DEFAULT_WIDGETS.length);
  const [widget] = parseWidgets([{ id: 'a', type: 'chart', title: ' Cost ', size: 'huge', show: 'x', by: { $ne: 1 }, column: 'cost', $set: 1 }]);
  assert.deepEqual(widget, { id: 'a', type: 'chart', title: 'Cost', size: 'half', show: 'all', by: 'status', column: 'cost' });
  assert.throws(() => parseWidgets([{ id: 'a', type: 'pie', title: 'x' }]), /valid kind/);
  assert.throws(() => parseWidgets([{ id: 'a', type: 'number', title: '' }]), /name/);
  assert.throws(() => parseWidgets([{ id: 'a', type: 'battery', title: 'x' }, { id: 'a', type: 'battery', title: 'y' }]), /own ID/);
  assert.throws(() => parseWidgets(Array.from({ length: 31 }, (_, index) => ({ id: `${index}`, type: 'battery', title: 'x' }))), /up to 30/);
});

test('dashboard: the main one is always there and is saved on the first change', async (t) => {
  t.mock.method(Dashboard, 'find', () => chain([]));
  const { body } = await call(dashboardController.list, { user: manager });
  assert.deepEqual([body.data.dashboards.length, body.data.dashboards[0]._id, body.data.dashboards[0].canChange], [1, 'main', true]);

  t.mock.method(Dashboard, 'findOne', () => chain(null));
  const update = t.mock.method(Dashboard, 'findOneAndUpdate', (_, change) => chain({ _id: id(), isMain: true, ...change.$set }));
  const saved = await call(dashboardController.update, { user: manager, params: { id: 'main' }, body: { name: 'Office', isShared: false } });
  assert.deepEqual([saved.body.data.dashboard._id, saved.body.data.dashboard.name, saved.body.data.dashboard.isShared], ['main', 'Office', true]);
  assert.equal(update.mock.calls[0].arguments[1].$set.widgets.length, DEFAULT_WIDGETS.length);
  assert.equal(update.mock.calls[0].arguments[2].upsert, true);
  await assert.rejects(call(dashboardController.remove, { params: { id: 'main' } }), /cannot be deleted/);
});

test('dashboard: a private one is only for its maker, a shared one is changed by its maker or an Admin', async (t) => {
  const owner = { _id: id(), role: 'Manager' };
  let saved = { _id: id(), name: 'Mine', boards: [], widgets: [], isShared: false, createdBy: owner._id };
  t.mock.method(Dashboard, 'findById', () => chain(saved));
  const remove = t.mock.method(Dashboard, 'deleteOne', async () => ({}));
  const params = { id: String(saved._id) };
  await assert.rejects(call(dashboardController.getData, { user: admin, params }), /does not exist/);
  saved = { ...saved, isShared: true };
  await assert.rejects(call(dashboardController.remove, { user: manager, params }), /Only its maker/);
  await call(dashboardController.remove, { user: admin, params });
  await call(dashboardController.remove, { user: owner, params });
  assert.equal(remove.mock.callCount(), 2);
  await assert.rejects(call(dashboardController.update, { params, body: { boards: [{ $ne: 1 }] } }), /valid boards/);
});

test('dashboard: numbers come from its own boards, without subitems and binned items', async (t) => {
  const saved = { _id: id(), name: 'Shop', boards: [shop], widgets: parseWidgets([{ id: 'n', type: 'number', title: 'All', show: 'all' }]), isShared: true, createdBy: admin._id };
  t.mock.method(Dashboard, 'findById', () => chain(saved));
  t.mock.method(Dashboard, 'findOne', () => chain(null));
  t.mock.method(Project, 'find', () => chain([{ _id: rent, name: 'Rent' }, { _id: shop, name: 'Shop' }]));
  t.mock.method(Contact, 'find', () => chain([{ _id: bilal, fullName: 'Bilal' }, { _id: sana, fullName: 'Sana D', email: 'office@demo.co' }]));
  t.mock.method(User, 'find', () => chain([{ _id: ali, name: 'Ali', email: 'ali@demo.co' }, { _id: sanaLogin, name: 'Sana Demo', email: 'sana@demo.co', alertEmail: 'office@demo.co' }]));
  const find = t.mock.method(Task, 'find', () => chain(tasks.filter(({ project }) => project === shop)));
  const params = { id: String(saved._id) };
  const { body } = await call(dashboardController.getData, { params });
  assert.deepEqual(find.mock.calls[0].arguments[0], { isArchived: false, parentTask: null, project: { $in: [shop] } });
  assert.equal(body.data.results.n.value, 3);
  assert.deepEqual(body.data.people.map(({ label }) => label), ['Ali', 'Bilal', 'Sana D']);
  assert.deepEqual(body.data.boards.map(({ name }) => name), ['Shop']);

  const onePerson = await call(dashboardController.getData, { params, query: { person: `contact:${sana}` } });
  assert.equal(onePerson.body.data.results.n.value, 1);
  assert.equal(onePerson.body.data.people.length, 3);
  // A board outside the dashboard gives nothing
  await call(dashboardController.getData, { params, query: { board: String(rent) } });
  assert.deepEqual(find.mock.calls.at(-1).arguments[0].project, { $in: [] });
  await assert.rejects(call(dashboardController.getItems, { params, query: { by: 'status', key: { $ne: 1 } } }), /Invalid part/);
  // Every board also means items without a board
  await call(dashboardController.getData, { params: { id: 'main' } });
  assert.deepEqual(find.mock.calls.at(-1).arguments[0].$or[1], { project: null });
});
