import axios from 'axios'

// In-memory access token store (not localStorage — security best practice)
let _accessToken = null

export function setAccessToken(token) {
  _accessToken = token
}

export function getAccessToken() {
  return _accessToken
}

export function clearAccessToken() {
  _accessToken = null
}

const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
  withCredentials: true, // send/receive cookies (refresh token)
  headers: { 'Content-Type': 'application/json' },
})

// Attach access token to every outgoing request
api.interceptors.request.use((config) => {
  const token = getAccessToken()
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Silent token refresh on 401
let isRefreshing = false
let failedQueue = []

function processQueue(error, token = null) {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error)
    } else {
      prom.resolve(token)
    }
  })
  failedQueue = []
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config

    if (error.response?.status === 423 && typeof window !== 'undefined') {
      clearAccessToken()
      window.dispatchEvent(new CustomEvent('system-access-paused', {
        detail: { message: error.response?.data?.error?.message || error.response?.data?.message },
      }))
      return Promise.reject(error)
    }

    if (error.response?.status === 401 && originalRequest.url !== '/auth/login' && !originalRequest._retry) {
      originalRequest._retry = true
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject })
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`
            return api(originalRequest)
          })
          .catch((err) => Promise.reject(err))
      }

      isRefreshing = true

      try {
        const { data } = await axios.post('/api/auth/refresh', {}, { withCredentials: true, timeout: 15000 })
        const newToken = data.data.accessToken
        setAccessToken(newToken)
        processQueue(null, newToken)
        originalRequest.headers.Authorization = `Bearer ${newToken}`
        return api(originalRequest)
      } catch (refreshError) {
        processQueue(refreshError, null)
        if (refreshError.response?.status === 423) {
          window.dispatchEvent(new Event('system-access-paused'))
        } else if (refreshError.response?.status === 401) {
          clearAccessToken()
          window.dispatchEvent(new Event('sign-in-expired'))
        }
        return Promise.reject(refreshError)
      } finally {
        isRefreshing = false
      }
    }

    return Promise.reject(error)
  }
)

export default api
