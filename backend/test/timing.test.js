import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { timeEntryController } from '../src/controllers/timeEntry.controller.js';
import { timerController } from '../src/controllers/timer.controller.js';
import { RunningTimer } from '../src/models/runningTimer.model.js';
import { Contact } from '../src/models/contact.model.js';
import { Task } from '../src/models/task.model.js';
import { TaskEvent } from '../src/models/taskEvent.model.js';
import { TimeEntry } from '../src/models/timeEntry.model.js';
import { checkDeadlinesAndOverdue } from '../src/services/scheduler.service.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => {
  const query = {};
  for (const name of ['sort', 'select', 'populate', 'limit', 'skip', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};
const user = { _id: id(), role: 'Admin' };
const call = (handler, req) => new Promise((resolve, reject) => {
  const res = { status(code) { this.code = code; return this; }, json(body) { resolve({ code: this.code, body }); return this; } };
  Promise.resolve(handler({ params: {}, query: {}, body: {}, user, ...req }, res, reject)).catch(reject);
});

/** A tiny store with one timer per user. */
const setup = (t, tasks, running = null) => {
  const state = { timer: running, entries: [] };
  t.mock.method(RunningTimer, 'findOne', () => chain(state.timer));
  t.mock.method(RunningTimer, 'findOneAndDelete', async () => { const { timer } = state; state.timer = null; return timer; });
  t.mock.method(RunningTimer, 'create', async (value) => { state.timer = value; return value; });
  t.mock.method(Task, 'findById', (value) => chain(tasks.find((task) => String(task._id) === String(value)) || null));
  t.mock.method(Task, 'updateOne', async () => {});
  t.mock.method(TimeEntry, 'create', async (value) => { state.entries.push(value); return { _id: id(), ...value }; });
  t.mock.method(TimeEntry, 'findById', () => chain({ toJSON: () => ({}) }));
  t.mock.method(TimeEntry, 'aggregate', async () => [{ minutes: state.entries.reduce((sum, entry) => sum + entry.durationMinutes, 0) }]);
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  return state;
};
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000);

test('starting a second timer saves the time of the first', async (t) => {
  const [first, second] = [{ _id: id(), title: 'First', project: null }, { _id: id(), title: 'Second', project: null }];
  const state = setup(t, [first, second], { user: user._id, task: first._id, startedAt: minutesAgo(12) });
  const { code, body } = await call(timerController.startTimer, { params: { id: String(second._id) } });
  assert.equal(code, 201);
  assert.equal(body.data.timer.task.title, 'Second');
  assert.equal(body.data.stopped.minutes, 12);
  assert.equal(state.entries[0].task, first._id);
  // Pressing start again on the same task keeps the running timer
  assert.equal((await call(timerController.startTimer, { params: { id: String(second._id) } })).code, 200);
  assert.equal(state.entries.length, 1);
});

test('stopping saves once, ignores a mistaken click and limits a forgotten timer', async (t) => {
  const task = { _id: id(), title: 'Job', project: null };
  const state = setup(t, [task], { task: task._id, startedAt: minutesAgo(0.2) });
  assert.equal((await call(timerController.stopTimer, {})).body.data.stopped.minutes, 0);
  assert.equal((await call(timerController.stopTimer, {})).body.data.stopped, null);
  assert.equal(state.entries.length, 0);
  state.timer = { task: task._id, startedAt: minutesAgo(3000) };
  const { stopped } = (await call(timerController.stopTimer, {})).body.data;
  assert.equal(stopped.minutes, 1440);
  assert.equal(stopped.isCapped, true);
});

test('a timer is kept when its time cannot be saved', async (t) => {
  const task = { _id: id(), title: 'Job', project: null };
  const state = setup(t, [task], { task: task._id, startedAt: minutesAgo(5) });
  t.mock.method(TimeEntry, 'create', async () => { throw new Error('database is busy'); });
  await assert.rejects(call(timerController.stopTimer, {}), /busy/);
  assert.equal(state.timer.task, task._id);
});

test('members can only time their own tasks', async (t) => {
  const task = { _id: id(), title: 'Job', assignees: [id()] };
  setup(t, [task]);
  t.mock.method(Contact, 'find', () => chain([]));
  await assert.rejects(call(timerController.startTimer, { params: { id: String(task._id) }, user: { _id: id(), role: 'Member' } }), /assigned to you/);
});

test('time can be logged on a task without a board', async (t) => {
  const task = { _id: id(), title: 'Job', project: null };
  const state = setup(t, [task]);
  const { code, body } = await call(timeEntryController.createTimeEntry, { params: { id: task._id }, body: { durationMinutes: 30 } });
  assert.equal(code, 201);
  assert.equal(body.data.totalTimeSpentMinutes, 30);
  assert.equal(state.entries[0].project, null);
});

test('each task is looked up by its own reminder day', async (t) => {
  const queries = [];
  t.mock.method(Task, 'find', (query) => { queries.push(query); return chain([]); });
  await checkDeadlinesAndOverdue();
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const days = Object.fromEntries(queries[0].$or.map((rule) => [
    typeof rule.reminderDays === 'object' ? '1 or none' : rule.reminderDays, (rule.dueDate.$lt.getTime() - today) / 86_400_000
  ]));
  assert.deepEqual(days, { 0: 1, '1 or none': 2, 2: 3, 3: 4, 7: 8, 14: 15 });
});

test('a later reminder is sent again, one already due is not', async () => {
  const save = async (reminderDays) => {
    const task = Task.hydrate({ _id: id(), title: 'A', taskKey: 'T-1', creator: id(), dueDate: new Date(Date.now() + 5 * 86_400_000), reminderDays: 14, deadlineAlertSent: true, reminderSent: true });
    task.reminderDays = reminderDays;
    await new Promise((resolve, reject) => Task.schema.s.hooks.execPre('save', task, [], (error) => (error ? reject(error) : resolve())));
    return [task.deadlineAlertSent, task.reminderSent];
  };
  assert.deepEqual(await save(1), [false, false]);
  assert.deepEqual(await save(7), [true, true]);
});
