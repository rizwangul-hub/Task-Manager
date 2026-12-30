const DAY = 24 * 60 * 60 * 1000;
export const TIME_GROUPS = [
  ['overdue', 'Overdue'], ['today', 'Today'], ['week', 'This week'], ['next', 'Next week'], ['later', 'Later'], ['none', 'Without a date'], ['done', 'Done']
];

/** Which part of My Work a due date belongs to. Weeks run from Monday to Sunday. */
export const timeGroupOf = (dueDate, now = new Date()) => {
  if (!dueDate) return 'none';
  // Due dates are saved as the start of a day in UTC; "today" is the day on this device
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.floor((new Date(dueDate).getTime() - today) / DAY);
  const daysToSunday = (7 - new Date(today).getUTCDay()) % 7;
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= daysToSunday) return 'week';
  return days <= daysToSunday + 7 ? 'next' : 'later';
};

/** Tasks by time, soonest first, without the empty parts. */
export const groupByTime = (tasks, now = new Date()) => {
  const groups = Object.fromEntries(TIME_GROUPS.map(([key]) => [key, []]));
  tasks.forEach((task) => groups[task.status === 'Done' ? 'done' : timeGroupOf(task.dueDate, now)].push(task));
  ['overdue', 'week', 'next', 'later'].forEach((key) => groups[key].sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate)));
  return TIME_GROUPS.map(([key, label]) => ({ key, label, tasks: groups[key] })).filter((group) => group.tasks.length);
};
