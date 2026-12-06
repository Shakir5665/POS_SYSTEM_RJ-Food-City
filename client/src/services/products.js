import api from './api'

export const productsService = {
  list: (params, signal) => api.get('/products', { params, signal }),
  get: (id) => api.get(`/products/${id}`),
  create: (data) => api.post('/products', data),
  update: (id, data) => api.put(`/products/${id}`, data),
  delete: (id) => api.delete(`/products/${id}`),
  byBarcode: (code, signal) => api.get(`/products/barcode/${encodeURIComponent(code)}`, { signal, timeout: 5000 }),
  categories: (params, signal) => api.get('/products/categories', { params, signal }),
  createCategory: (data) => api.post('/products/categories', data),
  updateCategory: (id, data) => api.put(`/products/categories/${id}`, data),
  deleteCategory: (id) => api.delete(`/products/categories/${id}`),
}
