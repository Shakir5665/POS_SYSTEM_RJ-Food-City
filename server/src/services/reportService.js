const { Prisma } = require('@prisma/client')
const prisma = require('../utils/prismaClient')

const BUSINESS_TIME_ZONE_OFFSET_MINUTES = 330
const BUSINESS_TIME_ZONE_OFFSET_MS = BUSINESS_TIME_ZONE_OFFSET_MINUTES * 60 * 1000

function getBusinessDateParts(value = new Date()) {
  const shifted = new Date(new Date(value).getTime() + BUSINESS_TIME_ZONE_OFFSET_MS)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  }
}

function makeBusinessDateBoundary({ year, month, day }, isEnd = false) {
  const hour = isEnd ? 23 : 0
  const minute = isEnd ? 59 : 0
  const second = isEnd ? 59 : 0
  const millisecond = isEnd ? 999 : 0
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond) - BUSINESS_TIME_ZONE_OFFSET_MS)
}

function parseDateBoundary(dateStr, isEnd = false) {
  if (!dateStr) return null
  const str = dateStr instanceof Date ? null : String(dateStr).trim()
  const dateOnly = str?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const parsed = dateStr instanceof Date ? dateStr : (dateOnly ? null : new Date(str))
  const parts = dateOnly
    ? { year: Number(dateOnly[1]), month: Number(dateOnly[2]), day: Number(dateOnly[3]) }
    : getBusinessDateParts(parsed)
  return makeBusinessDateBoundary(parts, isEnd)
}

function dateRange(start_date, end_date) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const start = parseDateBoundary(start_date, false) || makeBusinessDateBoundary(getBusinessDateParts(thirtyDaysAgo))
  const end = parseDateBoundary(end_date, true) || new Date()
  return { gte: start, lte: end }
}

function readJsonRows(value) {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function getSalesSummary({ start_date, end_date, is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)
  const where = {
    payment_status: { not: 'REFUNDED' },
    OR: [
      { sale_date: range },
      { sale_date: null, created_at: range },
    ],
  }
  if (is_legacy_import !== undefined) {
    where.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const returnsWhere = {
    return_date: range,
    refund_status: 'COMPLETED',
  }
  if (is_legacy_import !== undefined) {
    returnsWhere.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const [result, returnsAgg, itemDiscounts] = await Promise.all([
    prisma.sale.aggregate({
      where,
      _sum: { total_amount: true, amount_paid: true, balance_due: true, discount_amount: true, tax_amount: true },
      _count: { id: true },
      _avg: { total_amount: true },
    }),
    prisma.salesReturn.aggregate({
      where: returnsWhere,
      _sum: { refund_amount: true },
      _count: { id: true },
    }),
    prisma.saleItem.aggregate({
      where: { sale: where },
      _sum: { discount: true, predefined_discount_amount: true },
    }),
  ])

  const grossSales = parseFloat(result._sum.total_amount || 0)
  const salesReturns = parseFloat(returnsAgg._sum.refund_amount || 0)
  const netSales = parseFloat((grossSales - salesReturns).toFixed(2))
  const cartDiscount = parseFloat(result._sum.discount_amount || 0)
  const lineDiscount = parseFloat(itemDiscounts._sum.discount || 0)
  const predefinedDiscount = parseFloat(itemDiscounts._sum.predefined_discount_amount || 0)
  const totalDiscount = parseFloat((cartDiscount + lineDiscount + predefinedDiscount).toFixed(2))

  return {
    gross_sales: grossSales,
    sales_returns: salesReturns,
    sales_return_count: returnsAgg._count.id,
    net_sales: netSales,
    total_revenue: grossSales,
    total_collected: parseFloat(result._sum.amount_paid || 0),
    total_credit: parseFloat(result._sum.balance_due || 0),
    transaction_count: result._count.id,
    average_sale: parseFloat(result._avg.total_amount || 0),
    total_discount: totalDiscount,
    cart_discount: cartDiscount,
    product_discount: parseFloat((lineDiscount + predefinedDiscount).toFixed(2)),
    total_tax: parseFloat(result._sum.tax_amount || 0),
  }
}

async function getPurchasesSummary({ start_date, end_date, is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)
  const where = {
    status: { not: 'CANCELLED' },
    OR: [
      { purchase_date: range },
      { purchase_date: null, created_at: range },
    ],
  }
  if (is_legacy_import !== undefined) {
    where.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const returnsWhere = {
    return_date: range,
  }
  if (is_legacy_import !== undefined) {
    returnsWhere.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const [result, returnsAgg] = await Promise.all([
    prisma.purchase.aggregate({
      where,
      _sum: { total_amount: true, amount_paid: true, balance_due: true },
      _count: { id: true },
    }),
    prisma.purchaseReturn.aggregate({
      where: returnsWhere,
      _sum: { total_amount: true },
      _count: { id: true },
    }),
  ])

  const grossPurchases = parseFloat(result._sum.total_amount || 0)
  const purchaseReturns = parseFloat(returnsAgg._sum.total_amount || 0)
  const netPurchases = parseFloat((grossPurchases - purchaseReturns).toFixed(2))
  const orderCount = result._count.id
  const returnCount = returnsAgg._count.id

  return {
    gross_purchases: grossPurchases,
    total_paid: parseFloat(result._sum.amount_paid || 0),
    total_due: parseFloat(result._sum.balance_due || 0),
    purchase_returns: purchaseReturns,
    purchase_return_count: returnCount,
    return_count: returnCount,
    net_purchases: netPurchases,
    purchase_count: orderCount,
    order_count: orderCount,
    average_order: orderCount > 0 ? parseFloat((grossPurchases / orderCount).toFixed(2)) : 0,
  }
}

async function getSalesReturnsReport({ start_date, end_date, is_legacy_import, page = 1, per_page = 20, export_all = false } = {}) {
  const range = dateRange(start_date, end_date)
  const where = {
    return_date: range,
    refund_status: 'COMPLETED',
  }
  if (is_legacy_import !== undefined) {
    where.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const shouldExportAll = export_all === true || export_all === 'true'
  const safePage = Math.max(1, parseInt(page, 10) || 1)
  const safePerPage = Math.min(100, Math.max(1, parseInt(per_page, 10) || 20))
  const skip = (safePage - 1) * safePerPage
  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty
  const [aggregates, returns] = await Promise.all([
    prisma.$queryRaw`
      WITH matched_returns AS MATERIALIZED (
        SELECT id, reason, refund_method, refund_amount, return_date
        FROM "SalesReturn"
        WHERE return_date >= ${range.gte} AND return_date <= ${range.lte}
          AND refund_status = 'COMPLETED' ${legacyFilter}
      ),
      totals AS (
        SELECT COALESCE(SUM(refund_amount), 0) AS total_amount, COUNT(*)::int AS total_count
        FROM matched_returns
      ),
      item_totals AS (
        SELECT COALESCE(SUM(i.quantity), 0)::numeric AS quantity
        FROM "SalesReturnItem" i JOIN matched_returns r ON r.id = i.sales_return_id
      ),
      reason_totals AS (
        SELECT COALESCE(json_agg(json_build_object('reason', x.reason, 'amount', x.amount) ORDER BY x.reason), '[]'::json) AS rows
        FROM (
          SELECT COALESCE(reason, 'Unspecified') AS reason,
            ROUND(COALESCE(SUM(refund_amount), 0)::numeric, 2)::float AS amount
          FROM matched_returns GROUP BY COALESCE(reason, 'Unspecified')
        ) x
      ),
      method_totals AS (
        SELECT COALESCE(json_agg(json_build_object('method', x.method, 'amount', x.amount) ORDER BY x.method), '[]'::json) AS rows
        FROM (
          SELECT COALESCE(refund_method::text, 'CASH') AS method,
            ROUND(COALESCE(SUM(refund_amount), 0)::numeric, 2)::float AS amount
          FROM matched_returns GROUP BY COALESCE(refund_method::text, 'CASH')
        ) x
      ),
      day_totals AS (
        SELECT COALESCE(json_agg(json_build_object('label', x.label, 'value', x.value) ORDER BY x.label), '[]'::json) AS rows
        FROM (
          SELECT TO_CHAR(return_date::date, 'YYYY-MM-DD') AS label,
            ROUND(COALESCE(SUM(refund_amount), 0)::numeric, 2)::float AS value
          FROM matched_returns GROUP BY return_date::date
        ) x
      )
      SELECT totals.total_amount, totals.total_count, item_totals.quantity,
        reason_totals.rows AS by_reason, method_totals.rows AS by_method, day_totals.rows AS by_day
      FROM totals CROSS JOIN item_totals CROSS JOIN reason_totals CROSS JOIN method_totals CROSS JOIN day_totals
    `,
    prisma.salesReturn.findMany({
      where,
      select: {
        id: true, return_number: true, return_date: true, created_at: true, reason: true,
        refund_status: true, refund_method: true, refund_amount: true,
        customer: { select: { id: true, name: true, phone: true } },
        sale: { select: { id: true, transaction_id: true } },
      },
      orderBy: [{ return_date: 'asc' }, { id: 'asc' }],
      ...(shouldExportAll ? {} : { skip, take: safePerPage }),
    }),
  ])

  const aggregate = aggregates[0]
  const finalTotalRefund = parseFloat(aggregate.total_amount || 0)
  const totalReturns = aggregate.total_count
  const pagination = {
    page: shouldExportAll ? 1 : safePage,
    per_page: shouldExportAll ? totalReturns : safePerPage,
    total: totalReturns,
    total_pages: shouldExportAll ? (totalReturns ? 1 : 0) : Math.ceil(totalReturns / safePerPage),
  }

  return {
    total_refund_amount: finalTotalRefund,
    total_refunded: finalTotalRefund,
    total_returns_count: totalReturns,
    count: totalReturns,
    total_items_returned: parseFloat(aggregate.quantity || 0),
    by_reason: readJsonRows(aggregate.by_reason).map((row) => ({ reason: row.reason, amount: parseFloat(row.amount || 0) })),
    by_refund_method: readJsonRows(aggregate.by_method).map((row) => ({ method: row.method, amount: parseFloat(row.amount || 0) })),
    by_day: readJsonRows(aggregate.by_day).map((row) => ({ label: row.label, value: parseFloat(row.value || 0) })),
    returns: returns.map((r) => ({
      ...r,
      total_refund_amount: parseFloat(r.refund_amount || 0),
      refund_amount: parseFloat(r.refund_amount || 0),
    })),
    ...pagination,
  }
}

async function getPurchaseReturnsReport({ start_date, end_date, is_legacy_import, page = 1, per_page = 20, export_all = false } = {}) {
  const range = dateRange(start_date, end_date)
  const where = {
    return_date: range,
  }
  if (is_legacy_import !== undefined) {
    where.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const shouldExportAll = export_all === true || export_all === 'true'
  const safePage = Math.max(1, parseInt(page, 10) || 1)
  const safePerPage = Math.min(100, Math.max(1, parseInt(per_page, 10) || 20))
  const skip = (safePage - 1) * safePerPage
  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty
  const [aggregates, returns] = await Promise.all([
    prisma.$queryRaw`
      WITH matched_returns AS MATERIALIZED (
        SELECT id, reason, settlement_status, total_amount, return_date
        FROM "PurchaseReturn"
        WHERE return_date >= ${range.gte} AND return_date <= ${range.lte} ${legacyFilter}
      ),
      totals AS (
        SELECT COALESCE(SUM(total_amount), 0) AS total_amount, COUNT(*)::int AS total_count
        FROM matched_returns
      ),
      item_totals AS (
        SELECT COALESCE(SUM(i.quantity), 0)::numeric AS quantity
        FROM "PurchaseReturnItem" i JOIN matched_returns r ON r.id = i.purchase_return_id
      ),
      reason_totals AS (
        SELECT COALESCE(json_agg(json_build_object('reason', x.reason, 'amount', x.amount) ORDER BY x.reason), '[]'::json) AS rows
        FROM (
          SELECT COALESCE(reason, 'Unspecified') AS reason,
            ROUND(COALESCE(SUM(total_amount), 0)::numeric, 2)::float AS amount
          FROM matched_returns GROUP BY COALESCE(reason, 'Unspecified')
        ) x
      ),
      status_totals AS (
        SELECT COALESCE(json_agg(json_build_object('status', x.status, 'amount', x.amount) ORDER BY x.status), '[]'::json) AS rows
        FROM (
          SELECT COALESCE(settlement_status, 'PENDING') AS status,
            ROUND(COALESCE(SUM(total_amount), 0)::numeric, 2)::float AS amount
          FROM matched_returns GROUP BY COALESCE(settlement_status, 'PENDING')
        ) x
      ),
      day_totals AS (
        SELECT COALESCE(json_agg(json_build_object('label', x.label, 'value', x.value) ORDER BY x.label), '[]'::json) AS rows
        FROM (
          SELECT TO_CHAR(return_date::date, 'YYYY-MM-DD') AS label,
            ROUND(COALESCE(SUM(total_amount), 0)::numeric, 2)::float AS value
          FROM matched_returns GROUP BY return_date::date
        ) x
      )
      SELECT totals.total_amount, totals.total_count, item_totals.quantity,
        reason_totals.rows AS by_reason, status_totals.rows AS by_status, day_totals.rows AS by_day
      FROM totals CROSS JOIN item_totals CROSS JOIN reason_totals CROSS JOIN status_totals CROSS JOIN day_totals
    `,
    prisma.purchaseReturn.findMany({
      where,
      select: {
        id: true, return_number: true, return_date: true, created_at: true, reason: true,
        settlement_status: true, total_amount: true,
        supplier: { select: { id: true, name: true } },
        purchase: { select: { id: true, purchase_number: true } },
        user: { select: { id: true, full_name: true } },
      },
      orderBy: [{ return_date: 'asc' }, { id: 'asc' }],
      ...(shouldExportAll ? {} : { skip, take: safePerPage }),
    }),
  ])

  const aggregate = aggregates[0]
  const finalTotalReturn = parseFloat(aggregate.total_amount || 0)
  const totalReturns = aggregate.total_count
  const pagination = {
    page: shouldExportAll ? 1 : safePage,
    per_page: shouldExportAll ? totalReturns : safePerPage,
    total: totalReturns,
    total_pages: shouldExportAll ? (totalReturns ? 1 : 0) : Math.ceil(totalReturns / safePerPage),
  }

  return {
    total_return_amount: finalTotalReturn,
    total_returned: finalTotalReturn,
    total_returns_count: totalReturns,
    count: totalReturns,
    total_items_returned: parseFloat(aggregate.quantity || 0),
    by_reason: readJsonRows(aggregate.by_reason).map((row) => ({ reason: row.reason, amount: parseFloat(row.amount || 0) })),
    by_settlement_status: readJsonRows(aggregate.by_status).map((row) => ({ status: row.status, amount: parseFloat(row.amount || 0) })),
    by_day: readJsonRows(aggregate.by_day).map((row) => ({ label: row.label, value: parseFloat(row.value || 0) })),
    returns: returns.map((r) => ({
      ...r,
      total_amount: parseFloat(r.total_amount || 0),
      return_value: parseFloat(r.total_amount || 0),
    })),
    ...pagination,
  }
}

async function getSalesByDay({ start_date, end_date, is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)
  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND s.is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty

  // Sale timestamps are stored as UTC values. Add the configured business offset
  // in PostgreSQL before grouping so no matching sale rows need to cross the wire.
  const results = await prisma.$queryRaw`
    SELECT
      TO_CHAR((COALESCE(s.sale_date, s.created_at) + INTERVAL '5 hours 30 minutes')::date, 'YYYY-MM-DD') AS label,
      ROUND(COALESCE(SUM(s.total_amount), 0)::numeric, 2)::float AS value,
      COUNT(*)::int AS transactions
    FROM "Sale" s
    WHERE COALESCE(s.sale_date, s.created_at) >= ${range.gte}
      AND COALESCE(s.sale_date, s.created_at) <= ${range.lte}
      AND s.payment_status != 'REFUNDED'
      AND s.is_cancelled = false
      ${legacyFilter}
    GROUP BY (COALESCE(s.sale_date, s.created_at) + INTERVAL '5 hours 30 minutes')::date
    ORDER BY (COALESCE(s.sale_date, s.created_at) + INTERVAL '5 hours 30 minutes')::date ASC
  `

  return results.map((row) => ({
    label: row.label,
    value: parseFloat(row.value || 0),
    transactions: row.transactions,
  }))
}

async function getTopProducts({ start_date, end_date, limit = 10, by = 'revenue', is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)
  const lim = parseInt(limit) || 10
  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND s.is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty

  let results
  if (by === 'quantity') {
    results = await prisma.$queryRaw`
      SELECT p.id, p.name, p.sku,
        ROUND(SUM(si.quantity)::numeric, 3)::float as total_quantity,
        SUM(si.total)::float as total_revenue
      FROM "SaleItem" si
      JOIN "Product" p ON p.id = si.product_id
      JOIN "Sale" s ON s.id = si.sale_id
      WHERE COALESCE(s.sale_date, s.created_at) >= ${range.gte}
        AND COALESCE(s.sale_date, s.created_at) <= ${range.lte}
        AND s.payment_status = 'COMPLETED'
        ${legacyFilter}
      GROUP BY p.id, p.name, p.sku
      ORDER BY total_quantity DESC
      LIMIT ${lim}
    `
  } else {
    results = await prisma.$queryRaw`
      SELECT p.id, p.name, p.sku,
        ROUND(SUM(si.quantity)::numeric, 3)::float as total_quantity,
        SUM(si.total)::float as total_revenue
      FROM "SaleItem" si
      JOIN "Product" p ON p.id = si.product_id
      JOIN "Sale" s ON s.id = si.sale_id
      WHERE COALESCE(s.sale_date, s.created_at) >= ${range.gte}
        AND COALESCE(s.sale_date, s.created_at) <= ${range.lte}
        AND s.payment_status = 'COMPLETED'
        ${legacyFilter}
      GROUP BY p.id, p.name, p.sku
      ORDER BY total_revenue DESC
      LIMIT ${lim}
    `
  }
  return results.map((r) => ({
    id: r.id,
    label: r.name,
    sku: r.sku,
    value: parseFloat(r.total_revenue || 0),
    quantity: r.total_quantity,
  }))
}

async function getCategoryPerformance({ start_date, end_date, is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)
  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND s.is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty

  const results = await prisma.$queryRaw`
    SELECT
      c.id,
      COALESCE(c.name, 'Uncategorized') as label,
      ROUND(SUM(si.quantity)::numeric, 3)::float as total_quantity,
      SUM(si.total)::float as value
    FROM "SaleItem" si
    JOIN "Product" p ON p.id = si.product_id
    LEFT JOIN "Category" c ON c.id = p.category_id
    JOIN "Sale" s ON s.id = si.sale_id
    WHERE COALESCE(s.sale_date, s.created_at) >= ${range.gte}
      AND COALESCE(s.sale_date, s.created_at) <= ${range.lte}
      AND s.payment_status = 'COMPLETED'
      ${legacyFilter}
    GROUP BY c.id, c.name
    ORDER BY value DESC
  `
  return results.map((r) => ({ id: r.id, label: r.label, value: parseFloat(r.value || 0), quantity: r.total_quantity }))
}

async function getCashierPerformance({ start_date, end_date, is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)
  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND s.is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty

  const results = await prisma.$queryRaw`
    SELECT
      u.id,
      u.full_name as label,
      u.username,
      COUNT(s.id)::int as transactions,
      SUM(s.total_amount)::float as value
    FROM "Sale" s
    JOIN "User" u ON u.id = s.user_id
    WHERE COALESCE(s.sale_date, s.created_at) >= ${range.gte}
      AND COALESCE(s.sale_date, s.created_at) <= ${range.lte}
      AND s.payment_status != 'REFUNDED'
      AND s.is_cancelled = false
      ${legacyFilter}
    GROUP BY u.id, u.full_name, u.username
    ORDER BY value DESC
  `
  return results.map((r) => ({
    id: r.id,
    name: r.label,
    label: r.label,
    username: r.username,
    total_revenue: parseFloat(r.value || 0),
    value: parseFloat(r.value || 0),
    transactions: r.transactions,
    transaction_count: r.transactions,
    count: r.transactions,
  }))
}

async function getInventoryStatus() {
  const [totalProducts, totalLowStock, totalOutOfStock, lowStockItems, outOfStockItems] = await Promise.all([
    prisma.product.count({ where: { is_active: true } }),
    prisma.$queryRaw`SELECT COUNT(*)::int as cnt FROM "Product" WHERE is_active = true AND quantity <= low_stock_threshold`,
    prisma.$queryRaw`SELECT COUNT(*)::int as cnt FROM "Product" WHERE is_active = true AND quantity = 0`,
    prisma.$queryRaw`
      SELECT id, name, sku, quantity, low_stock_threshold
      FROM "Product"
      WHERE is_active = true AND quantity <= low_stock_threshold
      ORDER BY quantity ASC
      LIMIT 20
    `,
    prisma.$queryRaw`
      SELECT id, name, sku, quantity
      FROM "Product"
      WHERE is_active = true AND quantity = 0
      ORDER BY name ASC
      LIMIT 20
    `,
  ])

  return {
    total_products: totalProducts,
    low_stock_count: totalLowStock[0].cnt,
    out_of_stock_count: totalOutOfStock[0].cnt,
    low_stock: lowStockItems,
    out_of_stock: outOfStockItems,
  }
}

async function getProfitReport({ start_date, end_date, is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)
  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND s.is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty

  const results = await prisma.$queryRaw`
    SELECT
      p.id,
      p.name,
      p.sku,
      p.cost_price,
      SUM(si.total)::float as revenue,
      SUM(COALESCE(NULLIF(si.line_cost, 0), si.quantity * COALESCE(p.cost_price, 0)))::float as cost,
      SUM(si.total - COALESCE(NULLIF(si.line_cost, 0), si.quantity * COALESCE(p.cost_price, 0)))::float as profit,
      BOOL_OR(p.cost_price IS NULL AND (si.line_cost IS NULL OR si.line_cost = 0)) as unrecorded_cost
    FROM "SaleItem" si
    JOIN "Product" p ON p.id = si.product_id
    JOIN "Sale" s ON s.id = si.sale_id
    WHERE COALESCE(s.sale_date, s.created_at) >= ${range.gte}
      AND COALESCE(s.sale_date, s.created_at) <= ${range.lte}
      AND s.payment_status = 'COMPLETED'
      ${legacyFilter}
    GROUP BY p.id, p.name, p.sku, p.cost_price
    ORDER BY profit DESC
  `
  return results.map((r) => {
    const revenue = parseFloat(r.revenue || 0)
    const cost = parseFloat(r.cost || 0)
    const profit = parseFloat(r.profit || 0)
    const hasUnrecordedCost = Boolean(r.unrecorded_cost)
    return {
      id: r.id,
      name: r.name,
      sku: r.sku,
      revenue,
      cost,
      profit,
      margin: hasUnrecordedCost ? null : (revenue > 0 ? (profit / revenue) * 100 : 0),
      unrecorded_cost: hasUnrecordedCost,
    }
  })
}

async function getFinancialStatement({ start_date, end_date, is_legacy_import } = {}) {
  const range = dateRange(start_date, end_date)

  const salesWhere = {
    payment_status: { not: 'REFUNDED' },
    OR: [
      { sale_date: range },
      { sale_date: null, created_at: range },
    ],
  }
  if (is_legacy_import !== undefined) {
    salesWhere.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const legacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND s.is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty

  const expenseWhere = { expense_date: range }
  if (is_legacy_import !== undefined) {
    expenseWhere.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }
  const expenseLegacyFilter = is_legacy_import !== undefined
    ? Prisma.sql`AND e.is_legacy_import = ${is_legacy_import === 'true' || is_legacy_import === true}`
    : Prisma.empty

  const customerDebtWhere = { balance_due: { gt: 0 } }

  const supplierDebtWhere = { status: { not: 'CANCELLED' }, balance_due: { gt: 0 } }

  const salesReturnsWhere = {
    return_date: range,
    refund_status: 'COMPLETED',
  }
  if (is_legacy_import !== undefined) {
    salesReturnsWhere.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const purchaseReturnsWhere = {
    return_date: range,
  }
  if (is_legacy_import !== undefined) {
    purchaseReturnsWhere.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }

  const [salesAgg, itemsAgg, expensesAgg, customerDebtAgg, supplierDebtAgg, expensesByCategory, salesReturnsAgg, purchaseReturnsAgg] = await Promise.all([
    prisma.sale.aggregate({
      where: salesWhere,
      _sum: { total_amount: true, amount_paid: true, balance_due: true },
      _count: { id: true },
    }),
    prisma.$queryRaw`
      SELECT
        COALESCE(SUM(COALESCE(NULLIF(si.line_cost, 0), si.quantity * COALESCE(p.cost_price, 0))), 0)::float as cogs
      FROM "SaleItem" si
      JOIN "Product" p ON p.id = si.product_id
      JOIN "Sale" s ON s.id = si.sale_id
      WHERE COALESCE(s.sale_date, s.created_at) >= ${range.gte}
        AND COALESCE(s.sale_date, s.created_at) <= ${range.lte}
        AND s.payment_status != 'REFUNDED'
        ${legacyFilter}
    `,
    prisma.expense.aggregate({
      where: expenseWhere,
      _sum: { amount: true },
    }),
    prisma.sale.aggregate({
      where: customerDebtWhere,
      _sum: { balance_due: true },
    }),
    prisma.purchase.aggregate({
      where: supplierDebtWhere,
      _sum: { balance_due: true },
    }),
    prisma.$queryRaw`
      SELECT c.name as category, SUM(e.amount)::float as total
      FROM "Expense" e
      JOIN "ExpenseCategory" c ON c.id = e.category_id
      WHERE e.expense_date >= ${range.gte} AND e.expense_date <= ${range.lte}
        ${expenseLegacyFilter}
      GROUP BY c.name
      ORDER BY total DESC
    `,
    prisma.salesReturn.aggregate({
      where: salesReturnsWhere,
      _sum: { refund_amount: true },
      _count: { id: true },
    }),
    prisma.purchaseReturn.aggregate({
      where: purchaseReturnsWhere,
      _sum: { total_amount: true },
      _count: { id: true },
    }),
  ])

  const gross_sales = parseFloat(salesAgg._sum.total_amount || 0)
  const sales_returns = parseFloat(salesReturnsAgg._sum.refund_amount || 0)
  const net_sales = parseFloat((gross_sales - sales_returns).toFixed(2))
  const purchase_returns = parseFloat(purchaseReturnsAgg._sum.total_amount || 0)
  const cash_collected = parseFloat(salesAgg._sum.amount_paid || 0)
  const credit_sales = parseFloat(salesAgg._sum.balance_due || 0)
  const cogs = parseFloat(itemsAgg[0]?.cogs || 0)
  const gross_profit = parseFloat((gross_sales - cogs).toFixed(2))
  const net_gross_profit = parseFloat((net_sales - cogs).toFixed(2))
  const operating_expenses = parseFloat(expensesAgg._sum.amount || 0)
  const net_profit = parseFloat((gross_profit - operating_expenses).toFixed(2))
  const net_profit_margin = gross_sales > 0 ? parseFloat(((net_profit / gross_sales) * 100).toFixed(2)) : 0
  const gross_profit_margin = gross_sales > 0 ? parseFloat(((gross_profit / gross_sales) * 100).toFixed(2)) : 0

  return {
    gross_sales,
    sales_returns,
    net_sales,
    purchase_returns,
    cash_collected,
    credit_sales,
    cogs,
    gross_profit,
    gross_profit_margin,
    net_gross_profit,
    operating_expenses,
    net_profit,
    net_profit_margin,
    total_customer_receivables: parseFloat(customerDebtAgg._sum.balance_due || 0),
    total_supplier_payables: parseFloat(supplierDebtAgg._sum.balance_due || 0),
    expenses_by_category: expensesByCategory.map((c) => ({
      category: c.category,
      amount: parseFloat(c.total || 0),
    })),
  }
}

async function getDashboardFinancialSnapshot(end_date) {
  const businessDay = end_date ? getBusinessDateParts(parseDateBoundary(end_date, false)) : getBusinessDateParts()
  const cutoffDate = `${businessDay.year}-${String(businessDay.month).padStart(2, '0')}-${String(businessDay.day).padStart(2, '0')}`
  const rows = await prisma.$queryRaw`
    SELECT
      (SELECT COALESCE(SUM(balance_due), 0) FROM "Sale" WHERE balance_due > 0) AS customer_receivables,
      (SELECT COALESCE(SUM(balance_due), 0) FROM "Purchase" WHERE status <> 'CANCELLED' AND balance_due > 0) AS supplier_payables,
      summary.gross_sales,
      summary.sales_returns,
      summary.gross_purchases,
      summary.purchase_returns
    FROM (
      SELECT COALESCE(SUM(gross_sales), 0) AS gross_sales,
             COALESCE(SUM(sales_returns), 0) AS sales_returns,
             COALESCE(SUM(gross_purchases), 0) AS gross_purchases,
             COALESCE(SUM(purchase_returns), 0) AS purchase_returns
      FROM "DashboardFinancialSummary"
      WHERE business_date >= DATE '2000-01-01' AND business_date <= ${cutoffDate}::date
    ) AS summary
  `
  const row = rows[0]
  const grossSales = parseFloat(row.gross_sales || 0)
  const salesReturns = parseFloat(row.sales_returns || 0)
  const grossPurchases = parseFloat(row.gross_purchases || 0)
  const purchaseReturns = parseFloat(row.purchase_returns || 0)
  return {
    customer_receivables: parseFloat(row.customer_receivables || 0),
    supplier_payables: parseFloat(row.supplier_payables || 0),
    sales: {
      gross_sales: grossSales,
      total_revenue: grossSales,
      sales_returns: salesReturns,
      net_sales: parseFloat((grossSales - salesReturns).toFixed(2)),
    },
    purchases: {
      gross_purchases: grossPurchases,
      purchase_returns: purchaseReturns,
      net_purchases: parseFloat((grossPurchases - purchaseReturns).toFixed(2)),
    },
  }
}
async function getDashboardSummary({ end_date } = {}) {
  const businessToday = end_date ? getBusinessDateParts(parseDateBoundary(end_date, false)) : getBusinessDateParts()
  const today = makeBusinessDateBoundary(businessToday)
  const todayEnd = makeBusinessDateBoundary(businessToday, true)

  const todaySalesWhere = {
    payment_status: { not: 'REFUNDED' },
    OR: [
      { sale_date: { gte: today, lte: todayEnd } },
      { sale_date: null, created_at: { gte: today, lte: todayEnd } },
    ],
  }

  const allTimeEndDate = end_date || `${businessToday.year}-${String(businessToday.month).padStart(2, '0')}-${String(businessToday.day).padStart(2, '0')}`
  const [todaySales, financialSnapshot] = await Promise.all([
    prisma.sale.aggregate({
      where: todaySalesWhere,
      _sum: { total_amount: true, amount_paid: true, balance_due: true },
      _count: { id: true },
      _avg: { total_amount: true },
    }),
    getDashboardFinancialSnapshot(allTimeEndDate),
  ])

  return {
    today_revenue: parseFloat(todaySales._sum.total_amount || 0),
    today_collections: parseFloat(todaySales._sum.amount_paid || 0),
    today_credit_sales: parseFloat(todaySales._sum.balance_due || 0),
    today_transactions: todaySales._count.id,
    total_customer_receivables: financialSnapshot.customer_receivables,
    total_supplier_payables: financialSnapshot.supplier_payables,
    low_stock_alerts: null,
    today_summary: {
      total_revenue: parseFloat(todaySales._sum.total_amount || 0),
      gross_sales: parseFloat(todaySales._sum.total_amount || 0),
      total_collected: parseFloat(todaySales._sum.amount_paid || 0),
      total_credit: parseFloat(todaySales._sum.balance_due || 0),
      transaction_count: todaySales._count.id,
      average_sale: parseFloat(todaySales._avg.total_amount || 0),
    },
    all_time_sales: financialSnapshot.sales,
    all_time_purchases: financialSnapshot.purchases,
  }
}

async function getDashboardCharts({ start_date, end_date } = {}) {
  const [dailySales, productSales] = await Promise.all([
    getSalesByDay({ start_date, end_date }),
    getTopProducts({ start_date, end_date, limit: 10, by: 'quantity' }),
  ])
  return { daily_sales: dailySales, product_sales: productSales }
}

async function getDashboardOverview({ sections, start_date, end_date } = {}) {
  const requested = new Set(Array.isArray(sections) && sections.length ? sections : ['summary', 'charts', 'inventory'])
  const result = {}
  const jobs = []
  if (requested.has('summary')) {
    jobs.push({ section: 'summary', promise: getDashboardSummary({ end_date }) })
  }
  if (requested.has('charts')) {
    jobs.push({ section: 'charts', promise: getDashboardCharts({ start_date, end_date }) })
  }
  if (requested.has('inventory')) {
    jobs.push({ section: 'inventory', promise: getInventoryStatus() })
  }
  const outcomes = await Promise.allSettled(jobs.map((job) => job.promise))
  const errors = {}
  outcomes.forEach((outcome, index) => {
    const section = jobs[index].section
    if (outcome.status === 'fulfilled') result[section] = outcome.value
    else errors[section] = true
  })
  if (Object.keys(errors).length > 0) result.errors = errors
  if (result.summary && result.inventory) {
    result.summary.low_stock_alerts = result.inventory.low_stock_count
  }
  return result
}

module.exports = {
  getSalesSummary,
  getPurchasesSummary,
  getSalesReturnsReport,
  getPurchaseReturnsReport,
  getSalesByDay,
  getTopProducts,
  getCategoryPerformance,
  getCashierPerformance,
  getInventoryStatus,
  getProfitReport,
  getFinancialStatement,
  getDashboardSummary,
  getDashboardOverview,
}
