/**
 * Due dates are saved as the start of a day (UTC), so a task is only overdue
 * once its whole due day has passed, not from the first minute of that day.
 */
export const startOfDay = (date = new Date()) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

export const formatDay = (date) => new Date(date).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
});
