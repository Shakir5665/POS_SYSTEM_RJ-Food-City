import { useCallback, useEffect, useRef } from 'react'

// Each list owns its request so a slower, superseded response cannot replace newer rows.
export function useSearchRequest() {
  const controller = useRef(null)
  useEffect(() => () => controller.current?.abort(), [])
  return useCallback(() => {
    controller.current?.abort()
    controller.current = new AbortController()
    return controller.current.signal
  }, [])
}
