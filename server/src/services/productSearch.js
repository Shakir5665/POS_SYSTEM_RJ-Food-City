const { Prisma } = require('@prisma/client')
const prisma = require('../utils/prismaClient')

// Both callers pass equality filters drawn from these Product columns.
const filterColumns = {
  category_id: Prisma.sql`category_id`,
  brand_id: Prisma.sql`brand_id`,
  is_active: Prisma.sql`is_active`,
  quantity: Prisma.sql`quantity`,
}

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

module.exports = { listProductPage }
