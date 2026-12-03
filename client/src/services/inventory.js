import api from './api'

export const inventoryService = {
  list: (params, signal) => api.get('/inventory', { params, signal }),
  lowStock: (params, signal) => api.get('/inventory/low-stock', { params: typeof params === 'string' ? { search: params } : params, signal }),
  adjust: (data) => api.post('/inventory/adjust', data),
  restock: (data) => api.post('/inventory/restock', data),
  log: (productId, params) => api.get(`/inventory/log/${productId}`, { params }),
}
