import { useEffect, useState } from 'react'
import { SEARCH_DELAY_MS } from './useSearchTerm'
import { productsService } from '../services/products'

// Complete the local picker with catalog matches beyond the initially loaded page.
export function useProductSearch(search, setProducts) {
  const query = search.trim()
  const [resolvedQuery, setResolvedQuery] = useState(null)
  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    setResolvedQuery(null)
    const timeout = setTimeout(async () => {
      try {
        const res = await productsService.list({ search: query, per_page: 50, is_active: true }, controller.signal)
        const matches = res.data?.data || []
        if (!controller.signal.aborted && matches.length) {
          setProducts(previous => {
            const ids = new Set(previous.map(product => product.id))
            const additions = matches.filter(product => !ids.has(product.id))
            return additions.length ? [...previous, ...additions] : previous
          })
        }
      } catch {
        // Keep local product search available offline.
      } finally {
        if (!controller.signal.aborted) setResolvedQuery(query)
      }
    }, SEARCH_DELAY_MS)
    return () => {
      controller.abort()
      clearTimeout(timeout)
    }
  }, [query, setProducts])
  return Boolean(query) && resolvedQuery !== query
}
