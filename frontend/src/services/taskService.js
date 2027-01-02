import apiClient from './api';

let statsCache = null;
let statsCacheTime = 0;
let statsInFlight = null;
const STATS_TTL = 15000;

export const taskService = {
  getTasks: async (params = {}) => {
    return apiClient.get('/tasks', { params });
  },

  getTaskById: async (id) => {
    return apiClient.get(`/tasks/${id}`);
  },

  getWhatsAppNotifications: async (taskId) => {
    return apiClient.get(`/tasks/${taskId}/whatsapp-notifications`);
  },

  retryWhatsAppNotification: async (taskId, notificationId) => {
    return apiClient.post(`/tasks/${taskId}/whatsapp-notifications/${notificationId}/retry`);
  },

  retryEmailNotification: async (taskId, notificationId) => {
    return apiClient.post(`/tasks/${taskId}/email-notifications/${notificationId}/retry`);
  },

  createTask: async (taskData) => {
    taskService.invalidateStatsCache();
    return apiClient.post('/tasks', taskData);
  },

  updateTask: async (id, taskData) => {
    taskService.invalidateStatsCache();
    return apiClient.put(`/tasks/${id}`, taskData);
  },

  changeStatus: async (id, status) => {
    taskService.invalidateStatsCache();
    return apiClient.patch(`/tasks/${id}/status`, { status });
  },

  archiveTask: async (id, isArchived) => {
    taskService.invalidateStatsCache();
    return apiClient.patch(`/tasks/${id}/archive`, { isArchived });
  },

  getTrash: (params) => apiClient.get('/tasks/trash', { params }),

  /** All pages of a list, such as someone's own tasks */
  getAllTasks: async (params = {}) => {
    const load = (page) => taskService.getTasks({ ...params, limit: 100, page });
    const first = await load(1);
    const pages = first.data.pagination?.pages || first.data.pagination?.totalPages || 1;
    const rest = await Promise.all(Array.from({ length: Math.min(pages, 20) - 1 }, (_, index) => load(index + 2)));
    const tasks = [first, ...rest].flatMap((res) => res.data.tasks || []);
    return [...new Map(tasks.map((task) => [task._id, task])).values()];
  },

  deleteTask: async (id) => {
    taskService.invalidateStatsCache();
    return apiClient.delete(`/tasks/${id}`);
  },

  exportCsv: (params = {}) => apiClient.downloadCsv('/tasks/export/csv', params, 'tasks-export'),

  invalidateStatsCache: () => {
    statsCache = null;
    statsCacheTime = 0;
  },

  getDashboardStats: async () => {
    const now = Date.now();
    if (statsCache && (now - statsCacheTime < STATS_TTL)) {
      return statsCache;
    }
    if (statsInFlight) {
      return statsInFlight;
    }
    const promise = apiClient.get('/dashboard/stats')
      .then((res) => {
        statsCache = res;
        statsCacheTime = Date.now();
        return res;
      })
      .finally(() => {
        statsInFlight = null;
      });
    statsInFlight = promise;
    return promise;
  },

  // --- Phase 3: Activity Timeline ---
  getActivity: async (taskId) => {
    return apiClient.get(`/tasks/${taskId}/activity`);
  },

  // --- Phase 3: Comments ---
  getComments: async (taskId) => {
    return apiClient.get(`/tasks/${taskId}/comments`);
  },

  createComment: async (taskId, content, parentComment = null) => {
    return apiClient.post(`/tasks/${taskId}/comments`, parentComment ? { content, parentComment } : { content });
  },

  toggleCommentLike: async (taskId, commentId) => {
    return apiClient.post(`/tasks/${taskId}/comments/${commentId}/like`);
  },

  editComment: (taskId, commentId, content) => apiClient.patch(`/tasks/${taskId}/comments/${commentId}`, { content }),
  togglePin: (taskId, commentId) => apiClient.post(`/tasks/${taskId}/comments/${commentId}/pin`),
  setUpdateReminder: (taskId, commentId, remindAt) => (remindAt
    ? apiClient.put(`/tasks/${taskId}/comments/${commentId}/reminder`, { remindAt })
    : apiClient.delete(`/tasks/${taskId}/comments/${commentId}/reminder`)),

  deleteComment: async (taskId, commentId) => {
    return apiClient.delete(`/tasks/${taskId}/comments/${commentId}`);
  },

  // --- Phase 3: Attachments ---
  uploadAttachment: async (taskId, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.request(`/tasks/${taskId}/attachments`, {
      method: 'POST',
      body: formData
    });
  },

  deleteAttachment: async (taskId, attachmentId) => {
    return apiClient.delete(`/tasks/${taskId}/attachments/${attachmentId}`);
  },

  // --- Phase 3: Time Tracking ---
  getTimer: () => apiClient.get('/tasks/timer'),
  startTimer: (taskId) => apiClient.post(`/tasks/${taskId}/timer/start`),
  stopTimer: () => apiClient.post('/tasks/timer/stop'),

  getTimeEntries: async (taskId) => {
    return apiClient.get(`/tasks/${taskId}/time-entries`);
  },

  createTimeEntry: async (taskId, data) => {
    return apiClient.post(`/tasks/${taskId}/time-entries`, data);
  },

  deleteTimeEntry: async (taskId, entryId) => {
    return apiClient.delete(`/tasks/${taskId}/time-entries/${entryId}`);
  }
};

export default taskService;
