import { TASK_PRIORITIES, TASK_STATUSES } from '../models/task.model.js';
import { AppError } from '../middleware/errorHandler.js';
import { startOfDay } from '../utils/day.js';

export const WIDGET_TYPES = ['number', 'battery', 'chart', 'workload', 'trend', 'items'];
export const WIDGET_SIZES = ['small', 'half', 'full'];
export const TASK_SETS = ['all', 'open', 'done', 'overdue', 'soon', 'stuck', 'undated'];
export const GROUPINGS = ['status', 'priority', 'person', 'board', 'group', 'dueMonth'];
export const TREND_WEEKS = [8, 12, 26];
export const MAX_WIDGETS = 30;
export const MAX_BOARDS = 100;

const DAY_MS = 24 * 60 * 60 * 1000;
const IMPORT_MS = 5 * 60 * 1000;
const SOON_DAYS = 7;
const MAX_ROWS = 12;
const LISTED_ITEMS = 6;
const NO_GROUP = 'General Tasks';
const OTHER = 'other';

export const DEFAULT_WIDGETS = [
  { id: 'open', type: 'number', size: 'small', title: 'Open items', show: 'open' },
  { id: 'overdue', type: 'number', size: 'small', title: 'Overdue', show: 'overdue' },
  { id: 'soon', type: 'number', size: 'small', title: 'Due in the next 7 days', show: 'soon' },
  { id: 'stuck', type: 'number', size: 'small', title: 'Stuck', show: 'stuck' },
  { id: 'battery', type: 'battery', size: 'full', title: 'Status of all work' },
  { id: 'workload', type: 'workload', size: 'half', title: 'Open items per person' },
  { id: 'boards', type: 'chart', size: 'half', title: 'Open items per board', show: 'open', by: 'board' },
  { id: 'trend', type: 'trend', size: 'half', title: 'Added and finished per week', weeks: 12 },
  { id: 'late', type: 'items', size: 'half', title: 'Overdue items', show: 'overdue' }
];

const text = (value, length) => (typeof value === 'string' ? value.trim().slice(0, length) : '');
const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

/** Keeps only known settings, so nothing else ends up in the database. */
export const parseWidgets = (widgets) => {
  if (!Array.isArray(widgets)) throw new AppError('The widgets are missing.', 400);
  if (widgets.length > MAX_WIDGETS) throw new AppError(`A dashboard can have up to ${MAX_WIDGETS} widgets.`, 400);
  const ids = new Set();
  return widgets.map((widget) => {
    const id = text(widget?.id, 40);
    if (!id || ids.has(id)) throw new AppError('Every widget needs its own ID.', 400);
    ids.add(id);
    if (!WIDGET_TYPES.includes(widget.type)) throw new AppError('Choose a valid kind of widget.', 400);
    const title = text(widget.title, 60);
    if (!title) throw new AppError('Give every widget a name.', 400);
    const parsed = { id, type: widget.type, title, size: oneOf(widget.size, WIDGET_SIZES, 'half') };
    if (['number', 'chart', 'items'].includes(widget.type)) parsed.show = oneOf(widget.show, TASK_SETS, 'all');
    if (widget.type === 'chart') parsed.by = oneOf(widget.by, GROUPINGS, 'status');
    if (widget.type === 'trend') parsed.weeks = oneOf(Number(widget.weeks), TREND_WEEKS, 12);
    // A Number column to add up instead of counting items
    const column = text(widget.column, 80);
    if (['number', 'chart'].includes(widget.type) && column) parsed.column = column;
    return parsed;
  });
};

const isDone = (task) => task.status === TASK_STATUSES.DONE;
const dayOf = (date) => startOfDay(new Date(date)).getTime();
const weekOf = (date) => {
  const day = dayOf(date);
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
};
/**
 * An imported item without a date of its own got the moment of the import instead. That is not
 * when it was added or finished, so the trend leaves it out.
 */
const isImportMoment = (task, date) => Boolean(task.importId) &&
  Math.abs(new Date(date) - task._id.getTimestamp()) < IMPORT_MS;
const weekKey = (time) => new Date(time).toISOString().slice(0, 10);

/**
 * Answers questions about a list of tasks. `names` turns ids into names:
 * { boards: Map, contacts: Map, users: Map, contactOfUser: Map }.
 */
export const taskFigures = (tasks, { statuses, names, now = new Date() }) => {
  const today = startOfDay(now).getTime();
  const status = new Map(statuses.map((entry, order) => [entry.key, { ...entry, order }]));
  const categoryOf = (task) => (isDone(task) ? 'done' : status.get(task.status)?.category || 'active');

  const sets = {
    all: () => true,
    open: (task) => !isDone(task),
    done: isDone,
    overdue: (task) => !isDone(task) && Boolean(task.dueDate) && dayOf(task.dueDate) < today,
    soon: (task) => !isDone(task) && Boolean(task.dueDate) && dayOf(task.dueDate) >= today && dayOf(task.dueDate) < today + SOON_DAYS * DAY_MS,
    stuck: (task) => categoryOf(task) === 'stuck',
    undated: (task) => !isDone(task) && !task.dueDate
  };

  /** Everyone a task is given to; the login of a contact is the same person as the contact. */
  const peopleOf = (task) => {
    const people = new Map();
    const addContact = (id) => people.set(`contact:${id}`, names.contacts.get(id) || 'Unknown person');
    if (task.assignedContact) addContact(String(task.assignedContact));
    for (const user of task.assignees || []) {
      const contact = names.contactOfUser.get(String(user));
      if (contact) addContact(contact);
      else people.set(`user:${user}`, names.users.get(String(user)) || 'Unknown person');
    }
    return people.size ? [...people] : [['nobody', 'Nobody assigned']];
  };

  const groupings = {
    status: (task) => [[task.status, status.get(task.status)?.label || task.status]],
    priority: (task) => [[task.priority, task.priority]],
    person: peopleOf,
    board: (task) => [[String(task.project || 'none'), names.boards.get(String(task.project)) || 'No board']],
    group: (task) => { const name = task.groupTitle || NO_GROUP; return [[name, name]]; },
    dueMonth: (task) => {
      const month = task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 7) : 'none';
      return [[month, month === 'none' ? 'No date' : month]];
    },
    category: (task) => [[categoryOf(task), categoryOf(task)]],
    added: (task) => (isImportMoment(task, task.createdAt) ? [] : [[weekKey(weekOf(task.createdAt)), '']]),
    finished: (task) => (isDone(task) && task.completedAt && !isImportMoment(task, task.completedAt) ? [[weekKey(weekOf(task.completedAt)), '']] : [])
  };

  const valueOf = (task, column) => {
    if (!column) return 1;
    const value = task.customFields?.find((field) => field.key === column)?.value;
    return value === null || value === undefined || value === '' ? 0 : Number(value) || 0;
  };
  const round = (value) => Math.round(value * 100) / 100;
  const total = (list, column) => round(list.reduce((sum, task) => sum + valueOf(task, column), 0));

  const chartRows = ({ show, by, column }) => {
    const rows = new Map();
    for (const task of tasks.filter(sets[show])) {
      for (const [key, label] of groupings[by](task)) {
        if (!rows.has(key)) rows.set(key, { key, label, value: 0 });
        rows.get(key).value += valueOf(task, column);
      }
    }
    let list = [...rows.values()].map((row) => ({ ...row, value: round(row.value) })).filter((row) => row.value);
    if (by === 'status') return list.sort((a, b) => (status.get(a.key)?.order ?? 99) - (status.get(b.key)?.order ?? 99));
    if (by === 'priority') {
      const order = Object.values(TASK_PRIORITIES);
      return list.sort((a, b) => order.indexOf(b.key) - order.indexOf(a.key));
    }
    // Months in order, the latest ones when there are too many; "none" comes last
    if (by === 'dueMonth') return list.sort((a, b) => a.key.localeCompare(b.key)).slice(-MAX_ROWS);
    list = list.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
    if (list.length <= MAX_ROWS) return list;
    const rest = list.slice(MAX_ROWS - 1);
    return [...list.slice(0, MAX_ROWS - 1), { key: OTHER, label: `${rest.length} others`, value: round(rest.reduce((sum, row) => sum + row.value, 0)) }];
  };

  const byDueDate = (a, b) => (a.dueDate ? dayOf(a.dueDate) : Infinity) - (b.dueDate ? dayOf(b.dueDate) : Infinity) || a.title.localeCompare(b.title);
  const listed = (task) => ({
    _id: task._id,
    title: task.title,
    status: task.status,
    dueDate: task.dueDate,
    board: names.boards.get(String(task.project)) || '',
    people: peopleOf(task).filter(([key]) => key !== 'nobody').map(([, name]) => name)
  });

  const answers = {
    number: ({ show, column }) => ({ value: total(tasks.filter(sets[show]), column) }),
    battery: () => ({ rows: chartRows({ show: 'all', by: 'status' }), done: tasks.filter(isDone).length, total: tasks.length }),
    chart: (widget) => ({ rows: chartRows(widget) }),
    workload: () => {
      const people = new Map();
      for (const task of tasks.filter(sets.open)) {
        for (const [key, label] of peopleOf(task)) {
          if (!people.has(key)) people.set(key, { key, label, stuck: 0, active: 0, todo: 0, total: 0 });
          people.get(key)[categoryOf(task)] += 1;
          people.get(key).total += 1;
        }
      }
      const rows = [...people.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
      return { rows: rows.slice(0, MAX_ROWS), hidden: Math.max(0, rows.length - MAX_ROWS) };
    },
    trend: ({ weeks }) => {
      const last = weekOf(now);
      const rows = Array.from({ length: weeks }, (_, index) => ({ key: weekKey(last - (weeks - 1 - index) * 7 * DAY_MS), added: 0, finished: 0 }));
      const byWeek = new Map(rows.map((row) => [row.key, row]));
      for (const task of tasks) {
        for (const line of ['added', 'finished']) {
          for (const [key] of groupings[line](task)) if (byWeek.has(key)) byWeek.get(key)[line] += 1;
        }
      }
      return { rows };
    },
    items: ({ show }) => {
      const list = tasks.filter(sets[show]).sort(byDueDate);
      return { items: list.slice(0, LISTED_ITEMS).map(listed), total: list.length };
    }
  };

  return {
    answer: (widget) => answers[widget.type](widget),
    people: () => [...new Map(tasks.flatMap(peopleOf))]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => (a.key === 'nobody') - (b.key === 'nobody') || a.label.localeCompare(b.label)),
    ofPerson: (person) => tasks.filter((task) => peopleOf(task).some(([key]) => key === person)),
    /** The tasks behind a number or a part of a chart. `where` is [[grouping, key], ...]. */
    behind: (show, where = [], limit = 200) => {
      const list = tasks
        .filter(sets[oneOf(show, TASK_SETS, 'all')])
        .filter((task) => where.every(([by, key]) => Object.hasOwn(groupings, by) && groupings[by](task).some(([own]) => own === key)))
        .sort(byDueDate);
      return { items: list.slice(0, limit).map(listed), total: list.length };
    }
  };
};
