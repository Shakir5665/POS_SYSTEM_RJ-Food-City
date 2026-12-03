import api from './api'

export const variationsService = {
  list: (params, signal) => api.get('/variations', { params, signal }),
  get: (id) => api.get(`/variations/${id}`),
  create: (data) => api.post('/variations', data),
  update: (id, data) => api.put(`/variations/${id}`, data),
  delete: (id) => api.delete(`/variations/${id}`),
}

export default variationsService
