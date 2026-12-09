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
  const mountedRef = useRef(false)
  const pendingInitRef = useRef(null)
  const pendingAbortTimerRef = useRef(null)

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
  // Share the in-flight bootstrap check across React StrictMode remounts to avoid duplicate /auth/refresh calls.
  useEffect(() => {
    if (pendingAbortTimerRef.current) {
      window.clearTimeout(pendingAbortTimerRef.current)
      pendingAbortTimerRef.current = null
    }
    mountedRef.current = true
    const attempt = state.initializationAttempt

    let pending = pendingInitRef.current
    if (!pending || pending.attempt !== attempt) {
      pending?.controller?.abort()
      const controller = new AbortController()
      requestControllerRef.current = controller

      const promise = (async () => {
        const { data } = await axios.post('/api/auth/refresh', {}, {
          withCredentials: true,
          timeout: 15000,
          signal: controller.signal,
        })
        const newToken = data.data.accessToken
        setAccessToken(newToken)

        if (data?.data?.user) {
          return data.data.user
        }

        const meRes = await api.get('/auth/me', { timeout: 15000, signal: controller.signal })
        return meRes.data.data
      })()

      pending = { attempt, controller, promise }
      pendingInitRef.current = pending
    }

    let isActive = true
    pending.promise
      .then((user) => {
        if (!isActive || !mountedRef.current) return
        dispatch({ type: 'LOGIN_SUCCESS', payload: { user } })
      })
      .catch((error) => {
        if (!isActive || !mountedRef.current || pending.controller.signal.aborted) return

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
      })

    return () => {
      isActive = false
      mountedRef.current = false
      pendingAbortTimerRef.current = window.setTimeout(() => {
        pendingAbortTimerRef.current = null
        if (!mountedRef.current) {
          pending.controller.abort()
          if (pendingInitRef.current === pending) pendingInitRef.current = null
          if (requestControllerRef.current === pending.controller) requestControllerRef.current = null
        }
      }, 0)
    }
  }, [state.initializationAttempt])

  function retryInitialization() {
    if (pendingAbortTimerRef.current) {
      window.clearTimeout(pendingAbortTimerRef.current)
      pendingAbortTimerRef.current = null
    }
    requestControllerRef.current?.abort()
    pendingInitRef.current = null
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
