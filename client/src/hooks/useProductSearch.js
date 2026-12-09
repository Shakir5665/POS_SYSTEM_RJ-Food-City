import { useEffect, useState } from 'react'
import { SEARCH_DELAY_MS } from './useSearchTerm'

// The catalog owns shared pending requests; cancelling a subscriber must not cancel Enter.
export function useProductSearch(search, catalog) {
  const query = search.trim()
  const [resolvedQuery, setResolvedQuery] = useState(null)
  useEffect(() => {
    if (!query) return
    let cancelled = false
    setResolvedQuery(null)
    const timeout = setTimeout(async () => {
      try { await catalog.search(query) }
      catch { /* Keep local matches available on lookup failure. */ }
      finally { if (!cancelled) setResolvedQuery(query) }
    }, SEARCH_DELAY_MS)
    return () => { cancelled = true; clearTimeout(timeout) }
  }, [query, catalog])
  return Boolean(query) && resolvedQuery !== query
}
