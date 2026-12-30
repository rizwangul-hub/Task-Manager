import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { groupByTime, timeGroupOf } from '../../frontend/src/utils/timeGroups.js';
import { taskController } from '../src/controllers/task.controller.js';
import { Task } from '../src/models/task.model.js';
import { TaskEvent } from '../src/models/taskEvent.model.js';
import { socketService } from '../src/services/socket.service.js';

const id = () => new mongoose.Types.ObjectId();
const user = { _id: id(), role: 'Admin' };
const chain = (value) => {
  const query = {};
  for (const name of ['select', 'populate', 'sort', 'skip', 'limit', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const call = (handler, req) => new Promise((resolve, reject) => {
  handler({ params: {}, query: {}, body: {}, user, ...req }, { status() { return this; }, json: resolve }, reject);
});

test('deleting takes the subitems along, and restoring brings back only those', async (t) => {
  const task = { _id: id(), isArchived: false, parentTask: null, save: async () => {} };
  const updates = [];
  let parentDeleted = false;
  t.mock.method(Task, 'findById', () => chain(task));
  t.mock.method(Task, 'exists', async () => (parentDeleted ? { _id: 1 } : null));
  t.mock.method(Task, 'updateMany', async (where, change) => updates.push([where, change.$set]));
  const events = t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(socketService, 'emitTask', async () => {});
  const archive = (isArchived) => call(taskController.archiveTask, { params: { id: String(task._id) }, body: { isArchived } });

  await archive(true);
  const when = task.archivedAt;
  assert.ok(when instanceof Date);
  assert.equal(task.archivedBy, user._id);
  assert.deepEqual(updates[0], [{ parentTask: task._id, isArchived: false }, { isArchived: true, archivedAt: when, archivedBy: user._id }]);

  await archive(true);
  assert.equal(task.archivedAt, when);
  assert.equal(events.mock.callCount(), 1);

  await archive(false);
  assert.deepEqual([task.isArchived, task.archivedAt], [false, null]);
  assert.deepEqual(updates[1][0], { parentTask: task._id, isArchived: true, archivedAt: when });

  Object.assign(task, { isArchived: true, parentTask: id() });
  parentDeleted = true;
  await assert.rejects(archive(false), /Restore that task instead/);
  assert.equal(task.isArchived, true);
});

test('the trash hides subitems of deleted tasks and treats a search as plain text', async (t) => {
  const deleted = [id()];
  let query;
  t.mock.method(Task, 'distinct', async () => deleted);
  t.mock.method(Task, 'find', (where) => { query = where; return chain([{ title: 'A' }]); });
  t.mock.method(Task, 'countDocuments', async () => 51);
  const { data } = await call(taskController.getTrash, { query: { search: ' a.b ', page: '-3' } });
  assert.deepEqual(data.pagination, { page: 1, total: 51, pages: 2 });
  assert.equal(query.isArchived, true);
  assert.deepEqual(query.$or, [{ parentTask: null }, { parentTask: { $nin: deleted } }]);
  assert.equal(query.$and[0].$or[0].title.source, 'a\\.b');
});

test('My Work is split by time, with weeks from Monday to Sunday', () => {
  const wednesday = new Date(2026, 11, 30, 15);
  const of = (day) => timeGroupOf(day && `${day}T00:00:00.000Z`, wednesday);
  assert.deepEqual(
    ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-03', '2027-01-04', '2027-01-10', '2027-01-11', null].map(of),
    ['overdue', 'today', 'week', 'week', 'next', 'next', 'later', 'none']
  );
  assert.equal(timeGroupOf('2027-01-04T00:00:00.000Z', new Date(2027, 0, 3, 23)), 'next');
  const groups = groupByTime([
    { title: 'late done', status: 'Done', dueDate: '2026-01-01' }, { title: 'b', status: 'Stuck', dueDate: '2027-01-02' },
    { title: 'a', status: 'To Do', dueDate: '2026-12-31' }, { title: 'free', status: 'To Do' }
  ], wednesday);
  assert.deepEqual(groups.map(({ key, tasks }) => [key, tasks.map(({ title }) => title).join()]), [['week', 'a,b'], ['none', 'free'], ['done', 'late done']]);
});
