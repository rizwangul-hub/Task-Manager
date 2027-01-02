import { Project } from '../models/project.model.js';
import { Task } from '../models/task.model.js';
import { Comment } from '../models/comment.model.js';
import { User } from '../models/user.model.js';
import { BoardColumn, LABEL_COLORS } from '../models/boardColumn.model.js';
import { BoardGroups } from '../models/boardGroup.model.js';
import { TaskStatus, getTaskStatuses, isTaskStatus, loadTaskStatuses } from '../models/taskStatus.model.js';
import { unusablePassword } from './account.service.js';
import { startOfDay } from '../utils/day.js';
import { AppError } from '../middleware/errorHandler.js';

/**
 * Brings boards over from monday.com. Everything keeps the id it had there in `importId`, so
 * running an import again only adds what is missing. Records are written directly: an import
 * sends no email, WhatsApp message or alert.
 */
export const importId = (id) => `monday:${id}`;
const byImportId = (rows) => new Map(rows.map((row) => [row.importId, row]));
const date = (value) => (value ? new Date(value) : null);

/** Logins by the name used in the import. Someone unknown gets a login that is switched off. */
export const resolvePeople = async (people, admin) => {
  const users = new Map();
  for (const { name, email, isMe } of people) {
    if (isMe) {
      users.set(name, admin._id);
      continue;
    }
    const address = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: address }).select('_id').lean() || await User.create({
      name, email: address, passwordHash: await unusablePassword(), isActive: false, isImported: true
    });
    users.set(name, user._id);
  }
  return users;
};

const freeProjectKey = async (name) => {
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(2, 'X');
  for (let number = 1; ; number += 1) {
    const projectKey = `${letters}${number === 1 ? '' : number}`;
    if (!await Project.exists({ projectKey })) return projectKey;
  }
};

export const importBoard = async ({ board, people }, admin) => {
  await resolvePeople(people, admin);
  let project = await Project.findOne({ importId: importId(board.id) });
  const isNew = !project;
  project ??= await Project.create({
    importId: importId(board.id),
    importOrderBase: Date.now(),
    name: board.name,
    description: board.description || '',
    projectKey: await freeProjectKey(board.name),
    manager: admin._id,
    members: [admin._id],
    createdBy: admin._id
  });

  await loadTaskStatuses();
  let order = getTaskStatuses().length;
  for (const status of board.statuses.filter(({ key }) => !isTaskStatus(key))) {
    await TaskStatus.updateOne(
      { key: status.key },
      { $setOnInsert: { ...status, label: status.key, order: order++ } },
      { upsert: true, runValidators: true }
    );
  }
  await loadTaskStatuses();

  for (const { key, label, type, options = [] } of board.columns) {
    await BoardColumn.updateOne(
      { key },
      { $setOnInsert: { key, label, type, options, project: project._id, createdBy: admin._id } },
      { upsert: true, runValidators: true }
    );
  }
  await BoardGroups.updateOne(
    { project: project._id },
    { $setOnInsert: { groups: board.groups.map((title, index) => ({ title, color: LABEL_COLORS[(index + 3) % LABEL_COLORS.length] })) } },
    { upsert: true, runValidators: true }
  );
  return { project, isNew };
};

const importedProject = async (boardId) => {
  const project = await Project.findOne({ importId: importId(boardId) }).lean();
  if (!project) throw new AppError('Import the board before its tasks.', 409);
  return project;
};

export const importTasks = async ({ boardId, items, people }, admin, now = new Date()) => {
  const project = await importedProject(boardId);
  await loadTaskStatuses();
  const [users, columns, known] = await Promise.all([
    resolvePeople(people, admin),
    BoardColumn.find({ project: project._id }).lean(),
    Task.find({ importId: { $in: items.flatMap(({ id, parent }) => [id, parent]).filter(Boolean).map(importId) } }).select('importId').lean()
  ]);
  const existing = byImportId(known);
  const docs = [];
  for (const item of items) {
    if (existing.has(importId(item.id))) continue;
    const parent = item.parent ? existing.get(importId(item.parent)) : null;
    if (item.parent && !parent) throw new AppError(`The main task of "${item.title}" is missing.`, 409);
    const dueDate = date(item.due);
    const isLate = Boolean(dueDate) && dueDate < startOfDay(now);
    const createdAt = date(item.created) || now;
    const task = new Task({
      importId: importId(item.id),
      title: item.title,
      project: project._id,
      taskKey: `${project.projectKey}-${item.number}`,
      creator: admin._id,
      assignees: item.people.map((name) => users.get(name)).filter(Boolean),
      status: item.status,
      priority: item.priority,
      groupTitle: item.group,
      customFields: columns
        .filter(({ key }) => item.fields[key] !== undefined)
        .map(({ key, label, type }) => ({ key, label, type, value: item.fields[key] })),
      position: item.number - (project.importOrderBase ?? now.getTime()),
      startDate: date(item.start),
      dueDate,
      completedAt: item.status === 'Done' ? date(item.updated) || createdAt : null,
      parentTask: parent?._id || null,
      // Dates that were already past stay quiet; see quietOverdue in the task model
      quietOverdue: isLate,
      overdueAlertSent: isLate,
      createdAt,
      updatedAt: date(item.updated) || createdAt
    });
    existing.set(task.importId, task);
    docs.push(task);
  }
  if (docs.length) await Task.insertMany(docs);
  return { added: docs.length, skipped: items.length - docs.length };
};

export const importUpdates = async ({ boardId, updates, people }, admin) => {
  const project = await importedProject(boardId);
  const [users, tasks, known] = await Promise.all([
    resolvePeople(people, admin),
    Task.find({ project: project._id, importId: { $in: updates.map(({ item }) => importId(item)) } }).select('importId').lean(),
    Comment.find({ importId: { $in: updates.flatMap(({ id, parent }) => [id, parent]).filter(Boolean).map(importId) } }).select('importId').lean()
  ]);
  const taskOf = byImportId(tasks);
  const existing = byImportId(known);
  const docs = [];
  for (const update of updates) {
    if (existing.has(importId(update.id))) continue;
    const task = taskOf.get(importId(update.item));
    if (!task) throw new AppError('Import the tasks of this board before its updates.', 409);
    const at = date(update.at);
    const comment = new Comment({
      importId: importId(update.id),
      task: task._id,
      author: users.get(update.user) || admin._id,
      content: update.text,
      parentComment: update.parent ? existing.get(importId(update.parent))?._id || null : null,
      importFiles: update.files,
      createdAt: at,
      updatedAt: at
    });
    existing.set(comment.importId, comment);
    docs.push(comment);
  }
  if (docs.length) await Comment.insertMany(docs);
  return { added: docs.length, skipped: updates.length - docs.length };
};
