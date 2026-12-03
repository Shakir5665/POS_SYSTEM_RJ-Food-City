import { useEffect, useState } from 'react'

export const SEARCH_DELAY_MS = 100

// Update the input immediately and coalesce rapid typing before a remote lookup.
export function useSearchTerm(input) {
  const value = input.trim()
  const [term, setTerm] = useState(value)
  useEffect(() => {
    if (!value) {
      setTerm('')
      return
    }
    const timer = setTimeout(() => setTerm(value), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [value])
  return value ? term : ''
}
