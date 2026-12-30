import apiClient from './api';

export const boardService = {
  getColumns: () => apiClient.get('/board/columns'),
  createColumn: (column) => apiClient.post('/board/columns', column),
  setColumnAlerts: (id, alertDays) => apiClient.patch(`/board/columns/${id}`, { alertDays }),
  deleteColumn: (id) => apiClient.delete(`/board/columns/${id}`),
  setField: (taskId, key, value) => apiClient.patch(`/board/tasks/${taskId}/field`, { key, value }),
  bulkUpdate: (ids, changes) => apiClient.post('/board/tasks/bulk', { ids, changes }),
  renameGroup: (from, to, project) => apiClient.post('/board/groups/rename', { from, to, project: project || null }),
  getGroups: (project) => apiClient.get('/board/groups', { params: { project: project || undefined } }),
  saveGroups: (project, groups) => apiClient.put('/board/groups', { project: project || null, groups }),
  saveLayout: (project, columns) => apiClient.put('/board/layout', { project: project || null, columns }),
  moveTask: (taskId, move) => apiClient.post(`/board/tasks/${taskId}/move`, move),
  getViews: (project) => apiClient.get('/board/views', { params: { project: project || undefined } }),
  createView: (view) => apiClient.post('/board/views', view),
  updateView: (id, changes) => apiClient.patch(`/board/views/${id}`, changes),
  deleteView: (id) => apiClient.delete(`/board/views/${id}`),
  getActivity: (project, before) => apiClient.get('/board/activity', { params: { project: project || undefined, before } }),
  getStatuses: () => apiClient.get('/board/statuses'),
  saveStatuses: (statuses) => apiClient.put('/board/statuses', { statuses }),
  getWorkload: (project) => apiClient.get('/board/workload', { params: { project } }),
  getRepeats: () => apiClient.get('/board/repeats'),
  stopRepeat: (id) => apiClient.delete(`/board/repeats/${id}`),
  getRepeat: (taskId) => apiClient.get(`/board/tasks/${taskId}/repeat`),
  saveRepeat: (taskId, repeat) => apiClient.put(`/board/tasks/${taskId}/repeat`, repeat),
  getAutomationRuns: (automation) => apiClient.get('/board/automation-runs', { params: { automation: automation || undefined } }),
  getAutomations: () => apiClient.get('/board/automations'),
  createAutomation: (automation) => apiClient.post('/board/automations', automation),
  updateAutomation: (id, automation) => apiClient.put(`/board/automations/${id}`, automation),
  toggleAutomation: (id, isActive) => apiClient.patch(`/board/automations/${id}`, { isActive }),
  deleteAutomation: (id) => apiClient.delete(`/board/automations/${id}`)
};

export default boardService;
