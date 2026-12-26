import { useSyncExternalStore } from 'react';
import { boardService } from '../services/boardService';

/** Shown until the team's own statuses are loaded. */
const DEFAULTS = [
  ['Backlog', 'gray', 'todo'], ['To Do', 'blue', 'todo'], ['Working on it', 'orange', 'active'],
  ['In Progress', 'orange', 'active'], ['Stuck', 'red', 'stuck'], ['Blocked', 'red', 'stuck'],
  ['In Review', 'purple', 'active'], ['Applied', 'purple', 'active'], ['Done', 'green', 'done']
].map(([key, color, category]) => ({ key, label: key, color, category, isHidden: false, isBuiltIn: true }));

let statuses = DEFAULTS;
const listeners = new Set();
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const setStatuses = (next) => {
  statuses = next;
  listeners.forEach((listener) => listener());
};
export const loadStatuses = async () => {
  const response = await boardService.getStatuses();
  setStatuses(response.data.statuses);
};
export const useStatuses = () => useSyncExternalStore(subscribe, () => statuses);

/** Tasks store the key of a status; people see its label. */
export const statusOf = (key) =>
  statuses.find((status) => status.key === key) || { key, label: key || 'No status', color: 'gray', category: 'active' };
