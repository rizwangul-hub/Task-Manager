import apiClient from './api';

export const authService = {
  login: async (email, password) => {
    return apiClient.post('/auth/login', { email, password });
  },

  requestPasswordLink: async (email) => {
    return apiClient.post('/auth/password-link', { email });
  },

  setPassword: async (token, password) => {
    return apiClient.post('/auth/set-password', { token, password });
  },

  logout: async () => {
    return apiClient.post('/auth/logout');
  },

  getMe: async () => {
    return apiClient.get('/auth/me');
  },

  refresh: async () => {
    return apiClient.post('/auth/refresh');
  }
};

export default authService;
