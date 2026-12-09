import { useEffect, useState } from 'react'
import { SEARCH_DELAY_MS } from './useSearchTerm'

// The catalog owns shared pending requests; cancelling a subscriber must not cancel Enter.
export function useProductSearch(search, catalog, categoryId = null) {
  const query = search.trim()
  const normalizedQuery = query.toLowerCase()
  const localExactProduct = catalog.sku.get(normalizedQuery) || catalog.normalizedBarcode.get(normalizedQuery)
  const hasFreshExactCode = Boolean(localExactProduct && catalog.fresh(localExactProduct.id))
  const [resolvedQuery, setResolvedQuery] = useState(null)
  useEffect(() => {
    catalog.cancelObsoleteManualSearch(query, categoryId)
    if (!query || hasFreshExactCode) return
    let cancelled = false
    setResolvedQuery(null)
    const timeout = setTimeout(async () => {
      try { await catalog.search(query, { category_id: categoryId, priority: 'manual' }) }
      catch { /* Keep local matches available on lookup failure. */ }
      finally { if (!cancelled) setResolvedQuery(query) }
    }, SEARCH_DELAY_MS)
    return () => { cancelled = true; clearTimeout(timeout) }
  }, [query, catalog, categoryId, hasFreshExactCode])
  return Boolean(query) && resolvedQuery !== query && !hasFreshExactCode
}
