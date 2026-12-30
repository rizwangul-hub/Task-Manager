export const PRIORITY_OPTIONS = ['Low', 'Medium', 'High', 'Urgent'];
export const COLUMN_TYPES = ['Text', 'Number', 'Date', 'Dropdown', 'Checkbox', 'People', 'Link', 'Rating', 'Formula'];
export const LABEL_COLORS = ['green', 'orange', 'red', 'blue', 'purple', 'sky', 'gray'];
export const REMINDER_OPTIONS = [
  [-1, 'No reminder'], [0, 'On the due day'], [1, '1 day before'], [2, '2 days before'],
  [3, '3 days before'], [7, '1 week before'], [14, '2 weeks before']
];
export const DEFAULT_GROUP = 'General Tasks';
// For groups nobody has given a colour, by their place on the board
export const GROUP_COLORS = ['blue', 'green', 'purple', 'orange', 'red', 'sky'];
export const LABEL_HEX = { green: '#00c875', orange: '#fdab3d', red: '#df2f4a', blue: '#0073ea', purple: '#9d50dd', sky: '#0ea5e9', gray: '#808080' };

export const describeRepeat = ({ frequency, interval }) => {
  if (frequency === 'weekday') return 'Every weekday';
  return interval === 1 ? `Every ${frequency}` : `Every ${interval} ${frequency}s`;
};
