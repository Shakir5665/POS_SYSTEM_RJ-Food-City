import api from './api'

export const stockAdjustmentService = {
  list: (params, signal) => api.get('/inventory/adjustments', { params, signal }),
  get: (id) => api.get(`/inventory/adjustments/${id}`),
}

export default stockAdjustmentService
