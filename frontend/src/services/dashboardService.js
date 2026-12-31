import apiClient from './api';

export const dashboardService = {
  getDashboards: () => apiClient.get('/board/dashboards'),
  createDashboard: (dashboard) => apiClient.post('/board/dashboards', dashboard),
  updateDashboard: (id, changes) => apiClient.patch(`/board/dashboards/${id}`, changes),
  deleteDashboard: (id) => apiClient.delete(`/board/dashboards/${id}`),
  getData: (id, filters) => apiClient.get(`/board/dashboards/${id}/data`, { params: filters }),
  getItems: (id, params) => apiClient.get(`/board/dashboards/${id}/items`, { params })
};

export default dashboardService;
