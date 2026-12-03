export function skuMatchRank(sku, normalizedQuery) {
  const value = (sku || '').toLowerCase()
  if (value === normalizedQuery) return 2
  return value.includes(normalizedQuery) ? 1 : 0
}
