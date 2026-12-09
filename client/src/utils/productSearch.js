export function skuMatchRank(sku, normalizedQuery) {
  const value = (sku || '').toLowerCase()
  if (value === normalizedQuery) return 2
  return value.includes(normalizedQuery) ? 1 : 0
}

/**
 * Scores a cached product against a search query using tiers aligned with
 * the backend `searchPosProducts` ordering:
 *   tier 4: exact case-sensitive SKU or barcode
 *   tier 3: exact case-insensitive SKU or barcode
 *   tier 2: SKU substring (prefix preferred)
 *   tier 1: exact/prefix/substring name or barcode substring
 */
export function scoreProductMatch(product, fields, rawQuery, normalizedQuery) {
  if (!product || product.is_active === false || !fields || !normalizedQuery) return null
  const rawSku = fields.rawSku || String(product.sku || '').trim()
  const rawBarcode = fields.rawBarcode || String(product.barcode || '').trim()
  const { sku, barcode, name } = fields

  const isExactCaseSensitive = rawSku === rawQuery || (rawBarcode !== '' && rawBarcode === rawQuery)
  const isExactCaseInsensitive = sku === normalizedQuery || (barcode !== '' && barcode === normalizedQuery)

  let tier = 0
  let subScore = 0

  if (isExactCaseSensitive) {
    tier = 4
  } else if (isExactCaseInsensitive) {
    tier = 3
  } else if (sku.includes(normalizedQuery)) {
    tier = 2
    subScore = sku.startsWith(normalizedQuery) ? 1 : 0
  } else if (name === normalizedQuery) {
    tier = 1
    subScore = 4
  } else if (name.startsWith(normalizedQuery)) {
    tier = 1
    subScore = 3
  } else if (name.includes(normalizedQuery)) {
    tier = 1
    subScore = 2
  } else if (barcode.startsWith(normalizedQuery)) {
    tier = 1
    subScore = 1
  } else if (barcode.includes(normalizedQuery)) {
    tier = 1
    subScore = 0
  }

  if (tier === 0) return null
  return { product, tier, subScore }
}

export function compareProductMatches(a, b) {
  return (
    b.tier - a.tier ||
    b.subScore - a.subScore ||
    String(a.product.name || '').localeCompare(String(b.product.name || '')) ||
    String(a.product.id || '').localeCompare(String(b.product.id || ''))
  )
}
