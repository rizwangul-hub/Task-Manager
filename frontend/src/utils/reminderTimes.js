const time = (date) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const day = (date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });

export const reminderText = (value) => {
  const date = new Date(value);
  return `${day(date)}, ${time(date)}`;
};

/** The quick choices of the reminder menu, in the person's own time. Next week is its Monday. */
export const reminderChoices = (now = new Date()) => {
  const inMinutes = (minutes) => new Date(now.getTime() + minutes * 60000);
  const inDays = (days) => { const date = new Date(now); date.setDate(date.getDate() + days); return date; };
  const tomorrow = inDays(1);
  const monday = inDays((8 - now.getDay()) % 7 || 7);
  return [
    ...[['In 20 minutes', 20], ['In 1 hour', 60], ['In 3 hours', 180]].map(([name, minutes]) => ({ name, at: inMinutes(minutes), when: time(inMinutes(minutes)) })),
    { name: 'Tomorrow', at: tomorrow, when: reminderText(tomorrow) },
    { name: 'Next week', at: monday, when: reminderText(monday) }
  ];
};

/** What a datetime-local field needs, in local time. */
export const localInput = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
