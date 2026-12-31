import { BoardColumn } from '../models/boardColumn.model.js';
import { DateAlert } from '../models/dateAlert.model.js';
import { NOTIFICATION_TYPES } from '../models/notification.model.js';
import { Task } from '../models/task.model.js';
import { User, USER_ROLES } from '../models/user.model.js';
import { isAlertAllowed } from './alertPreferences.js';
import { alertAddress, loginForContact } from './loginMatch.service.js';
import { emailService } from './email.service.js';
import { notificationService, taskUrl } from './notification.service.js';
import { whatsappReminderService } from './whatsappReminder.service.js';
import { formatDay, startOfDay } from '../utils/day.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const DAY = 24 * 60 * 60 * 1000;
const RETRY_AFTER = 30 * 60 * 1000;
const lower = (email) => email?.trim().toLowerCase() || '';
const dayText = (date) => date.toISOString().slice(0, 10);

/** The alert that applies with this many days left: the closest one already reached, or null. */
export const alertStage = (alertDays, daysLeft) => {
  const reached = daysLeft < 0 ? [] : alertDays.filter((days) => days >= daysLeft);
  return reached.length ? Math.min(...reached) : null;
};

export const daysLeftText = (days) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

/** True for the one run that may send this alert. A run that was cut off can be repeated later. */
const claim = async (key, now) => {
  try {
    await DateAlert.updateOne(
      { key, sentAt: null, claimedAt: { $lt: new Date(now.getTime() - RETRY_AFTER) } },
      { $set: { claimedAt: now } },
      { upsert: true }
    );
    return true;
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
};

/** Everyone on the task and whoever created it, by address; the Admins when none of them can be told. */
const peopleOf = (task, users, admins) => {
  const people = new Map();
  const addUser = (user) => {
    if (!user) return;
    const email = alertAddress(user);
    // People who share an address get one email, and each their own bell
    const known = people.get(email)?.users || [];
    if (!known.includes(user)) people.set(email, { users: [...known, user], email });
  };
  for (const id of [...(task.assignees || []), task.creator]) addUser(users.find((user) => String(user._id) === String(id)));
  const contact = task.assignedContact;
  if (contact?.isActive && contact.email) {
    const login = loginForContact(contact, users);
    if (login) addUser(login);
    else if (!people.has(lower(contact.email))) people.set(lower(contact.email), { users: [], email: lower(contact.email), name: contact.fullName });
  }
  if (!people.size) admins.forEach(addUser);
  return [...people.values()];
};

/** Alerts for dates in board columns, such as an MOT. Each person gets one email with all new dates. */
export const runDateAlerts = async (now = new Date()) => {
  const columns = await BoardColumn.find({ type: 'Date', 'alertDays.0': { $exists: true } }).lean();
  if (!columns.length) return { alerts: 0, emails: 0 };

  const today = startOfDay(now);
  const users = await User.find({ isActive: true }).select('name email alertEmail role whatsappNumber notificationPreferences').lean();
  const admins = users.filter(({ role }) => role === USER_ROLES.ADMIN);
  const wantsEmail = (user) => isAlertAllowed(user, NOTIFICATION_TYPES.DEADLINE_NEAR, 'email');
  const inbox = new Map();
  const reminders = [];
  let alerts = 0;

  for (const column of columns) {
    const last = new Date(today.getTime() + (Math.max(...column.alertDays) + 1) * DAY);
    const tasks = await Task.find({
      isArchived: false,
      customFields: { $elemMatch: { key: column.key, value: { $gte: dayText(today), $lt: dayText(last) } } }
    })
      .select('title taskKey project assignees assignedContact creator customFields')
      .populate('project', 'name')
      .populate('assignedContact', 'fullName email isActive user whatsappNumber')
      .lean();

    for (const task of tasks) {
      const value = String(task.customFields.find(({ key }) => key === column.key).value).slice(0, 10);
      const daysLeft = Math.round((new Date(value) - today) / DAY);
      const stage = alertStage(column.alertDays, daysLeft);
      if (stage === null) continue;
      const people = peopleOf(task, users, admins);
      const contact = task.assignedContact;
      const contactLogin = contact && loginForContact(contact, users);
      reminders.push({
        key: `date-${task._id}-${column.key}-${value}-${stage}`,
        text: `${column.label} ${daysLeftText(daysLeft)} (${formatDay(value)}): ${task.title}${task.project?.name ? ` (${task.project.name})` : ''}`,
        users: people.flatMap((person) => person.users.filter(wantsEmail)),
        contact: contactLogin && !wantsEmail(contactLogin) ? null : contact
      });
      for (const person of people) {
        const key = `date-${task._id}-${column.key}-${value}-${stage}-${person.email}`;
        if (!await claim(key, now)) continue;
        alerts += 1;
        for (const [index, user] of person.users.entries()) {
          await notificationService.dispatch({
            recipientId: user._id,
            type: NOTIFICATION_TYPES.DEADLINE_NEAR,
            title: `${column.label} ${daysLeftText(daysLeft)}: ${formatDay(value)}`,
            message: task.title,
            taskId: task._id,
            projectId: task.project?._id || null,
            dedupKey: index ? `${key}-${user._id}` : key,
            channel: 'IN_APP'
          });
        }
        if (!inbox.has(person.email)) inbox.set(person.email, { email: person.email, name: person.name, users: new Set(), rows: [] });
        person.users.forEach((user) => inbox.get(person.email).users.add(user));
        inbox.get(person.email).rows.push({
          key, daysLeft, column: column.label, title: task.title, taskKey: task.taskKey, board: task.project?.name || '',
          date: formatDay(value), url: person.users.length ? taskUrl(task) : ''
        });
      }
    }
  }

  await whatsappReminderService.collect(reminders);

  let emails = 0;
  for (const { email, name, users: members, rows } of inbox.values()) {
    const people = [...members];
    const keys = { key: { $in: rows.map(({ key }) => key) } };
    if (people.length && !people.some(wantsEmail)) {
      await DateAlert.updateMany(keys, { $set: { sentAt: now } });
      continue;
    }
    rows.sort((a, b) => a.daysLeft - b.daysLeft);
    let isSent = false;
    try {
      isSent = (await emailService.sendEmail({
        to: email,
        ...emailService.templates.dateAlerts({ name: people.map((user) => user.name).join(', ') || name, rows, appUrl: people.length ? env.FRONTEND_URL : '' })
      })).success;
    } catch (error) {
      logger.error(`[DATE_ALERT] Email failed: ${error.message}`);
    }
    // Not sent: let the next hourly run try again
    await DateAlert.updateMany(keys, { $set: isSent ? { sentAt: now } : { claimedAt: new Date(0) } });
    if (isSent) emails += 1;
  }
  if (alerts) logger.info(`[DATE_ALERT] ${alerts} date alert(s), ${emails} email(s) sent.`);
  return { alerts, emails };
};
