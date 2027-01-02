import { NOTIFICATION_TYPES } from '../models/notification.model.js';

/** What a person can be told about, and whether it is also emailed unless they choose otherwise. */
const EMAIL_DEFAULTS = {
  taskAssigned: true,
  mentions: true,
  overdueReminders: true,
  taskStatusChanged: false,
  taskDueDate: false,
  taskComments: false
};
export const ALERTS = Object.keys(EMAIL_DEFAULTS);

const ALERT_OF_TYPE = {
  [NOTIFICATION_TYPES.TASK_ASSIGNED]: 'taskAssigned',
  [NOTIFICATION_TYPES.TASK_UNASSIGNED]: 'taskAssigned',
  [NOTIFICATION_TYPES.TASK_MENTION]: 'mentions',
  [NOTIFICATION_TYPES.TASK_STATUS_CHANGED]: 'taskStatusChanged',
  [NOTIFICATION_TYPES.TASK_DUE_DATE_CHANGED]: 'taskDueDate',
  [NOTIFICATION_TYPES.TASK_COMMENT_ADDED]: 'taskComments',
  [NOTIFICATION_TYPES.TASK_OVERDUE]: 'overdueReminders',
  [NOTIFICATION_TYPES.TASK_UPCOMING_DUE]: 'overdueReminders',
  [NOTIFICATION_TYPES.DEADLINE_NEAR]: 'overdueReminders'
};

/** Full set of choices; an alert switched off before email had its own switch stays off for email too. */
export const alertPreferencesOf = (user) => {
  const saved = user?.notificationPreferences || {};
  return {
    emailNotifications: saved.emailNotifications !== false,
    ...Object.fromEntries(ALERTS.map((key) => [key, saved[key] !== false])),
    email: Object.fromEntries(ALERTS.map((key) => [
      key,
      typeof saved.email?.[key] === 'boolean' ? saved.email[key] : EMAIL_DEFAULTS[key] && saved[key] !== false
    ]))
  };
};

export const mergeAlertPreferences = (user, changes = {}) => {
  const next = alertPreferencesOf(user);
  for (const key of ['emailNotifications', ...ALERTS]) {
    if (typeof changes[key] === 'boolean') next[key] = changes[key];
  }
  for (const key of ALERTS) {
    if (typeof changes.email?.[key] === 'boolean') next.email[key] = changes.email[key];
  }
  return next;
};

export const isAlertAllowed = (user, type, channel = 'in_app') => {
  const preferences = alertPreferencesOf(user);
  // Someone asked for this one themselves
  if (type === NOTIFICATION_TYPES.TASK_REMINDER) return channel !== 'email' || preferences.emailNotifications;
  const alert = ALERT_OF_TYPE[type];
  if (channel === 'email') return preferences.emailNotifications && Boolean(alert && preferences.email[alert]);
  return alert ? preferences[alert] : true;
};
