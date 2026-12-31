import { LABEL_HEX } from './taskOptions';
import { statusOf } from './statusStore';

export const WIDGET_KINDS = [
  { type: 'number', label: 'Number', hint: 'One big number, such as open items or a total cost', size: 'small' },
  { type: 'battery', label: 'Battery', hint: 'One bar with every status, and how much is done', size: 'full' },
  { type: 'chart', label: 'Chart', hint: 'Bars by status, person, board, group, priority or month', size: 'half' },
  { type: 'workload', label: 'Workload', hint: 'Who has how much open work', size: 'half' },
  { type: 'trend', label: 'Trend', hint: 'Items added and finished, week by week', size: 'half' },
  { type: 'items', label: 'List', hint: 'The items themselves, such as everything that is late', size: 'half' }
];
export const TASK_SETS = [
  ['all', 'All items'], ['open', 'Open items'], ['done', 'Finished items'], ['overdue', 'Overdue items'],
  ['soon', 'Due in the next 7 days'], ['stuck', 'Stuck items'], ['undated', 'Open items without a date']
];
export const GROUPINGS = [
  ['status', 'Status'], ['person', 'Person'], ['board', 'Board'], ['group', 'Group'], ['priority', 'Priority'], ['dueMonth', 'Month of the due date']
];
export const SIZES = [['small', 'Small'], ['half', 'Half'], ['full', 'Full width']];
export const TREND_WEEKS = [8, 12, 26];

/** Kinds of work, in the colours the statuses use on the boards. */
export const CATEGORIES = [
  { key: 'stuck', label: 'Stuck', color: LABEL_HEX.red },
  { key: 'active', label: 'Being worked on', color: LABEL_HEX.orange },
  { key: 'todo', label: 'To do', color: LABEL_HEX.blue }
];
export const TREND_LINES = [
  { key: 'added', label: 'Added', color: '#0073ea' },
  { key: 'finished', label: 'Finished', color: '#00854d' }
];
const PRIORITY_HEX = { Urgent: '#333333', High: '#401694', Medium: '#5559df', Low: '#3d7fd9' };

/** Statuses and priorities keep their own colour; everything else is one series, so one colour. */
export const barColor = (by, key) => {
  if (by === 'status') return LABEL_HEX[statusOf(key).color] || LABEL_HEX.gray;
  if (by === 'priority') return PRIORITY_HEX[key] || LABEL_HEX.gray;
  return key === 'other' || key === 'nobody' || key === 'none' ? LABEL_HEX.gray : LABEL_HEX.blue;
};

export const formatNumber = (value) => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
export const percent = (part, whole) => {
  if (!whole) return '0%';
  const share = (part / whole) * 100;
  // Never "100%" while something is left, or "0%" when something is there
  if (part && share < 1) return '<1%';
  return `${part < whole ? Math.min(99, Math.round(share)) : 100}%`;
};
export const rowLabel = (by, row) => (by === 'dueMonth' && row.key !== 'none' && row.key !== 'other'
  ? new Date(`${row.key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' })
  : row.label);
export const weekLabel = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The top of an axis and its steps, in round numbers. */
export const axisOf = (highest) => {
  const rough = Math.max(highest, 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((times) => times * power).find((size) => size >= rough));
  const count = Math.ceil(Math.max(highest, 1) / step);
  return Array.from({ length: count + 1 }, (_, index) => index * step);
};

export const describeWidget = (widget, columns = []) => {
  const set = TASK_SETS.find(([key]) => key === widget.show)?.[1];
  const column = widget.column && columns.find(({ key }) => key === widget.column)?.label;
  if (widget.type === 'number') return column ? `Total of ${column}, ${set.toLowerCase()}` : set;
  if (widget.type === 'chart') return `${column ? `Total of ${column}` : set} by ${GROUPINGS.find(([key]) => key === widget.by)[1].toLowerCase()}${column ? `, ${set.toLowerCase()}` : ''}`;
  return '';
};
