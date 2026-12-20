import api from './api'

export const productsService = {
  posGet: (id, signal) => api.get(`/products/${id}`, { params: { view: 'pos' }, signal, timeout: 5000 }),
  posBulk: (ids, signal) => api.post('/products/pos-bulk', { ids }, { signal, timeout: 5000 }),
  posExact: (code, signal, options = {}) => api.get('/products/pos-exact', { params: { code, ...options }, signal, timeout: 5000 }),
  posSync: (params = {}, signal) => api.get('/products/pos-sync', { params, signal, timeout: 5000 }),
  posSearch: (search = '', signal, options = {}) => api.get('/products/pos-search', { params: { search, ...options }, signal, timeout: 5000 }),
  list: (params, signal) => api.get('/products', { params, signal }),
  get: (id, signal) => api.get(`/products/${encodeURIComponent(id)}`, { signal }),
  create: (data) => api.post('/products', data),
  update: (id, data) => api.put(`/products/${id}`, data),
  delete: (id) => api.delete(`/products/${id}`),
  byBarcode: (code, signal) => api.get(`/products/barcode/${encodeURIComponent(code)}`, { signal, timeout: 5000 }),
  categories: (params, signal) => api.get('/products/categories', { params, signal }),
  createCategory: (data) => api.post('/products/categories', data),
  updateCategory: (id, data) => api.put(`/products/categories/${id}`, data),
  deleteCategory: (id) => api.delete(`/products/categories/${id}`),
}
