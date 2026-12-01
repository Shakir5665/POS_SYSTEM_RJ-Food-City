import api from './api'

export const settingsService = {
  get: () => api.get('/settings'),
  update: (data) => api.put('/settings', data),
  uploadLogo: (formData) =>
    api.post('/settings/logo', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  removeLogo: () => api.delete('/settings/logo'),
  uploadUnifiedProductImage: (file) => {
    const formData = new FormData()
    formData.append('image', file)
    return api.post('/settings/unified-product-image', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
}
