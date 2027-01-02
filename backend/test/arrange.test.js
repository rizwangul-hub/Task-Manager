import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { calculate, formulaProblem, formulaValue } from '../../frontend/src/utils/formula.js';
import { boardController, parseFieldValue, parseLayout, parseViewSettings } from '../src/controllers/board.controller.js';
import { taskController } from '../src/controllers/task.controller.js';
import { BoardColumn } from '../src/models/boardColumn.model.js';
import { BoardView } from '../src/models/boardView.model.js';
import { Contact } from '../src/models/contact.model.js';
import { Project } from '../src/models/project.model.js';
import { Task } from '../src/models/task.model.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), role: 'Admin' };
const member = { _id: id(), role: 'Member' };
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

/** Just enough of a database to order tasks by position. */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const plain = (value) => (value instanceof mongoose.Types.ObjectId ? String(value) : value);
const matches = (task, filter) => Object.entries(filter).every(([key, rule]) => {
  if (key === '$or') return rule.some((part) => matches(task, part));
  if (key === '$and') return rule.every((part) => matches(task, part));
  const value = plain(task[key]);
  if (rule === null || typeof rule !== 'object' || rule instanceof mongoose.Types.ObjectId) return value === plain(rule);
  return Object.entries(rule).every(([sign, other]) => {
    const order = compare(value, plain(other));
    return { $gt: order > 0, $lt: order < 0, $ne: order !== 0 }[sign];
  });
});
const orderBy = (sort) => (a, b) => {
  for (const [key, direction] of Object.entries(sort)) {
    const order = compare(plain(a[key]), plain(b[key])) * direction;
    if (order) return order;
  }
  return 0;
};
const useBoard = (t, positions) => {
  const tasks = positions.map((position, index) => ({ _id: id(), name: 'abcdefgh'[index], position }));
  t.mock.method(Task, 'findById', (value) => chain(tasks.find((task) => String(task._id) === String(value)) || null));
  t.mock.method(Task, 'findOne', (filter) => {
    let found = tasks.filter((task) => matches(task, filter));
    const query = { sort: (sort) => { found = found.sort(orderBy(sort)); return query; }, select: () => query, lean: async () => (found[0] ? { ...found[0] } : null) };
    return query;
  });
  t.mock.method(Project, 'find', () => chain([]));
  t.mock.method(Task, 'updateMany', async (filter, update) => {
    if (update.$inc) tasks.filter((task) => matches(task, filter)).forEach((task) => { task.position += update.$inc.position; });
  });
  t.mock.method(Task, 'updateOne', async (filter, update) => {
    Object.assign(tasks.find((task) => matches(task, filter)), update.$set);
  });
  const find = (name) => tasks.find((task) => task.name === name);
  return {
    find,
    order: () => [...tasks].sort(orderBy({ position: 1, _id: -1 })).map(({ name }) => name).join(''),
    move: (name, side, anchor, changes) => call(boardController.moveTask, {
      params: { id: String(find(name)._id) }, body: { anchorId: String(find(anchor)._id), side, changes }
    })
  };
};

test('a dragged task lands right beside the other one', async (t) => {
  const board = useBoard(t, [10, 20, 30, 40]);
  await board.move('d', 'before', 'a');
  assert.equal(board.order(), 'dabc');
  await board.move('d', 'after', 'b');
  assert.equal(board.order(), 'abdc');
  await board.move('a', 'after', 'c');
  assert.equal(board.order(), 'bdca');
  await board.move('a', 'after', 'c');
  assert.equal(board.order(), 'bdca');
});

test('the order survives equal positions and hundreds of moves into one gap', async (t) => {
  const board = useBoard(t, [-1.8e12, -1.8e12, -1.8e12, -1.8e12]);
  const [first, second, third, fourth] = board.order();
  await board.move(fourth, 'after', first);
  assert.equal(board.order(), first + fourth + second + third);
  for (let round = 0; round < 200; round += 1) {
    await board.move(third, 'after', first);
    await board.move(fourth, 'after', first);
    await board.move(second, 'before', fourth);
    assert.equal(board.order(), first + second + fourth + third);
  }
});

test('moving to another group changes the task through the normal checks', async (t) => {
  const board = useBoard(t, [10, 20]);
  const changed = [];
  t.mock.method(taskController, 'updateTask', async (req, res) => { changed.push(req.body); res.status(200).json({}); });
  await board.move('b', 'before', 'a', { groupTitle: 'Next week', title: 'ignored' });
  assert.deepEqual(changed, [{ groupTitle: 'Next week' }]);
  assert.equal(board.order(), 'ba');
  await assert.rejects(board.move('b', 'before', 'b'), /where to put/);
  await assert.rejects(board.move('b', 'before', 'a', { status: 'Done', priority: 'Low' }), /one change/);
});

test('new tasks are placed first and keep a place they already have', async () => {
  const save = async (task) => {
    await new Promise((resolve, reject) => Task.schema.s.hooks.execPre('save', task, [], (error) => (error ? reject(error) : resolve())));
    return task.position;
  };
  const before = Date.now();
  const position = await save(new Task({ title: 'A', taskKey: 'T-1', creator: id() }));
  assert.ok(position <= -before && position >= -Date.now());
  assert.equal(await save(new Task({ title: 'B', taskKey: 'T-2', creator: id(), position: 5 })), 5);
  assert.equal(await save(Task.hydrate({ _id: id(), title: 'Old', taskKey: 'T-3', creator: id() })), null);
});

test('column layout is cleaned up', () => {
  assert.deepEqual(parseLayout([{ key: 'status', width: 5000 }, { key: 'custom_a1' }]), [{ key: 'status', width: 600 }, { key: 'custom_a1', width: null }]);
  assert.throws(() => parseLayout([{ key: 'status' }, { key: 'status' }]), /Invalid/);
  assert.throws(() => parseLayout([{ key: 'a.$b' }]), /Invalid/);
});

test('views keep only known settings', () => {
  const settings = parseViewSettings({ viewMode: 'kanban', sortBy: 'password', due: 'week', status: { $ne: 1 }, extra: 1, columns: { status: false, 'a.b': true, key: 'yes' } });
  assert.deepEqual(settings, {
    viewMode: 'kanban', groupBy: 'none', sortBy: 'position', sortOrder: 'asc', due: 'week',
    search: '', status: '', priority: '', contact: '', columns: { status: false }
  });
});

test('people only change their own views, managers also the shared ones', async (t) => {
  const view = { _id: id(), createdBy: admin._id, isShared: true, save: async () => {} };
  t.mock.method(BoardView, 'findById', async () => view);
  t.mock.method(BoardView, 'countDocuments', async () => 0);
  t.mock.method(BoardView, 'create', async (value) => value);
  const params = { id: String(view._id) };
  await assert.rejects(call(boardController.updateView, { params, body: { name: 'Mine' }, user: member }), /Only managers/);
  assert.equal((await call(boardController.updateView, { params, body: { name: 'Team' } })).body.data.view.name, 'Team');
  view.isShared = false;
  await assert.rejects(call(boardController.deleteView, { params, user: { _id: id(), role: 'Manager' } }), /not found/);
  const { body } = await call(boardController.createView, { body: { name: 'Late', settings: {}, isShared: true }, user: member });
  assert.equal(body.data.view.isShared, false);
});

test('values of people, link, rating and formula columns', async (t) => {
  const [first, second] = [String(id()), String(id())];
  assert.deepEqual(parseFieldValue({ type: 'People' }, [first, second, first]), [first, second]);
  assert.equal(parseFieldValue({ type: 'People' }, []), null);
  assert.equal(parseFieldValue({ type: 'People' }, [{ $gt: '' }]), undefined);
  assert.equal(parseFieldValue({ type: 'Link' }, 'javascript:alert(1)'), undefined);
  assert.equal(parseFieldValue({ type: 'Link' }, 'https://example.com/a'), 'https://example.com/a');
  assert.equal(parseFieldValue({ type: 'Rating' }, 6), undefined);
  assert.equal(parseFieldValue({ type: 'Formula' }, 5), undefined);

  t.mock.method(Task, 'findById', () => chain({ assignees: [], project: null }));
  t.mock.method(BoardColumn, 'findOne', async () => ({ key: 'custom_team', label: 'Team', type: 'People' }));
  t.mock.method(Contact, 'countDocuments', async () => 1);
  await assert.rejects(call(boardController.setTaskField, { params: { id: String(id()) }, body: { key: 'custom_team', value: [first, second] } }), /no longer exists/);
});

test('quick date filters', async (t) => {
  let query;
  t.mock.method(Task, 'find', (value) => { query = value; return chain([]); });
  t.mock.method(Task, 'countDocuments', async () => 0);
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime();
  await call(taskController.getTasks, { query: { dueFilter: 'week' } });
  assert.deepEqual([query.dueDate.$gte.getTime() - today, query.dueDate.$lt.getTime() - today], [0, 7 * 86_400_000]);
  await call(taskController.getTasks, { query: { dueFilter: 'none' } });
  assert.equal(query.dueDate, null);
});

test('formulas follow the usual rules and explain mistakes', () => {
  const valueOf = (name) => ({ a: 4, b: 2 })[name];
  assert.equal(calculate('2 + 3 * 4 - {a} / {b}', valueOf), 12);
  assert.equal(calculate('-(1 + {b}) * .5', valueOf), -1.5);
  assert.equal(calculate('10 - 3 - 2', valueOf), 5);
  const columns = [{ key: 'p', label: 'Price', type: 'Number' }, { key: 'q', label: 'Quantity', type: 'Number' }, { key: 'n', label: 'Note', type: 'Text' }];
  assert.equal(formulaProblem('{price} * {Quantity} + {Hours}', columns), null);
  assert.match(formulaProblem('{Note} * 2', columns), /no number column/);
  assert.match(formulaProblem('(1 + 2', columns), /not closed/);
  assert.match(formulaProblem('2 {Price}', columns), /missing/);
  assert.match(formulaProblem('alert(1)', columns), /Cannot read/);
  assert.match(formulaProblem('', columns), /not finished/);
  const task = { totalTimeSpentMinutes: 90, customFields: [{ key: 'p', value: 10 }] };
  assert.equal(formulaValue({ formula: '{Price} * {Hours}' }, task, columns), 15);
  assert.equal(formulaValue({ formula: '{Price} / {Quantity}' }, task, columns), null);
});
