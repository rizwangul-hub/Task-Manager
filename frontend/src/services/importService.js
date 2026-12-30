import apiClient from './api';
import { projectService } from './projectService';

const STEP_ROWS = 50;
const STEP_CHARS = 300000;

/** Rows in small steps, so no single request gets too big. */
const stepsOf = (rows) => {
  const steps = [[]];
  let size = 0;
  rows.forEach((row) => {
    const length = JSON.stringify(row).length;
    if (steps.at(-1).length >= STEP_ROWS || (steps.at(-1).length && size + length > STEP_CHARS)) {
      steps.push([]);
      size = 0;
    }
    steps.at(-1).push(row);
    size += length;
  });
  return steps.filter((step) => step.length);
};

export const readImportFile = async (file) => {
  let content;
  try {
    content = JSON.parse(await file.text());
  } catch {
    content = null;
  }
  if (content?.format !== 'board-import-1' || !Array.isArray(content.boards) || !Array.isArray(content.people)) {
    throw new Error('This is not an import file.');
  }
  return content;
};

/** Import one board. It can be run again: what is already there is skipped. */
export const importBoard = async ({ items, updates, ...board }, people, onProgress) => {
  const steps = [
    ...stepsOf(items).map((rows) => ['/import/tasks', { items: rows }, rows.length]),
    ...stepsOf(updates).map((rows) => ['/import/updates', { updates: rows }, rows.length])
  ];
  const total = items.length + updates.length;
  let done = 0;
  let added = 0;
  await apiClient.post('/import/board', {
    people,
    board: { id: board.id, name: board.name, description: board.description, statuses: board.statuses, columns: board.columns, groups: board.groups }
  });
  for (const [url, rows, count] of steps) {
    const res = await apiClient.post(url, { boardId: board.id, people, ...rows });
    added += res.data.added;
    done += count;
    onProgress(done / total);
  }
  projectService.invalidateCache();
  return added;
};
