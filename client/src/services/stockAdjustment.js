import api from './api'

export const stockAdjustmentService = {
  list: (params) => api.get('/inventory/adjustments', { params }),
  get: (id) => api.get(`/inventory/adjustments/${id}`),
}

export default stockAdjustmentService
