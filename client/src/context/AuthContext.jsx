import { useReducer, useEffect, useRef } from 'react'
import { AuthContext } from './contexts'
import axios from 'axios'
import api, { setAccessToken, clearAccessToken } from '../services/api'

const initialState = {
  user: null,
  isAuthenticated: false,
  isLoading: true,
  initializationError: false,
  initializationAttempt: 0,
  systemLocked: false,
  systemLockMessage: '',
}

function authReducer(state, action) {
  switch (action.type) {
    case 'LOGIN_SUCCESS':
      return {
        user: action.payload.user,
        isAuthenticated: true,
        isLoading: false,
        initializationError: false,
        initializationAttempt: state.initializationAttempt,
        systemLocked: false,
        systemLockMessage: '',
      }
    case 'LOGOUT':
      return {
        signInNotice: action.notice,
        user: null,
        isAuthenticated: false,
        isLoading: false,
        initializationError: false,
        initializationAttempt: state.initializationAttempt,
        systemLocked: false,
        systemLockMessage: '',
      }
    case 'AUTH_CHECKED':
      return {
        ...state,
        isLoading: false,
        initializationError: false,
        systemLocked: false,
        systemLockMessage: '',
      }
    case 'SYSTEM_LOCKED':
      return {
        ...state,
        user: null,
        isAuthenticated: false,
        isLoading: false,
        initializationError: false,
        systemLocked: true,
        systemLockMessage: action.message || 'Staff access is paused. Ask the system owner to turn access back on.',
      }
    case 'AUTH_INIT_FAILED':
      return {
        ...state,
        isLoading: false,
        initializationError: true,
        systemLocked: false,
        systemLockMessage: '',
      }
    case 'AUTH_RETRY':
      return {
        ...state,
        isLoading: true,
        initializationError: false,
        initializationAttempt: state.initializationAttempt + 1,
        systemLocked: false,
        systemLockMessage: '',
      }
    default:
      return state
  }
}

export function AuthProvider({ children }) {
  const [state, dispatch] = useReducer(authReducer, initialState)
  const requestControllerRef = useRef(null)

  useEffect(() => {
    function handleSystemPaused(event) {
      clearAccessToken()
      dispatch({ type: 'SYSTEM_LOCKED', message: event.detail?.message })
    }

    function handleExpiry() {
      const notice = window.location.pathname === '/pos'
        ? 'Please sign in again. If you were taking payment, ask a manager to check Sales before charging again.'
        : 'Please sign in again to continue.'
      dispatch({ type: 'LOGOUT', notice })
    }
    window.addEventListener('sign-in-expired', handleExpiry)
    window.addEventListener('system-access-paused', handleSystemPaused)
    return () => {
      window.removeEventListener('system-access-paused', handleSystemPaused)
      window.removeEventListener('sign-in-expired', handleExpiry)
    }
  }, [])

  // On app load: try silent refresh using the httpOnly cookie.
  useEffect(() => {
    const controller = new AbortController()
    let isActive = true
    requestControllerRef.current = controller

    async function checkAuth() {
      try {
        const { data } = await axios.post('/api/auth/refresh', {}, {
          withCredentials: true,
          timeout: 15000,
          signal: controller.signal,
        })
        if (!isActive) return
        const newToken = data.data.accessToken
        setAccessToken(newToken)

        const meRes = await api.get('/auth/me', { timeout: 15000, signal: controller.signal })
        if (!isActive) return
        dispatch({ type: 'LOGIN_SUCCESS', payload: { user: meRes.data.data } })
      } catch (error) {
        if (!isActive || controller.signal.aborted) return

        const status = error.response?.status
        if (status === 423) {
          clearAccessToken()
          dispatch({
            type: 'SYSTEM_LOCKED',
            message: error.response?.data?.error?.message || error.response?.data?.message,
          })
          return
        }
        const connectionFailed =
          !error.response ||
          error.code === 'ECONNABORTED' ||
          error.code === 'ETIMEDOUT' ||
          status === 408 ||
          status === 429 ||
          status >= 500

        if (connectionFailed) {
          dispatch({ type: 'AUTH_INIT_FAILED' })
        } else {
          // An expired or absent refresh session is an expected signed-out state.
          dispatch({ type: 'AUTH_CHECKED' })
        }
      }
    }
    checkAuth()
    return () => {
      isActive = false
      controller.abort()
      if (requestControllerRef.current === controller) requestControllerRef.current = null
    }
  }, [state.initializationAttempt])

  function retryInitialization() {
    requestControllerRef.current?.abort()
    dispatch({ type: 'AUTH_RETRY' })
  }

  async function login(username, password) {
    const { data } = await api.post('/auth/login', { username, password }, { timeout: 15000 })
    const { accessToken, user } = data.data
    setAccessToken(accessToken)
    dispatch({ type: 'LOGIN_SUCCESS', payload: { user } })
    return user
  }

  function updateSession(user, accessToken) {
    setAccessToken(accessToken)
    dispatch({ type: 'LOGIN_SUCCESS', payload: { user } })
  }

  async function logout() {
    await api.post('/auth/logout', {}, { timeout: 15000 })
    clearAccessToken()
    dispatch({ type: 'LOGOUT' })
  }

  return (
    <AuthContext.Provider value={{ ...state, login, logout, updateSession, retryInitialization }}>
      {children}
    </AuthContext.Provider>
  )
}
