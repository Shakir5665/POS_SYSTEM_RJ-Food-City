import { useEffect, useState } from 'react'
import { SEARCH_DELAY_MS } from './useSearchTerm'
import { productsService } from '../services/products'

// The catalog owns shared pending requests; cancelling a subscriber must not cancel Enter.
// Also supports a legacy React state-setter callback (e.g. PurchasesPage product picker).
export function useProductSearch(
  search,
  catalogOrSetter,
  categoryId = null,
  { verifyExactCodeWithServer = false } = {}
) {
  const query = search.trim()
  const normalizedQuery = query.toLowerCase()
  const isCatalog = Boolean(catalogOrSetter && typeof catalogOrSetter.search === 'function')
  const localExactProduct = isCatalog && normalizedQuery
    ? (catalogOrSetter.sku?.get(normalizedQuery) || catalogOrSetter.normalizedBarcode?.get(normalizedQuery))
    : null
  const matchesCategory = !categoryId || localExactProduct?.category_id === categoryId
  const hasServerVerifiedQuery = isCatalog && typeof catalogOrSetter.hasFreshQuery === 'function'
    ? catalogOrSetter.hasFreshQuery(query, categoryId)
    : false
  const hasFreshExactCode = Boolean(
    isCatalog &&
    localExactProduct &&
    matchesCategory &&
    catalogOrSetter.canAddFromCache(localExactProduct.id) &&
    (!verifyExactCodeWithServer || hasServerVerifiedQuery)
  )
  const searchKey = query ? `${categoryId || 'all'}:${query}` : ''
  const [resolvedKey, setResolvedKey] = useState(null)

  useEffect(() => {
    if (isCatalog) {
      catalogOrSetter.cancelObsoleteManualSearch?.(query, categoryId)
    }
    if (!query) {
      setResolvedKey((prev) => (prev === null ? prev : null))
      return
    }
    if (hasFreshExactCode) {
      if (!catalogOrSetter.isStockFresh(localExactProduct.id)) {
        catalogOrSetter.revalidateInBackground(localExactProduct.id)
      }
      return
    }
    let cancelled = false
    const controller = isCatalog ? null : new AbortController()
    const timeout = setTimeout(async () => {
      try {
        if (isCatalog) {
          await catalogOrSetter.search(query, { category_id: categoryId, priority: 'manual' })
        } else if (typeof catalogOrSetter === 'function') {
          const res = await productsService.list({ search: query, per_page: 50, is_active: true }, controller.signal)
          const matches = res.data?.data || []
          if (!controller.signal.aborted && matches.length) {
            catalogOrSetter((previous) => {
              const ids = new Set(previous.map((product) => product.id))
              const additions = matches.filter((product) => !ids.has(product.id))
              return additions.length ? [...previous, ...additions] : previous
            })
          }
        }
      } catch {
        /* Keep local matches available on lookup failure. */
      } finally {
        if (!cancelled && (!controller || !controller.signal.aborted)) {
          setResolvedKey(searchKey)
        }
      }
    }, SEARCH_DELAY_MS)
    return () => {
      cancelled = true
      controller?.abort()
      clearTimeout(timeout)
    }
  }, [query, searchKey, isCatalog, catalogOrSetter, categoryId, hasFreshExactCode, localExactProduct])

  return Boolean(query) && resolvedKey !== searchKey && !hasFreshExactCode
}
