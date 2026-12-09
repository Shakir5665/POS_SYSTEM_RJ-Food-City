const { Prisma } = require('@prisma/client')
const prisma = require('../utils/prismaClient')

// Both callers pass equality filters drawn from these Product columns.
const filterColumns = {
  category_id: Prisma.sql`category_id`,
  brand_id: Prisma.sql`brand_id`,
  is_active: Prisma.sql`is_active`,
  quantity: Prisma.sql`quantity`,
}

const POS_PRODUCT_COLUMNS = Prisma.sql`
  id, name, sku, barcode, category_id, unit_category, base_unit,
  pricing_unit, price, usual_price, our_price, wholesale_price,
  cost_price, quantity, low_stock_threshold, image_url, thumbnail_url,
  is_active, updated_at
`

async function listProductPage({ where, search, skip, take, ...rowShape }) {
  const query = search?.trim()
  const orderBy = [{ name: 'asc' }, { id: 'asc' }]
  if (!query) {
    return Promise.all([
      prisma.product.findMany({ where, skip, take, orderBy, ...rowShape }),
      prisma.product.count({ where }),
    ])
  }

  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`
  const filters = Object.entries(where).map(([field, value]) =>
    Prisma.sql`${filterColumns[field]} = ${value}`
  )
  filters.push(Prisma.sql`(sku ILIKE ${pattern} OR name ILIKE ${pattern} OR barcode ILIKE ${pattern})`)

  return prisma.$transaction(async (tx) => {
    // Match once for both the total and the ordered page, even when the page is empty.
    const [{ ids, total }] = await tx.$queryRaw`
      WITH matches AS MATERIALIZED (
        SELECT id, name,
               CASE WHEN lower(sku) = lower(${query}) OR lower(barcode) = lower(${query}) THEN 0
                    WHEN sku ILIKE ${pattern} THEN 1 ELSE 2 END AS rank
        FROM "Product"
        WHERE ${Prisma.join(filters, ' AND ')}
      )
      SELECT count(*)::int AS total,
             ARRAY(SELECT id FROM matches ORDER BY rank, name, id LIMIT ${take} OFFSET ${skip}) AS ids
      FROM matches
    `
    if (!ids.length) return [[], total]
    const rows = await tx.product.findMany({ where: { id: { in: ids } }, ...rowShape })
    const byId = new Map(rows.map(row => [row.id, row]))
    return [ids.map(id => byId.get(id)), total]
  }, { isolationLevel: 'RepeatableRead' })
}

/**
 * Dedicated indexed exact SKU/barcode lookup using unique B-tree indexes
 * (and functional lower() B-tree indexes for case-insensitive fallback),
 * avoiding trigram ILIKE scans and relation joins.
 */
async function findExactPosProduct(code, { category_id = null, field = null } = {}) {
  const query = String(code || '').trim()
  if (!query) return null
  const categoryFilter = category_id
    ? Prisma.sql`AND category_id = ${category_id}`
    : Prisma.empty

  if (field === 'barcode') {
    const [exactBarcode] = await prisma.$queryRaw`
      SELECT ${POS_PRODUCT_COLUMNS}
      FROM "Product"
      WHERE barcode = ${query} AND is_active = true ${categoryFilter}
      LIMIT 1
    `
    return exactBarcode || null
  }

  if (field === 'sku') {
    const [exactSku] = await prisma.$queryRaw`
      SELECT ${POS_PRODUCT_COLUMNS}
      FROM "Product"
      WHERE sku = ${query} AND is_active = true ${categoryFilter}
      LIMIT 1
    `
    if (exactSku) return exactSku
    const [lowerSku] = await prisma.$queryRaw`
      SELECT ${POS_PRODUCT_COLUMNS}
      FROM "Product"
      WHERE lower(sku) = lower(${query}) AND is_active = true ${categoryFilter}
      ORDER BY name, id
      LIMIT 1
    `
    return lowerSku || null
  }

  // Case-sensitive exact B-tree lookup on SKU then barcode.
  const exactRows = await prisma.$queryRaw`
    (
      SELECT ${POS_PRODUCT_COLUMNS}, 0 AS match_priority
      FROM "Product"
      WHERE sku = ${query} AND is_active = true ${categoryFilter}
      LIMIT 1
    )
    UNION ALL
    (
      SELECT ${POS_PRODUCT_COLUMNS}, 1 AS match_priority
      FROM "Product"
      WHERE barcode = ${query} AND is_active = true ${categoryFilter}
      LIMIT 1
    )
    ORDER BY match_priority
    LIMIT 1
  `
  if (exactRows[0]) {
    const { match_priority: _matchPriority, ...row } = exactRows[0]
    return row
  }

  // Case-insensitive exact fallback via functional lower() indexes.
  const lowerRows = await prisma.$queryRaw`
    (
      SELECT ${POS_PRODUCT_COLUMNS}, 0 AS match_priority
      FROM "Product"
      WHERE lower(sku) = lower(${query}) AND is_active = true ${categoryFilter}
      LIMIT 1
    )
    UNION ALL
    (
      SELECT ${POS_PRODUCT_COLUMNS}, 1 AS match_priority
      FROM "Product"
      WHERE barcode IS NOT NULL AND lower(barcode) = lower(${query}) AND is_active = true ${categoryFilter}
      LIMIT 1
    )
    ORDER BY match_priority, name, id
    LIMIT 1
  `
  if (lowerRows[0]) {
    const { match_priority: _matchPriority, ...row } = lowerRows[0]
    return row
  }

  return null
}

async function findPosProductById(id) {
  if (!id) return null
  const [row] = await prisma.$queryRaw`
    SELECT ${POS_PRODUCT_COLUMNS}
    FROM "Product"
    WHERE id = ${id}
    LIMIT 1
  `
  return row || null
}

async function searchPosProducts(search = '', { category_id = null, offset = 0, limit = 100 } = {}) {
  const query = String(search || '').trim()
  const safeOffset = Math.max(0, Math.min(1000000, Number.parseInt(offset, 10) || 0))
  const safeLimit = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 100))
  const categoryFilter = category_id
    ? Prisma.sql`AND category_id = ${category_id}`
    : Prisma.empty

  if (!query) {
    return prisma.$queryRaw`
      SELECT ${POS_PRODUCT_COLUMNS}
      FROM "Product"
      WHERE is_active = true ${categoryFilter}
      ORDER BY name, id
      LIMIT ${safeLimit} OFFSET ${safeOffset}
    `
  }

  // Fast indexed exact-code path on first page before broader substring scan.
  let exactRows = []
  let exactExclusion = Prisma.empty
  if (safeOffset === 0) {
    const exactCandidates = await prisma.$queryRaw`
      (
        SELECT ${POS_PRODUCT_COLUMNS}, 0 AS exact_rank
        FROM "Product"
        WHERE sku = ${query} AND is_active = true ${categoryFilter}
      )
      UNION ALL
      (
        SELECT ${POS_PRODUCT_COLUMNS}, 0 AS exact_rank
        FROM "Product"
        WHERE barcode = ${query} AND is_active = true ${categoryFilter}
      )
      UNION ALL
      (
        SELECT ${POS_PRODUCT_COLUMNS}, 1 AS exact_rank
        FROM "Product"
        WHERE lower(sku) = lower(${query}) AND sku <> ${query} AND is_active = true ${categoryFilter}
      )
      UNION ALL
      (
        SELECT ${POS_PRODUCT_COLUMNS}, 1 AS exact_rank
        FROM "Product"
        WHERE barcode IS NOT NULL AND lower(barcode) = lower(${query}) AND barcode <> ${query} AND is_active = true ${categoryFilter}
      )
      ORDER BY exact_rank, name, id
      LIMIT ${safeLimit}
    `
    const seen = new Set()
    for (const candidate of exactCandidates) {
      if (seen.has(candidate.id)) continue
      seen.add(candidate.id)
      const { exact_rank: _exactRank, ...row } = candidate
      exactRows.push(row)
    }
    if (exactRows.length >= safeLimit) {
      return exactRows.slice(0, safeLimit)
    }
    if (exactRows.length > 0) {
      const exactIds = exactRows.map(row => row.id)
      exactExclusion = Prisma.sql`AND id NOT IN (${Prisma.join(exactIds)})`
    }
  }

  const remainingLimit = safeLimit - exactRows.length
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`
  const prefixPattern = `${query.replace(/[\\%_]/g, '\\$&')}%`

  const partialRows = await prisma.$queryRaw`
    SELECT ${POS_PRODUCT_COLUMNS}
    FROM "Product"
    WHERE is_active = true ${categoryFilter} ${exactExclusion}
      AND (sku ILIKE ${pattern} OR name ILIKE ${pattern} OR barcode ILIKE ${pattern})
    ORDER BY CASE WHEN sku ILIKE ${prefixPattern} THEN 0
                  WHEN sku ILIKE ${pattern} THEN 1
                  WHEN lower(name) = lower(${query}) THEN 2
                  WHEN name ILIKE ${prefixPattern} THEN 3
                  WHEN name ILIKE ${pattern} THEN 4
                  WHEN barcode ILIKE ${prefixPattern} THEN 5
                  ELSE 6 END, name, id
    LIMIT ${remainingLimit} OFFSET ${safeOffset}
  `

  return exactRows.length ? [...exactRows, ...partialRows] : partialRows
}

async function syncPosProducts(sinceIso, { limit = 200 } = {}) {
  const parsed = new Date(sinceIso)
  if (Number.isNaN(parsed.getTime())) {
    return { rows: [], server_time: new Date().toISOString() }
  }
  const safeLimit = Math.max(1, Math.min(500, Number.parseInt(limit, 10) || 200))
  const serverTime = new Date().toISOString()
  const rows = await prisma.$queryRaw`
    SELECT ${POS_PRODUCT_COLUMNS}
    FROM "Product"
    WHERE updated_at > ${parsed}
    ORDER BY updated_at ASC, id ASC
    LIMIT ${safeLimit}
  `
  return { rows, server_time: serverTime }
}

module.exports = {
  listProductPage,
  searchPosProducts,
  findExactPosProduct,
  findPosProductById,
  syncPosProducts,
}
