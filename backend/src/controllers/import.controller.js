import { importBoard, importTasks, importUpdates } from '../services/import.service.js';
import { AppError } from '../middleware/errorHandler.js';

const MAX_ROWS = 500;
const isId = (value) => typeof value === 'string' && /^\d{1,20}$/.test(value);
const isList = (value, check) => Array.isArray(value) && value.length <= MAX_ROWS && value.every((row) => row && check(row));
const isPeople = (people) => isList(people, ({ name, email, isMe }) => typeof name === 'string' && (isMe === true || typeof email === 'string'));

const handle = (check, run) => async (req, res, next) => {
  try {
    if (!isPeople(req.body?.people) || !check(req.body)) throw new AppError('This is not a valid import file.', 400);
    res.status(200).json({ status: 'success', data: await run(req.body, req.user) });
  } catch (error) {
    next(error);
  }
};

/** An import runs in small steps: the board first, then its tasks, then its updates. */
export const importController = {
  /** POST /api/import/board */
  board: handle(
    ({ board }) => board && isId(board.id) && typeof board.name === 'string' && isList(board.statuses, ({ key }) => typeof key === 'string') &&
      isList(board.columns, ({ key }) => typeof key === 'string' && key.startsWith(`custom_m${board.id}_`)) &&
      Array.isArray(board.groups) && board.groups.every((title) => typeof title === 'string'),
    importBoard
  ),
  /** POST /api/import/tasks */
  tasks: handle(
    ({ boardId, items }) => isId(boardId) && isList(items, ({ id, parent, number, people, fields }) =>
      isId(id) && (!parent || isId(parent)) && Number.isInteger(number) && Array.isArray(people) && fields && typeof fields === 'object'),
    importTasks
  ),
  /** POST /api/import/updates */
  updates: handle(
    ({ boardId, updates }) => isId(boardId) && isList(updates, ({ id, item, parent, at }) =>
      isId(id) && isId(item) && (!parent || isId(parent)) && !Number.isNaN(Date.parse(at))),
    importUpdates
  )
};
