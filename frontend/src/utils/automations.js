export const TRIGGERS = [
  ['status_changed', 'a status changes to'],
  ['column_changed', 'a column changes'],
  ['priority_changed', 'the priority changes to'],
  ['date_arrives', 'a date arrives'],
  ['overdue', 'a task becomes overdue'],
  ['task_created', 'a task is created'],
  ['person_assigned', 'someone is assigned'],
  ['update_posted', 'an update is posted'],
  ['subitems_done', 'all subitems are done']
];
export const ACTIONS = [
  ['notify_contact', 'message this contact'],
  ['notify_assigned', 'message the assigned person'],
  ['assign_contact', 'assign the task to'],
  ['set_status', 'set the status to'],
  ['set_priority', 'set the priority to'],
  ['set_due_in_days', 'set the due date, in days from now'],
  ['set_column', 'fill in a column'],
  ['move_to_group', 'move the task to group'],
  ['move_to_board', 'move the task to board'],
  ['create_item', 'create a new item called'],
  ['add_subitem', 'add a subitem called'],
  ['post_update', 'write an update'],
  ['archive', 'move the task to the trash']
];
export const TASK_FIELDS = [['status', 'Status'], ['priority', 'Priority'], ['groupTitle', 'Group'], ['assignedContact', 'Assigned To']];
export const NO_VALUE = ['notify_assigned', 'archive', 'post_update'];
export const HAS_TEXT = ['notify_assigned', 'notify_contact', 'post_update'];
export const DEFAULT_VALUES = { set_status: 'Done', set_priority: 'High', set_due_in_days: '3' };
export const WORDS = ['{item}', '{status}', '{priority}', '{group}', '{date}', '{board}', '{person}'];

const on = (type, value = '', rest = {}) => ({ type, value, column: '', days: 0, ...rest });
const act = (type, value = '', text = '') => ({ type, value, column: '', text });
const notDone = { field: 'status', isNot: true, value: 'Done' };

// Ready-made automations, by what they are about
export const RECIPES = [
  ['Status', [
    { name: 'Tell the boss when work is done', trigger: on('status_changed', 'Done'), actions: [act('notify_contact')] },
    { name: 'Move finished tasks to Completed', trigger: on('status_changed', 'Done'), actions: [act('move_to_group', 'Completed')] },
    { name: 'Ask for help when a task is stuck', trigger: on('status_changed', 'Stuck'), actions: [act('set_priority', 'High'), act('notify_contact')] },
    { name: 'Finish the task when all subitems are done', trigger: on('subitems_done'), actions: [act('set_status', 'Done')] }
  ]],
  ['Dates', [
    { name: 'Remind the person 3 days before the date', trigger: on('date_arrives', '', { column: 'dueDate', days: 3 }), conditions: [notDone], actions: [act('notify_assigned', '', '{item} is due on {date}.')] },
    { name: 'Tell the boss when a date arrives', trigger: on('date_arrives', '', { column: 'dueDate' }), conditions: [notDone], actions: [act('notify_contact', '', '{item} is due today. Status: {status}.')] },
    { name: 'Raise overdue tasks and remind the person', trigger: on('overdue'), actions: [act('set_priority', 'Urgent'), act('notify_assigned')] }
  ]],
  ['New tasks and people', [
    { name: 'Give every new task a due date', trigger: on('task_created'), actions: [act('set_due_in_days', '3')] },
    { name: 'Give new tasks to one person', trigger: on('task_created'), actions: [act('assign_contact')] },
    { name: 'Start work when someone is assigned', trigger: on('person_assigned'), actions: [act('set_status', 'In Progress')] },
    { name: 'Tell someone about every new update', trigger: on('update_posted'), actions: [act('notify_contact', '', 'There is a new update on {item}.')] }
  ]],
  ['Boards', [
    { name: 'Send finished tasks to another board', trigger: on('status_changed', 'Done'), actions: [act('move_to_board')] },
    { name: 'Create the next task when one is done', trigger: on('status_changed', 'Done'), actions: [act('create_item', 'Follow up: {item}')] }
  ]]
];

export const labelOf = (list, key) => list.find(([value]) => value === key)?.[1] || key;

export const daysText = (days) => {
  if (!days) return 'on the day';
  const count = Math.abs(days);
  return `${count} ${count === 1 ? 'day' : 'days'} ${days > 0 ? 'before' : 'after'}`;
};
