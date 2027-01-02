/**
 * Date and formatting helper utilities
 */

export const isTaskOverdue = (dueDate, status) => {
  if (!dueDate || status === 'Done') return false;
  // Due dates are saved as the start of a day, so today's tasks are not late yet
  return new Date(dueDate).toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10);
};

export const formatDate = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
};

export const formatDateTime = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

export const formatRelativeTime = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '—';

  const diffMs = Date.now() - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;

  return formatDate(dateStr);
};

/** When an update was written: month and year once it is from an earlier year, like "Feb 2025". */
export const formatUpdateTime = (dateStr) => {
  const d = new Date(dateStr);
  const isOld = d.getFullYear() < new Date().getFullYear() && Date.now() - d.getTime() > 7 * 86400000;
  return isOld ? d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : formatRelativeTime(dateStr);
};

export const formatMinutesToHours = (minutes = 0) => {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;

  if (hrs === 0) return `${remMins}m`;
  if (remMins === 0) return `${hrs}h`;
  return `${hrs}h ${remMins}m`;
};

export const formatBytes = (bytes = 0) => {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};
