import api from './api'

export const systemAdminService = {
  getStatus: () => api.get('/system-admin/status'),
  setAccessEnabled: (access_enabled, blocked_message) => api.put('/system-admin/access', { access_enabled, blocked_message }),
  updateAccount: (data) => api.patch('/system-admin/account', data),
}
