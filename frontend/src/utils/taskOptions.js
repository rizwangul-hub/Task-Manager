export const PRIORITY_OPTIONS = ['Low', 'Medium', 'High', 'Urgent'];
export const COLUMN_TYPES = ['Text', 'Number', 'Date', 'Dropdown', 'Checkbox'];
export const LABEL_COLORS = ['green', 'orange', 'red', 'blue', 'purple', 'sky', 'gray'];
export const DEFAULT_GROUP = 'General Tasks';
export const LABEL_HEX = { green: '#00c875', orange: '#fdab3d', red: '#df2f4a', blue: '#0073ea', purple: '#9d50dd', sky: '#0ea5e9', gray: '#808080' };

export const describeRepeat = ({ frequency, interval }) => {
  if (frequency === 'weekday') return 'Every weekday';
  return interval === 1 ? `Every ${frequency}` : `Every ${interval} ${frequency}s`;
};
