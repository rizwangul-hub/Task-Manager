import { Contact } from '../models/contact.model.js';
import { BOARD_LEVELS, Project } from '../models/project.model.js';
import { Task } from '../models/task.model.js';
import { USER_ROLES } from '../models/user.model.js';
import { loginForContact, loginsAt } from './loginMatch.service.js';

/**
 * The one place that decides what a person may do with a task. Admins and Managers manage
 * everything. A Member gets, from most to least:
 *   board - edits every task of the board (level "edit")
 *   own   - edits this task, because it was given to them
 *   view  - only looks
 *   null  - may not see it
 */
export const ACCESS = { MANAGE: 'manage', BOARD: 'board', OWN: 'own', VIEW: 'view' };
const RANK = [null, ACCESS.VIEW, ACCESS.OWN, ACCESS.BOARD, ACCESS.MANAGE];
const idOf = (value) => (value?._id || value)?.toString() || '';
const best = (a, b) => (RANK.indexOf(a) >= RANK.indexOf(b) ? a : b);

export const isManager = (user) => user.role !== USER_ROLES.MEMBER;
export const canEdit = (access) => [ACCESS.MANAGE, ACCESS.BOARD, ACCESS.OWN].includes(access);

/** Work is given to contacts; these are the contacts that belong to a login. */
export const contactIdsOf = async (user) => {
  if (user.contactIds) return user.contactIds;
  const own = user.email?.trim().toLowerCase();
  const addresses = [own, user.alertEmail].filter(Boolean);
  const contacts = await Contact.find({
    $or: [{ user: user._id }, ...(addresses.length ? [{ user: null, email: { $in: addresses } }] : [])]
  }).select('fullName email user').lean();
  // Others on a shared address keep their own work
  const logins = contacts.some((contact) => !contact.user) ? await loginsAt(...addresses) : [];
  user.contactIds = contacts
    .filter((contact) => contact.user || (logins.length < 2 && contact.email !== (user.alertEmail || '')) || idOf(loginForContact(contact, logins)) === idOf(user))
    .map(idOf);
  return user.contactIds;
};

/** What a board lets a member do, or null when they are not on it. */
export const boardLevel = (user, project) => {
  if (!project) return null;
  const userId = idOf(user);
  if (idOf(project.manager) === userId) return BOARD_LEVELS.EDIT;
  if (!project.members?.some((member) => idOf(member) === userId)) return null;
  return project.access?.find((entry) => idOf(entry.user) === userId)?.level || BOARD_LEVELS.OWN;
};

const accessOf = (user, contactIds, task, level) => {
  if (level === BOARD_LEVELS.EDIT) return ACCESS.BOARD;
  const isMine = task.assignees?.some((assignee) => idOf(assignee) === idOf(user)) ||
    contactIds.includes(idOf(task.assignedContact));
  if (isMine && level !== BOARD_LEVELS.VIEW) return ACCESS.OWN;
  return isMine || level ? ACCESS.VIEW : null;
};

const BOARD_FIELDS = 'name projectKey status manager members access';

export const taskAccess = async (user, task) => {
  if (isManager(user)) return ACCESS.MANAGE;
  const contactIds = await contactIdsOf(user);
  const project = task.project && !task.project.members
    ? await Project.findById(idOf(task.project)).select(BOARD_FIELDS).lean()
    : task.project;
  const access = accessOf(user, contactIds, task, boardLevel(user, project));
  if (!task.parentTask || canEdit(access)) return access;
  // Whoever has a task also has its subitems
  const parent = await Task.findById(idOf(task.parentTask)).select('assignees assignedContact project').lean();
  return parent ? best(access, accessOf(user, contactIds, parent, boardLevel(user, project))) : access;
};

/** A filter for the tasks a person may see, and a function that says what they may do with each. */
export const visibleTasks = async (user) => {
  if (isManager(user)) return { filter: null, accessTo: () => ACCESS.MANAGE };
  const [contactIds, boards] = await Promise.all([
    contactIdsOf(user),
    Project.find({ $or: [{ members: user._id }, { manager: user._id }] }).select(BOARD_FIELDS).lean()
  ]);
  const levels = new Map(boards.map((board) => [idOf(board), boardLevel(user, board)]));
  return {
    filter: {
      $or: [{ assignees: user._id }, { assignedContact: { $in: contactIds } }, { project: { $in: boards.map(({ _id }) => _id) } }]
    },
    accessTo: (task) => accessOf(user, contactIds, task, levels.get(idOf(task.project)) || null)
  };
};

/** Tasks given to this person. */
export const assignedToMe = async (user) => ({
  $or: [{ assignees: user._id }, { assignedContact: { $in: await contactIdsOf(user) } }]
});

/** Colleagues see names; phone numbers and addresses are for Admins and Managers. */
export const contactFields = (user) => (isManager(user) ? 'fullName whatsappNumber email jobTitle isActive' : 'fullName jobTitle isActive');
export const assigneeFields = (user) => (isManager(user) ? 'name email role phone whatsappNumber' : 'name role');

/** The id of the login of a contact, or null. */
export const loginOfContact = async (contactId) => {
  const contact = contactId && await Contact.findById(idOf(contactId)).select('fullName email user').lean();
  if (!contact) return null;
  if (contact.user) return idOf(contact.user);
  return (contact.email && idOf(loginForContact(contact, await loginsAt(contact.email)))) || null;
};

/** Everyone besides Admins and Managers whose screen shows this task. */
export const taskWatchers = async (task) => {
  const [login, project] = await Promise.all([
    loginOfContact(task.assignedContact),
    task.project ? Project.findById(idOf(task.project)).select('manager members').lean() : null
  ]);
  return [...new Set([
    ...(task.assignees || []).map(idOf), login, idOf(project?.manager), ...(project?.members || []).map(idOf)
  ].filter(Boolean))];
};
