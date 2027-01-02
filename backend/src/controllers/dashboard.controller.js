import mongoose from 'mongoose';
import { Contact } from '../models/contact.model.js';
import { Dashboard } from '../models/dashboard.model.js';
import { Project } from '../models/project.model.js';
import { Task } from '../models/task.model.js';
import { loadTaskStatuses } from '../models/taskStatus.model.js';
import { User, USER_ROLES } from '../models/user.model.js';
import { loginForContact } from '../services/loginMatch.service.js';
import { DEFAULT_WIDGETS, MAX_BOARDS, parseWidgets, taskFigures } from '../services/dashboard.service.js';
import { AppError } from '../middleware/errorHandler.js';

const MAIN = 'main';
const MAX_DASHBOARDS = 30;
const MAX_TASKS = 20000;
const wrap = (handler) => (req, res, next) => handler(req, res).catch(next);
const same = (a, b) => String(a) === String(b);

const mainDashboard = (saved) => ({
  name: 'Main dashboard', boards: [], widgets: DEFAULT_WIDGETS, createdBy: null, ...saved, _id: MAIN, isMain: true, isShared: true
});
/** Everybody who can open the main dashboard may change it; others only by their maker, or an Admin when shared. */
const canChange = (user, dashboard) => dashboard.isMain || same(dashboard.createdBy, user._id) ||
  (dashboard.isShared && user.role === USER_ROLES.ADMIN);
const shown = (user, dashboard) => ({ ...dashboard, canChange: canChange(user, dashboard), isMine: same(dashboard.createdBy, user._id) });

const requireDashboard = async (req) => {
  const { id } = req.params;
  if (id === MAIN) return mainDashboard(await Dashboard.findOne({ isMain: true }).lean());
  if (!mongoose.isValidObjectId(id)) throw new AppError('Invalid dashboard ID.', 400);
  const dashboard = await Dashboard.findById(id).lean();
  if (!dashboard || (!dashboard.isShared && !same(dashboard.createdBy, req.user._id))) {
    throw new AppError('This dashboard does not exist any more.', 404);
  }
  return dashboard;
};
const requireChange = async (req) => {
  const dashboard = await requireDashboard(req);
  if (!canChange(req.user, dashboard)) throw new AppError('Only its maker or an Admin can change this dashboard.', 403);
  return dashboard;
};

const parseName = (value) => {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 40) throw new AppError('Give the dashboard a name of 1 to 40 characters.', 400);
  return name;
};
const parseBoards = (value) => {
  if (!Array.isArray(value) || value.length > MAX_BOARDS || !value.every((id) => typeof id === 'string' && mongoose.isValidObjectId(id))) {
    throw new AppError('Choose valid boards.', 400);
  }
  return [...new Set(value)];
};
const parseChanges = (body = {}) => {
  const changes = {};
  if (body.name !== undefined) changes.name = parseName(body.name);
  if (body.boards !== undefined) changes.boards = parseBoards(body.boards);
  if (body.widgets !== undefined) changes.widgets = parseWidgets(body.widgets);
  if (typeof body.isShared === 'boolean') changes.isShared = body.isShared;
  return changes;
};

/** The tasks of a dashboard, narrowed to one board or person when asked. Subitems are left out. */
const loadFigures = async (dashboard, { board, person }) => {
  if (board && !(typeof board === 'string' && mongoose.isValidObjectId(board))) throw new AppError('Invalid board ID.', 400);
  const [statuses, boards, contacts, users] = await Promise.all([
    loadTaskStatuses(),
    Project.find({ isArchived: { $ne: true } }).select('name').sort({ name: 1 }).lean(),
    Contact.find().select('fullName email user').lean(),
    User.find().select('name email alertEmail').lean()
  ]);
  const chosen = dashboard.boards.map(String);
  const available = boards.filter(({ _id }) => !chosen.length || chosen.includes(String(_id)));
  const wanted = board ? available.filter(({ _id }) => same(_id, board)) : available;
  const inBoards = { $in: wanted.map(({ _id }) => _id) };
  // Items without a board belong to "every board" only
  const scope = board || chosen.length ? { project: inBoards } : { $or: [{ project: inBoards }, { project: null }] };
  const tasks = await Task.find({ isArchived: false, parentTask: null, ...scope })
    .select('importId title status priority dueDate createdAt completedAt project groupTitle assignedContact assignees customFields.key customFields.value')
    .sort({ _id: -1 })
    .limit(MAX_TASKS + 1)
    .lean();
  // The same rule that decides whose alerts go where, so a person is counted once
  const contactOfUser = new Map();
  for (const contact of contacts) {
    const login = loginForContact(contact, users);
    if (login && !contactOfUser.has(String(login._id))) contactOfUser.set(String(login._id), String(contact._id));
  }
  const names = {
    boards: new Map(boards.map(({ _id, name }) => [String(_id), name])),
    contacts: new Map(contacts.map(({ _id, fullName }) => [String(_id), fullName])),
    users: new Map(users.map(({ _id, name }) => [String(_id), name])),
    contactOfUser
  };
  const everyone = taskFigures(tasks.slice(0, MAX_TASKS), { statuses, names });
  return {
    figures: person ? taskFigures(everyone.ofPerson(String(person)), { statuses, names }) : everyone,
    people: everyone.people(),
    boards: available,
    isPartial: tasks.length > MAX_TASKS
  };
};

export const dashboardController = {
  list: wrap(async (req, res) => {
    const saved = await Dashboard.find({ $or: [{ isShared: true }, { isMain: true }, { createdBy: req.user._id }] })
      .sort({ createdAt: 1 }).lean();
    const dashboards = [mainDashboard(saved.find(({ isMain }) => isMain)), ...saved.filter(({ isMain }) => !isMain)];
    res.status(200).json({ status: 'success', data: { dashboards: dashboards.map((entry) => shown(req.user, entry)) } });
  }),

  create: wrap(async (req, res) => {
    if (await Dashboard.countDocuments({ createdBy: req.user._id, isMain: false }) >= MAX_DASHBOARDS) {
      throw new AppError(`You can make up to ${MAX_DASHBOARDS} dashboards.`, 400);
    }
    const dashboard = await Dashboard.create({
      widgets: DEFAULT_WIDGETS,
      ...parseChanges(req.body),
      name: parseName(req.body?.name),
      createdBy: req.user._id
    });
    res.status(201).json({ status: 'success', data: { dashboard: shown(req.user, dashboard.toObject()) } });
  }),

  update: wrap(async (req, res) => {
    const dashboard = await requireChange(req);
    const changes = parseChanges(req.body);
    if (!dashboard.isMain) {
      const updated = await Dashboard.findByIdAndUpdate(dashboard._id, { $set: changes }, { new: true }).lean();
      if (!updated) throw new AppError('This dashboard does not exist any more.', 404);
      return res.status(200).json({ status: 'success', data: { dashboard: shown(req.user, updated) } });
    }
    const { name, boards, widgets } = { ...dashboard, ...changes };
    const updated = await Dashboard.findOneAndUpdate(
      { isMain: true },
      { $set: { name, boards, widgets, isShared: true } },
      { new: true, upsert: true }
    ).lean();
    return res.status(200).json({ status: 'success', data: { dashboard: shown(req.user, mainDashboard(updated)) } });
  }),

  remove: wrap(async (req, res) => {
    const dashboard = await requireChange(req);
    if (dashboard.isMain) throw new AppError('The main dashboard cannot be deleted.', 400);
    await Dashboard.deleteOne({ _id: dashboard._id });
    res.status(200).json({ status: 'success', message: 'Dashboard deleted.' });
  }),

  getData: wrap(async (req, res) => {
    const dashboard = await requireDashboard(req);
    const { figures, people, boards, isPartial } = await loadFigures(dashboard, req.query);
    const results = Object.fromEntries(dashboard.widgets.map((widget) => [widget.id, figures.answer(widget)]));
    res.status(200).json({ status: 'success', data: { results, people, boards, isPartial } });
  }),

  /** The items behind a number or a part of a chart. */
  getItems: wrap(async (req, res) => {
    const dashboard = await requireDashboard(req);
    const { figures } = await loadFigures(dashboard, req.query);
    const where = [[req.query.by, req.query.key], [req.query.by2, req.query.key2]].filter(([by]) => by);
    if (where.flat().some((part) => typeof part !== 'string')) throw new AppError('Invalid part of the chart.', 400);
    res.status(200).json({ status: 'success', data: figures.behind(req.query.show, where) });
  })
};

export default dashboardController;
