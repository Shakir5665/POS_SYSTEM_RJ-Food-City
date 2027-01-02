const prisma = require('../utils/prismaClient')
const { Prisma } = require('@prisma/client')
const { createHash, randomUUID } = require('crypto')
const generateTransactionId = require('../utils/generateTransactionId')
const { Decimal, toMoney, roundMoney, toPesewas } = require('../utils/money')
const { NotFoundError, ValidationError, AppError, ConflictError } = require('../utils/errors')
const { toBaseUnitQuantity, toPricingUnitQuantity, calculateLineGross, calculateLineCost, validateQuantity, isValidUnitForCategory } = require('../utils/uom')
const { verifyTransaction, createRefund } = require('./paystackService')
const { getSettingValue } = require('./settingsService')

function canonicalCheckoutValue(value) {
  if (Array.isArray(value)) return value.map(canonicalCheckoutValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalCheckoutValue(value[key])]))
  }
  return value
}

function checkoutPayloadHash(data, userId) {
  const canonical = canonicalCheckoutValue({
    user_id: userId,
    items: data.items,
    customer_id: data.customer_id || null,
    payment_method: data.payment_method,
    amount_paid: data.amount_paid ?? 0,
    discount_amount: data.discount_amount ?? 0,
    additional_charge: data.additional_charge ?? 0,
    notes: data.notes ?? null,
    reference: data.reference ?? null,
    sale_date: data.sale_date ?? null,
  })
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

function isCheckoutIdempotencyConflict(err) {
  if (err.code !== 'P2002') return false
  const target = Array.isArray(err.meta?.target) ? err.meta.target.join(',') : String(err.meta?.target || '')
  return target.includes('checkout_idempotency_key') || target.includes('Sale_checkout_idempotency_key_key')
}

async function loadExistingCheckout(idempotencyKey, payloadHash, userId) {
  const existing = await prisma.sale.findUnique({
    where: { checkout_idempotency_key: idempotencyKey },
    select: { id: true, user_id: true, checkout_payload_hash: true },
  })
  if (!existing) return null
  if (existing.user_id !== userId || existing.checkout_payload_hash !== payloadHash) {
    const error = new ConflictError('This checkout key belongs to a different cashier or checkout. Contact a manager before retrying.')
    error.code = 'CHECKOUT_IDEMPOTENCY_CONFLICT'
    throw error
  }

  const sale = await getSaleById(existing.id)
  const productIds = [...new Set(sale.sale_items.map((item) => item.product_id))]
  const products = productIds.length
    ? await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, quantity: true, updated_at: true },
    })
    : []
  sale.stock_changes = products.map(({ id, quantity, updated_at }) => ({ product_id: id, quantity, updated_at }))
  return sale
}

async function createSale({ items, customer_id, payment_method, amount_paid, discount_amount = 0, additional_charge = 0, notes, reference, sale_date, idempotency_key, is_legacy_import = false }, userId) {
  const idempotencyKey = String(idempotency_key || randomUUID()).trim()
  const requestHash = checkoutPayloadHash({ items, customer_id, payment_method, amount_paid, discount_amount, additional_charge, notes, reference, sale_date }, userId)
  const priorCheckout = await loadExistingCheckout(idempotencyKey, requestHash, userId)
  if (priorCheckout) return priorCheckout

  if (customer_id) {
    const activeCustomer = await prisma.customer.findFirst({
      where: { id: customer_id, archived_at: null },
      select: { id: true, name: true, phone: true },
    })
    if (!activeCustomer) {
      throw new ValidationError('Selected customer is archived or no longer available', [
        { field: 'customer_id', message: 'Restore this customer before using them in a new sale' },
      ])
    }
  }

  // Step 1: Validate all items exist and have sufficient stock
  const productIds = items.map((i) => i.product_id)
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, is_active: true },
  })

  const productMap = new Map(products.map((p) => [p.id, p]))

  const aggregatedBaseQuantities = new Map()

  for (const item of items) {
    const product = productMap.get(item.product_id)
    if (!product) {
      throw new NotFoundError(`Product ${item.product_id} not found or inactive`)
    }

    const sellingUnit = item.unit || product.pricing_unit || product.base_unit || 'pcs'
    if (!isValidUnitForCategory(product.unit_category, sellingUnit)) {
      throw new ValidationError(`Invalid unit "${sellingUnit}" for product "${product.name}"`)
    }

    validateQuantity(item.quantity, sellingUnit, product.unit_category)

    const baseQuantity = toBaseUnitQuantity(item.quantity, sellingUnit, product.unit_category, product.base_unit)
    const currentAgg = aggregatedBaseQuantities.get(item.product_id) || new Decimal(0)
    aggregatedBaseQuantities.set(item.product_id, currentAgg.plus(baseQuantity))
  }

  for (const [productId, totalRequestedBase] of aggregatedBaseQuantities.entries()) {
    const product = productMap.get(productId)
    const availableStock = new Decimal(product.quantity)

    if (availableStock.lt(totalRequestedBase)) {
      throw new ValidationError('Insufficient stock', [
        {
          field: 'items',
          message: `Insufficient stock for "${product.name}". Available: ${availableStock} ${product.base_unit}, requested: ${totalRequestedBase} ${product.base_unit}`,
        },
      ])
    }
  }

  // Step 2: Calculate totals with exact decimal arithmetic
  const taxRate = toMoney(await getSettingValue('tax_rate', 0))
  let subtotal = toMoney(0)
  const saleItems = items.map((item) => {
    const product = productMap.get(item.product_id)
    const sellingUnit = item.unit || product.pricing_unit || product.base_unit || 'pcs'
    const baseQuantity = toBaseUnitQuantity(item.quantity, sellingUnit, product.unit_category, product.base_unit)
    const costPriceSnapshot = product.cost_price !== null ? toMoney(product.cost_price) : null
    const rawUsual = product.usual_price !== null && product.usual_price !== undefined && Number(product.usual_price) > 0
      ? product.usual_price
      : product.price
    const catalogOur = product.our_price !== null && product.our_price !== undefined && Number(product.our_price) > 0
      ? product.our_price
      : rawUsual
    const hasLineOurOverride = item.our_price !== undefined && item.our_price !== null && item.our_price !== ''
    if (hasLineOurOverride && Number(item.our_price) < 0) {
      throw new ValidationError('Invalid our price', [
        { field: 'items', message: `Our price for "${product.name}" cannot be negative` },
      ])
    }
    // Transaction-only override: used for this sale's snapshots and totals, never written to product.our_price
    const rawOur = hasLineOurOverride ? item.our_price : catalogOur

    const usualPriceSnapshot = toMoney(rawUsual)
    const ourPriceSnapshot = toMoney(rawOur)
    const isWholesale = Boolean(item.is_wholesale)
    const rawWholesale = product.wholesale_price !== null && product.wholesale_price !== undefined
      ? product.wholesale_price
      : 0
    const wholesalePriceSnapshot = toMoney(rawWholesale)

    const predefinedDiscountApplied = isWholesale
      ? false
      : (item.predefined_discount_applied !== undefined
        ? Boolean(item.predefined_discount_applied)
        : true)

    const pricingQty = toPricingUnitQuantity(item.quantity, sellingUnit, product.pricing_unit, product.unit_category)

    let activeSellingPrice
    let predefinedDiscountAmount
    let itemDiscount

    if (isWholesale) {
      activeSellingPrice = wholesalePriceSnapshot
      const wholesaleDiff = usualPriceSnapshot.minus(wholesalePriceSnapshot)
      predefinedDiscountAmount = wholesaleDiff.gt(0)
        ? roundMoney(pricingQty.mul(wholesaleDiff))
        : toMoney(0)
      itemDiscount = toMoney(0)
    } else {
      activeSellingPrice = predefinedDiscountApplied ? ourPriceSnapshot : usualPriceSnapshot
      const unitDiscountDiff = usualPriceSnapshot.minus(ourPriceSnapshot)
      predefinedDiscountAmount = predefinedDiscountApplied && unitDiscountDiff.gt(0)
        ? roundMoney(pricingQty.mul(unitDiscountDiff))
        : toMoney(0)
      itemDiscount = toMoney(item.discount)
    }

    const unitPrice = activeSellingPrice
    const unitCost = toMoney(product.cost_price || 0)

    const lineGross = calculateLineGross(item.quantity, sellingUnit, product.pricing_unit, unitPrice, product.unit_category)
    const lineCost = calculateLineCost(item.quantity, sellingUnit, product.pricing_unit, unitCost, product.unit_category)

    if (itemDiscount.gt(lineGross)) {
      throw new ValidationError('Discount too large', [
        {
          field: 'items',
          message: `Discount on "${product.name}" (${itemDiscount.toFixed(2)}) is more than the line total (${lineGross.toFixed(2)})`,
        },
      ])
    }
    const lineTotal = lineGross.minus(itemDiscount)
    subtotal = subtotal.plus(lineTotal)
    return {
      product_id: item.product_id,
      product_name: product.name,
      product_sku: product.sku,
      unit: sellingUnit,
      quantity: new Decimal(item.quantity),
      base_quantity: baseQuantity,
      base_unit: product.base_unit,
      pricing_unit: product.pricing_unit,
      unit_price: unitPrice,
      unit_cost_snapshot: unitCost,
      cost_price_snapshot: costPriceSnapshot,
      usual_price_snapshot: usualPriceSnapshot,
      our_price_snapshot: ourPriceSnapshot,
      wholesale_price_snapshot: wholesalePriceSnapshot,
      is_wholesale: isWholesale,
      predefined_discount_applied: predefinedDiscountApplied,
      predefined_discount_amount: predefinedDiscountAmount,
      line_cost: lineCost,
      discount: itemDiscount,
      total: lineTotal,
    }
  })

  const discountAmt = toMoney(discount_amount)
  if (discountAmt.lt(0)) {
    throw new ValidationError('Discount cannot be negative', [
      { field: 'discount_amount', message: 'Cart discount cannot be negative' },
    ])
  }
  if (discountAmt.gt(subtotal)) {
    throw new ValidationError('Discount too large', [
      {
        field: 'discount_amount',
        message: `Cart discount (${discountAmt.toFixed(2)}) is more than the subtotal (${subtotal.toFixed(2)})`,
      },
    ])
  }
  const taxableAmount = subtotal.minus(discountAmt)
  // Tax is rounded once, on the taxable amount, half away from zero
  const taxAmount = roundMoney(taxableAmount.mul(taxRate).div(100))
  const additionalCharge = toMoney(additional_charge)
  if (additionalCharge.lt(0) || additionalCharge.gt(toMoney('99999999.99'))) {
    throw new ValidationError('Invalid additional charge', [
      { field: 'additional_charge', message: 'Additional charge must be between 0 and 99999999.99' },
    ])
  }
  const totalAmount = taxableAmount.plus(taxAmount).plus(additionalCharge)

  // Validate payment and compute amount_paid, balance_due, payment_status, change_given
  let amountPaid = toMoney(amount_paid || 0)
  let balanceDue = toMoney(0)
  let changeGiven = toMoney(0)
  let paymentStatus = 'COMPLETED'

  if (payment_method === 'CREDIT') {
    if (!customer_id) {
      throw new ValidationError('Credit sales require a registered customer', [
        { field: 'customer_id', message: 'Credit sales require a registered customer' },
      ])
    }
    if (amountPaid.lt(0)) {
      throw new ValidationError('Amount paid cannot be negative')
    }
    if (amountPaid.gt(totalAmount)) {
      throw new ValidationError('Amount paid cannot exceed total amount for credit sale', [
        { field: 'amount_paid', message: `Amount paid (${amountPaid.toFixed(2)}) cannot exceed sale total (${totalAmount.toFixed(2)})` },
      ])
    }
    balanceDue = totalAmount.minus(amountPaid)
    paymentStatus = balanceDue.eq(0) ? 'COMPLETED' : (amountPaid.gt(0) ? 'PARTIALLY_PAID' : 'PENDING')
    changeGiven = toMoney(0)
  } else if (payment_method === 'CASH') {
    if (amountPaid.lt(totalAmount)) {
      if (!customer_id) {
        throw new ValidationError('Credit sales require a registered customer', [
          { field: 'amount_paid', message: 'Amount paid is less than total. Partial payments or credit sales require a registered customer.' },
        ])
      }
      // Partial cash payment for registered customer
      balanceDue = totalAmount.minus(amountPaid)
      paymentStatus = amountPaid.gt(0) ? 'PARTIALLY_PAID' : 'PENDING'
      changeGiven = toMoney(0)
    } else {
      balanceDue = toMoney(0)
      paymentStatus = 'COMPLETED'
      changeGiven = amountPaid.minus(totalAmount)
    }
  } else if (payment_method === 'CARD' && !reference) {
    // In-person card terminal payment entered by the cashier. Paystack card
    // transactions include a reference and continue through the verified path below.
    if (!amountPaid.eq(totalAmount)) {
      throw new ValidationError('Card payment must match the sale total', [
        { field: 'amount_paid', message: `Card payment (${amountPaid.toFixed(2)}) must match sale total (${totalAmount.toFixed(2)})` },
      ])
    }
    balanceDue = toMoney(0)
    paymentStatus = 'COMPLETED'
    changeGiven = toMoney(0)
  } else {
    // Paystack CARD or MOBILE_MONEY — verify before proceeding
    if (!reference) {
      throw new ValidationError('Payment reference required', [
        { field: 'reference', message: 'A Paystack reference is required for card/mobile money payments' },
      ])
    }

    // A successful Paystack reference may only pay for one sale
    const existingPayment = await prisma.payment.findFirst({ where: { reference } })
    if (existingPayment) {
      throw new ValidationError('Payment reference already used', [
        { field: 'reference', message: 'This Paystack reference has already been used for another sale' },
      ])
    }

    const paystackData = await verifyTransaction(reference)

    if (paystackData.status !== 'success') {
      throw new ValidationError('Payment not successful', [
        { field: 'reference', message: `Paystack payment status is "${paystackData.status}". Only successful payments are accepted.` },
      ])
    }

    // Paystack reports whole pesewas, so the amounts must match exactly
    if (paystackData.amount !== toPesewas(totalAmount)) {
      const paid = toMoney(paystackData.amount).div(100)
      const currencySymbol = await getSettingValue('currency_symbol', 'LKR')
      throw new ValidationError('Payment amount mismatch', [
        { field: 'amount_paid', message: `Paystack amount (${currencySymbol} ${paid.toFixed(2)}) does not match sale total (${currencySymbol} ${totalAmount.toFixed(2)})` },
      ])
    }

    balanceDue = toMoney(0)
    paymentStatus = 'COMPLETED'
    changeGiven = toMoney(0)
  }

  // Loyalty points (1 point per LKR 10 by default). Stored on the sale so a
  // refund reverses exactly what was earned, even if the rate changes later.
  let pointsEarned = 0
  if (customer_id) {
    const loyaltyRate = toMoney(await getSettingValue('loyalty_points_rate', 10))
    if (loyaltyRate.gt(0)) pointsEarned = totalAmount.div(loyaltyRate).floor().toNumber()
  }

  // Step 3–6: Execute in a single DB transaction, retried with a fresh
  // transaction ID if a concurrent sale claimed the same one
  let checkoutResult
  try {
    checkoutResult = await withUniqueTransactionId((transaction_id) => prisma.$transaction(async (tx) => {
    // Create Sale
    const newSale = await tx.sale.create({
      data: {
        transaction_id,
        checkout_idempotency_key: idempotencyKey,
        checkout_payload_hash: requestHash,
        user_id: userId,
        customer_id: customer_id || null,
        sale_date: sale_date ? new Date(sale_date) : null,
        is_legacy_import: Boolean(is_legacy_import),
        subtotal,
        discount_amount: discountAmt,
        additional_charge: additionalCharge,
        tax_amount: taxAmount,
        total_amount: totalAmount,
        amount_paid: amountPaid,
        balance_due: balanceDue,
        payment_method,
        payment_status: paymentStatus,
        loyalty_points_earned: pointsEarned,
        notes: notes || null,
      },
      include: {
        user: { select: { id: true, username: true, full_name: true } },
        customer: { select: { id: true, name: true, phone: true } },
      },
    })

    // Create SaleItems
    const createdSaleItems = await tx.saleItem.createManyAndReturn({
      data: saleItems.map((si) => ({
        sale_id: newSale.id,
        product_id: si.product_id,
        product_name: si.product_name,
        product_sku: si.product_sku,
        unit: si.unit,
        quantity: si.quantity,
        base_quantity: si.base_quantity,
        base_unit: si.base_unit,
        pricing_unit: si.pricing_unit,
        unit_price: si.unit_price,
        unit_cost_snapshot: si.unit_cost_snapshot,
        cost_price_snapshot: si.cost_price_snapshot,
        usual_price_snapshot: si.usual_price_snapshot,
        our_price_snapshot: si.our_price_snapshot,
        wholesale_price_snapshot: si.wholesale_price_snapshot,
        is_wholesale: si.is_wholesale,
        predefined_discount_applied: si.predefined_discount_applied,
        predefined_discount_amount: si.predefined_discount_amount,
        line_cost: si.line_cost,
        discount: si.discount,
        total: si.total,
      })),
    })

    // Create Payment
    const createdPayment = await tx.payment.create({
      data: {
        sale_id: newSale.id,
        method: payment_method,
        amount_paid: amountPaid,
        change_given: changeGiven,
        reference: reference || null,
      },
    })

    // Link the Paystack charge recorded by the charge.success webhook, if it arrived first
    if (reference) {
      await tx.paystackPayment.updateMany({ where: { reference, sale_id: null }, data: { sale_id: newSale.id } })
    }

    // Aggregate duplicate product lines and conditionally decrement all stock
    // in one statement. PostgreSQL returns the committed in-transaction balance.
    const stockByProduct = new Map()
    for (const item of saleItems) {
      stockByProduct.set(item.product_id, (stockByProduct.get(item.product_id) || new Decimal(0)).plus(item.base_quantity))
    }
    const stockProductIds = [...stockByProduct.keys()].sort()
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(stockProductIds)}) ORDER BY id FOR UPDATE`
    const requestedRows = [...stockByProduct].map(([id, quantity]) => Prisma.sql`(${id}, ${quantity})`)
    const stockRows = await tx.$queryRaw`
      WITH requested(product_id, quantity) AS (VALUES ${Prisma.join(requestedRows)})
      UPDATE "Product" AS p
      SET quantity = p.quantity - requested.quantity,
          updated_at = GREATEST((CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), p.updated_at + INTERVAL '1 millisecond')
      FROM requested
      WHERE p.id = requested.product_id AND p.quantity >= requested.quantity
      RETURNING p.id, p.quantity, p.updated_at
    `
    const stockById = new Map(stockRows.map((row) => [row.id, row.quantity]))
    for (const [productId] of stockByProduct) {
      if (!stockById.has(productId)) {
        const product = productMap.get(productId)
        throw new ValidationError('Insufficient stock', [{
          field: 'items',
          message: `Insufficient stock for "${product?.name || 'product'}". It may have just been sold at another till.`,
        }])
      }
    }

    // Keep one audit row per sale line with exact sequential before/after stock.
    const remainingByProduct = new Map([...stockByProduct].map(([id, quantity]) => [id, stockById.get(id).plus(quantity)]))
    const inventoryLogs = saleItems.map((item) => {
      const previous = remainingByProduct.get(item.product_id)
      const next = previous.minus(item.base_quantity)
      remainingByProduct.set(item.product_id, next)
      return {
        product_id: item.product_id,
        change_type: 'SALE',
        unit: item.base_unit,
        quantity_change: item.base_quantity.negated(),
        previous_quantity: previous,
        new_quantity: next,
        user_id: userId,
        notes: `Sale ${transaction_id}`,
      }
    })
    await tx.inventoryLog.createMany({ data: inventoryLogs })

    // Award loyalty points if customer is linked
    if (pointsEarned > 0) {
      await tx.customer.update({
        where: { id: customer_id },
        data: { loyalty_points: { increment: pointsEarned } },
      })
    }

    return {
      sale: {
        ...newSale,
        sale_items: createdSaleItems.map((item) => ({
          ...item,
          product: (() => {
            const product = productMap.get(item.product_id)
            return product ? {
              id: product.id,
              name: product.name,
              sku: product.sku,
              unit_category: product.unit_category,
              base_unit: product.base_unit,
              pricing_unit: product.pricing_unit,
            } : null
          })(),
        })),
        payments: [createdPayment],
      },
      stock_changes: stockRows.map(({ id, quantity, updated_at }) => ({ product_id: id, quantity, updated_at })),
    }
    }, { maxWait: 10000, timeout: 30000 }))
  } catch (err) {
    if (isCheckoutIdempotencyConflict(err)) {
      const committedCheckout = await loadExistingCheckout(idempotencyKey, requestHash, userId)
      if (committedCheckout) return committedCheckout
    }
    throw err
  }

  // The transaction already returned the committed sale, payment, item rows,
  // product snapshots, and stock balances needed by the receipt response.
  const sale = checkoutResult.sale
  sale.stock_changes = checkoutResult.stock_changes
  return sale
}

const MAX_TRANSACTION_ID_ATTEMPTS = 10

async function withUniqueTransactionId(createSaleWithId) {
  for (let attempt = 1; ; attempt++) {
    const transaction_id = await generateTransactionId()
    try {
      return await createSaleWithId(transaction_id)
    } catch (err) {
      const isIdConflict =
        err.code === 'P2002' &&
        (String(err.meta?.target).includes('transaction_id') ||
         String(err.meta?.target).includes('sales_transaction_id_key'))
      if (!isIdConflict || attempt >= MAX_TRANSACTION_ID_ATTEMPTS) throw err
      await new Promise((resolve) => setTimeout(resolve, Math.floor(Math.random() * 50) + 15))
    }
  }
}

// Assemble the HTTP detail response in one database round trip. Keep decimal
// fields as strings and nested timestamps in UTC, as in Prisma's JSON response.
async function getSaleDetails(id) {
  const [sale] = await prisma.$queryRaw`
    SELECT s.*,
      jsonb_build_object('id', u.id, 'username', u.username, 'full_name', u.full_name) AS "user",
      CASE WHEN c.id IS NOT NULL THEN
        jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone)
      END AS customer,
      COALESCE((
        SELECT jsonb_agg(to_jsonb(i) || jsonb_build_object(
          'product_name', COALESCE(NULLIF(i.product_name, ''), p.name, ''),
          'product_sku', COALESCE(NULLIF(i.product_sku, ''), p.sku, ''),
          'quantity', trim_scale(i.quantity)::text,
          'base_quantity', trim_scale(i.base_quantity)::text,
          'unit_price', trim_scale(i.unit_price)::text,
          'unit_cost_snapshot', trim_scale(i.unit_cost_snapshot)::text,
          'cost_price_snapshot', trim_scale(i.cost_price_snapshot)::text,
          'usual_price_snapshot', trim_scale(i.usual_price_snapshot)::text,
          'our_price_snapshot', trim_scale(i.our_price_snapshot)::text,
          'predefined_discount_amount', trim_scale(i.predefined_discount_amount)::text,
          'wholesale_price_snapshot', trim_scale(i.wholesale_price_snapshot)::text,
          'line_cost', trim_scale(i.line_cost)::text,
          'discount', trim_scale(i.discount)::text,
          'total', trim_scale(i.total)::text,
          'created_at', to_char(i.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'updated_at', to_char(i.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'product', jsonb_build_object('id', p.id, 'name', p.name, 'sku', p.sku,
            'unit_category', p.unit_category, 'base_unit', p.base_unit, 'pricing_unit', p.pricing_unit)
        ))
        FROM "SaleItem" i
        JOIN "Product" p ON p.id = i.product_id
        WHERE i.sale_id = s.id
      ), '[]'::jsonb) AS items,
      (
        SELECT to_jsonb(pay) || jsonb_build_object(
          'amount_paid', trim_scale(pay.amount_paid)::text,
          'change_given', trim_scale(pay.change_given)::text,
          'created_at', to_char(pay.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'updated_at', to_char(pay.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'voided_at', to_char(pay.voided_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        )
        FROM "Payment" pay WHERE pay.sale_id = s.id LIMIT 1
      ) AS payment
    FROM "Sale" s
    JOIN "User" u ON u.id = s.user_id
    LEFT JOIN "Customer" c ON c.id = s.customer_id
    WHERE s.id = ${id}
  `
  if (!sale) throw new NotFoundError('Sale not found')
  return sale
}

async function getSaleById(id) {
  const sale = await prisma.sale.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, username: true, full_name: true } },
      customer: { select: { id: true, name: true, phone: true } },
      sale_items: {
        include: {
          product: { select: { id: true, name: true, sku: true, unit_category: true, base_unit: true, pricing_unit: true } },
        },
      },
      payments: true,
    },
  })
  if (!sale) throw new NotFoundError('Sale not found')
  if (sale.sale_items) {
    sale.sale_items = sale.sale_items.map((item) => ({
      ...item,
      product_name: item.product_name || item.product?.name || '',
      product_sku: item.product_sku || item.product?.sku || '',
    }))
  }
  return sale
}

async function listSales({ page = 1, per_page = 20, start_date, end_date, user_id, customer_id, search, is_legacy_import, payment_method } = {}) {
  const skip = (page - 1) * per_page
  const take = Math.min(per_page, 100)

  const where = {}
  if (start_date || end_date) {
    const start = start_date ? new Date(start_date) : null
    const end = end_date ? new Date(end_date) : null
    if (end) end.setHours(23, 59, 59, 999)

    const dateFilter = {}
    if (start) dateFilter.gte = start
    if (end) dateFilter.lte = end

    where.AND = where.AND || []
    where.AND.push({
      OR: [
        { sale_date: dateFilter },
        { sale_date: null, created_at: dateFilter },
      ],
    })
  }
  if (is_legacy_import !== undefined) {
    where.is_legacy_import = is_legacy_import === 'true' || is_legacy_import === true
  }
  if (user_id) where.user_id = user_id
  if (customer_id) where.customer_id = customer_id
  if (payment_method) where.payment_method = payment_method

  if (search && search.trim()) {
    const q = search.trim()
    where.OR = [
      { transaction_id: { contains: q, mode: 'insensitive' } },
      { customer: { name: { contains: q, mode: 'insensitive' } } },
      { user: { full_name: { contains: q, mode: 'insensitive' } } },
      { user: { username: { contains: q, mode: 'insensitive' } } },
    ]
  }

  const [sales, total] = await Promise.all([
    prisma.sale.findMany({
      where,
      skip,
      take,
      include: {
        user: { select: { id: true, username: true, full_name: true } },
        customer: { select: { id: true, name: true } },
        _count: { select: { sale_items: true } },
      },
      orderBy: { created_at: 'desc' },
    }),
    prisma.sale.count({ where }),
  ])

  return { sales, total, page, per_page: take, total_pages: Math.ceil(total / take) }
}

async function processRefund(saleId, userId) {
  const sale = await getSaleById(saleId)

  if (sale.payment_status === 'REFUNDED') {
    throw new ValidationError('Sale already refunded', [
      { field: 'sale_id', message: 'This sale has already been refunded' },
    ])
  }

  // Card and mobile money refunds go through Paystack and only complete
  // when the refund.processed webhook confirms the money was returned
  if (sale.payment_method === 'CARD' || sale.payment_method === 'MOBILE_MONEY') {
    return requestPaystackRefund(sale, userId)
  }

  await prisma.$transaction((tx) => completeRefund(tx, sale, userId), { maxWait: 10000, timeout: 30000 })

  return getSaleById(saleId)
}

async function requestPaystackRefund(sale, userId) {
  const reference = sale.payments[0]?.reference
  if (!reference) {
    throw new ValidationError('No Paystack reference', [
      { field: 'sale_id', message: 'This sale has no Paystack payment reference to refund' },
    ])
  }

  // Claim the refund first so two requests can't both reach Paystack
  const { count } = await prisma.sale.updateMany({
    where: { id: sale.id, payment_status: 'COMPLETED', refund_requested_at: null },
    data: { refund_requested_at: new Date(), refund_requested_by: userId },
  })
  if (count === 0) {
    throw new ValidationError('Refund already requested', [
      { field: 'sale_id', message: 'A refund for this sale is already waiting for Paystack to confirm it' },
    ])
  }

  try {
    await createRefund(reference)
  } catch (err) {
    await prisma.sale.update({
      where: { id: sale.id },
      data: { refund_requested_at: null, refund_requested_by: null },
    })
    throw err
  }

  return getSaleById(sale.id)
}

/**
 * Handle Paystack's refund.processed webhook. Safe to call more than once
 * for the same refund: only a sale that is still COMPLETED is changed.
 * Also completes refunds started from the Paystack dashboard.
 * @returns {boolean} whether a sale was refunded by this call
 */
async function completePaystackRefund(transactionReference) {
  const payment = await prisma.payment.findUnique({ where: { reference: transactionReference } })
  if (!payment) return false

  const sale = await getSaleById(payment.sale_id)
  // Inventory logs need a user: whoever requested the refund, else the original cashier
  const userId = sale.refund_requested_by || sale.user_id

  try {
    await prisma.$transaction((tx) => completeRefund(tx, sale, userId), { maxWait: 10000, timeout: 30000 })
  } catch (err) {
    if (err instanceof ValidationError) return false // already refunded
    throw err
  }
  return true
}

/**
 * Handle Paystack's refund.failed webhook: clear the pending request so the
 * refund can be tried again.
 */
async function failPaystackRefund(transactionReference) {
  const payment = await prisma.payment.findUnique({ where: { reference: transactionReference } })
  if (!payment) return false

  const { count } = await prisma.sale.updateMany({
    where: { id: payment.sale_id, payment_status: 'COMPLETED' },
    data: { refund_requested_at: null, refund_requested_by: null },
  })
  return count > 0
}

async function restockSaleItems(tx, items, userId, notesForItem) {
  const restockLines = items.map((item) => ({
    ...item,
    restore_quantity: item.restore_quantity != null
      ? new Decimal(item.restore_quantity)
      : (item.base_quantity != null ? new Decimal(item.base_quantity) : new Decimal(item.quantity)),
  })).filter((item) => item.restore_quantity.gt(0))
  if (!restockLines.length) return

  const totals = new Map()
  for (const item of restockLines) {
    totals.set(item.product_id, (totals.get(item.product_id) || new Decimal(0)).plus(item.restore_quantity))
  }
  const productIds = [...totals.keys()].sort()
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(productIds)}) ORDER BY id FOR UPDATE`
  const values = [...totals].map(([id, quantity]) => Prisma.sql`(${id}, ${quantity})`)
  const rows = await tx.$queryRaw`
    WITH changes(product_id, quantity) AS (VALUES ${Prisma.join(values)})
    UPDATE "Product" AS p
    SET quantity = p.quantity + changes.quantity,
        updated_at = GREATEST((CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), p.updated_at + INTERVAL '1 millisecond')
    FROM changes
    WHERE p.id = changes.product_id
    RETURNING p.id, p.quantity, p.updated_at
  `
  const afterById = new Map(rows.map((row) => [row.id, row.quantity]))
  if (afterById.size !== totals.size) throw new NotFoundError('A product on this sale no longer exists')

  const running = new Map([...totals].map(([id, quantity]) => [id, afterById.get(id).minus(quantity)]))
  const logs = restockLines.map((item) => {
    const previous = running.get(item.product_id)
    const next = previous.plus(item.restore_quantity)
    running.set(item.product_id, next)
    return {
      product_id: item.product_id,
      change_type: 'RETURN',
      unit: item.base_unit || 'pcs',
      quantity_change: item.restore_quantity,
      previous_quantity: previous,
      new_quantity: next,
      user_id: userId,
      notes: notesForItem(item),
    }
  })
  await tx.inventoryLog.createMany({ data: logs })
}

async function completeRefund(tx, sale, userId) {
  // Mark the sale refunded only if it is not yet REFUNDED. If a concurrent
  // refund got there first, nothing is updated and this one is rejected.
  const { count } = await tx.sale.updateMany({
    where: { id: sale.id, payment_status: { in: ['COMPLETED', 'PARTIALLY_PAID', 'PENDING'] } },
    data: { payment_status: 'REFUNDED', balance_due: 0, refund_requested_at: null, refund_requested_by: null },
  })

  if (count === 0) {
    throw new ValidationError('Sale already refunded', [
      { field: 'sale_id', message: 'This sale has already been refunded' },
    ])
  }

  // Returns may already have put some quantities back. Restore only each line's
  // remaining physical quantity, then preserve one ordered audit log per line.
  const priorReturns = await tx.salesReturn.findMany({
    where: { sale_id: sale.id, is_cancelled: false },
    select: { items: { select: { sale_item_id: true, restock: true, base_quantity: true } } },
  })
  const alreadyRestockedByItem = new Map()
  for (const salesReturn of priorReturns) {
    for (const returnedItem of salesReturn.items) {
      if (!returnedItem.restock) continue
      alreadyRestockedByItem.set(
        returnedItem.sale_item_id,
        (alreadyRestockedByItem.get(returnedItem.sale_item_id) || new Decimal(0)).plus(returnedItem.base_quantity)
      )
    }
  }
  const remainingItems = sale.sale_items.map((item) => {
    const soldQuantity = item.base_quantity != null ? new Decimal(item.base_quantity) : new Decimal(item.quantity)
    return {
      ...item,
      restore_quantity: Decimal.max(0, soldQuantity.minus(alreadyRestockedByItem.get(item.id) || 0)),
    }
  })
  await restockSaleItems(tx, remainingItems, userId, () => `Refund for sale ${sale.transaction_id}`)

  // Reverse exactly the loyalty points this sale earned
  if (sale.customer_id) {
    const pointsToDeduct = sale.loyalty_points_earned
    if (pointsToDeduct > 0) {
      // Deduct atomically, flooring at zero if the customer has already spent the points
      const { count: deducted } = await tx.customer.updateMany({
        where: { id: sale.customer_id, loyalty_points: { gte: pointsToDeduct } },
        data: { loyalty_points: { decrement: pointsToDeduct } },
      })
      if (deducted === 0) {
        await tx.customer.update({ where: { id: sale.customer_id }, data: { loyalty_points: 0 } })
      }
    }
  }
}

async function getReceiptData(saleId) {
  const sale = await getSaleById(saleId)

  const [storeName, storeAddress, storePhone] = await Promise.all([
    getSettingValue('store_name', 'My Store'),
    getSettingValue('store_address', ''),
    getSettingValue('store_phone', ''),
  ])

  return {
    store: { name: storeName, address: storeAddress, phone: storePhone },
    sale,
  }
}

async function getSalePayments(saleId) {
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    include: {
      payments: {
        orderBy: { created_at: 'asc' },
      },
      customer_payment_allocations: {
        include: {
          customer_payment: {
            include: {
              user: { select: { id: true, username: true, full_name: true } },
            },
          },
        },
        orderBy: { created_at: 'asc' },
      },
    },
  })
  if (!sale) throw new NotFoundError('Sale not found')

  const payments = []

  for (const p of sale.payments) {
    payments.push({
      id: p.id,
      payment_type: 'CHECKOUT',
      method: p.method,
      amount: Number(p.amount_paid),
      change_given: Number(p.change_given),
      reference: p.reference,
      date: p.created_at,
      status: p.is_void ? 'VOIDED' : 'COMPLETED',
      is_void: p.is_void,
      void_reason: p.void_reason,
      voided_at: p.voided_at,
      voided_by: p.voided_by,
    })
  }

  for (const alloc of sale.customer_payment_allocations) {
    const cp = alloc.customer_payment
    payments.push({
      id: alloc.id,
      customer_payment_id: cp.id,
      payment_type: 'CUSTOMER_PAYMENT',
      method: cp.payment_method,
      amount: Number(alloc.amount),
      change_given: 0,
      reference: cp.reference,
      date: alloc.created_at || cp.created_at,
      status: cp.is_void ? 'VOIDED' : 'COMPLETED',
      is_void: cp.is_void,
      void_reason: cp.void_reason,
      voided_at: cp.voided_at,
      voided_by: cp.voided_by,
      notes: cp.notes,
      user: cp.user,
    })
  }

  payments.sort((a, b) => new Date(a.date) - new Date(b.date))

  return {
    sale_id: sale.id,
    transaction_id: sale.transaction_id,
    total_amount: Number(sale.total_amount),
    amount_paid: Number(sale.amount_paid),
    balance_due: Number(sale.balance_due),
    payment_status: sale.payment_status,
    payments,
  }
}

async function voidSalePayment(saleId, paymentId, { reason }, userId) {
  if (!reason || !String(reason).trim()) {
    throw new ValidationError('A void/reversal reason is required', [
      { field: 'reason', message: 'Reversal reason is required' },
    ])
  }

  return prisma.$transaction(async (tx) => {
    // 1. Lock parent sale
    await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${saleId} FOR UPDATE`

    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      include: {
        payments: true,
        customer_payment_allocations: {
          include: { customer_payment: true },
        },
      },
    })
    if (!sale) throw new NotFoundError('Sale not found')

    if (sale.is_cancelled) {
      throw new ValidationError('Cannot void payments on a cancelled sale')
    }

    // Check direct Payment table first
    const directPayment = sale.payments.find((p) => p.id === paymentId)

    if (directPayment) {
      if (directPayment.is_void) {
        throw new ValidationError('Payment has already been voided')
      }

      // Protect confirmed Paystack settled payments from silent local void
      if (
        (directPayment.method === 'CARD' || directPayment.method === 'MOBILE_MONEY') &&
        directPayment.reference
      ) {
        throw new ValidationError(
          'Settled electronic Paystack payments cannot be voided directly. Please use the refund workflow.'
        )
      }

      await tx.payment.update({
        where: { id: directPayment.id },
        data: {
          is_void: true,
          void_reason: reason.trim(),
          voided_at: new Date(),
          voided_by: userId,
        },
      })
    } else {
      // Check customer payment allocations
      const allocation = sale.customer_payment_allocations.find(
        (a) => a.id === paymentId || a.customer_payment_id === paymentId
      )

      if (!allocation) {
        throw new NotFoundError('Payment record not found for this sale')
      }

      const cp = allocation.customer_payment
      if (cp.is_void) {
        throw new ValidationError('Customer payment has already been voided')
      }

      // Mark CustomerPayment as void
      await tx.customerPayment.update({
        where: { id: cp.id },
        data: {
          is_void: true,
          void_reason: reason.trim(),
          voided_at: new Date(),
          voided_by: userId,
        },
      })

      // If customer payment was allocated across multiple sales, recompute all affected sales
      const allAllocations = await tx.customerPaymentAllocation.findMany({
        where: { customer_payment_id: cp.id },
      })

      for (const otherAlloc of allAllocations) {
        if (otherAlloc.sale_id !== saleId) {
          const otherSale = await tx.sale.findUnique({
            where: { id: otherAlloc.sale_id },
            include: {
              payments: { where: { is_void: false } },
              customer_payment_allocations: {
                where: { customer_payment_id: { not: cp.id } },
                include: { customer_payment: true },
              },
            },
          })
          if (otherSale) {
            let otherPaid = toMoney(0)
            for (const p of otherSale.payments) {
              const eff = toMoney(p.amount_paid).minus(toMoney(p.change_given))
              otherPaid = otherPaid.plus(Decimal.max(0, eff))
            }
            for (const a of otherSale.customer_payment_allocations) {
              if (!a.customer_payment.is_void) {
                otherPaid = otherPaid.plus(toMoney(a.amount))
              }
            }
            const otherBalance = Decimal.max(0, toMoney(otherSale.total_amount).minus(otherPaid))
            const otherStatus = otherBalance.eq(0)
              ? 'COMPLETED'
              : (otherPaid.gt(0) ? 'PARTIALLY_PAID' : 'PENDING')

            await tx.sale.update({
              where: { id: otherSale.id },
              data: {
                amount_paid: otherPaid,
                balance_due: otherBalance,
                payment_status: otherSale.payment_status === 'REFUNDED' ? 'REFUNDED' : otherStatus,
              },
            })
          }
        }
      }
    }

    // 2. Recompute the active payments on this sale
    const updatedSale = await tx.sale.findUnique({
      where: { id: saleId },
      include: {
        payments: { where: { is_void: false } },
        customer_payment_allocations: {
          include: { customer_payment: true },
        },
      },
    })

    let activePaid = toMoney(0)
    for (const p of updatedSale.payments) {
      const eff = toMoney(p.amount_paid).minus(toMoney(p.change_given))
      activePaid = activePaid.plus(Decimal.max(0, eff))
    }
    for (const a of updatedSale.customer_payment_allocations) {
      if (!a.customer_payment.is_void) {
        activePaid = activePaid.plus(toMoney(a.amount))
      }
    }

    const newBalanceDue = Decimal.max(0, toMoney(updatedSale.total_amount).minus(activePaid))
    const newPaymentStatus = updatedSale.payment_status === 'REFUNDED'
      ? 'REFUNDED'
      : (newBalanceDue.eq(0) ? 'COMPLETED' : (activePaid.gt(0) ? 'PARTIALLY_PAID' : 'PENDING'))

    await tx.sale.update({
      where: { id: saleId },
      data: {
        amount_paid: activePaid,
        balance_due: newBalanceDue,
        payment_status: newPaymentStatus,
      },
    })

    return getSaleById(saleId)
  }, { maxWait: 10000, timeout: 30000 })
}

async function updateSale(saleId, data, userId) {
  const updatedSaleId = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${saleId} FOR UPDATE`

    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      include: {
        sale_items: {
          include: { product: true },
        },
        sales_returns: {
          include: { items: true },
        },
        payments: true,
        customer_payment_allocations: {
          include: { customer_payment: true },
        },
      },
    })
    if (!sale) throw new NotFoundError('Sale not found')

    if (sale.is_cancelled) {
      throw new ValidationError('Cancelled sales cannot be edited')
    }
    if (sale.payment_status === 'REFUNDED') {
      throw new ValidationError('Refunded sales cannot be edited')
    }
    if (sale.is_legacy_import) {
      throw new ValidationError('Historical imported sales cannot be edited')
    }

    // Calculate returned quantities per sale_item
    const returnedByItem = {}
    for (const sr of sale.sales_returns) {
      if (!sr.is_cancelled) {
        for (const item of sr.items) {
          returnedByItem[item.sale_item_id] = (returnedByItem[item.sale_item_id] || new Decimal(0)).plus(item.quantity)
        }
      }
    }

    const existingItemMap = new Map(sale.sale_items.map((i) => [i.id, i]))
    const newItems = data.items || []

    if (!Array.isArray(newItems) || newItems.length === 0) {
      throw new ValidationError('Sale must contain at least one item')
    }

    // Existing line products are already included on the sale. Fetch only new
    // product IDs in one query instead of looking up each edited line.
    const newProductIds = [...new Set(newItems
      .filter((item) => !existingItemMap.has(item.id || item.sale_item_id))
      .map((item) => item.product_id || item.productId)
      .filter(Boolean))]
    const newProducts = newProductIds.length
      ? await tx.product.findMany({ where: { id: { in: newProductIds } } })
      : []
    const newProductMap = new Map(newProducts.map((product) => [product.id, product]))

    // Validate that existing items with returns are not reduced below returned quantities
    for (const reqItem of newItems) {
      const itemId = reqItem.id || reqItem.sale_item_id
      if (itemId && existingItemMap.has(itemId)) {
        const existingItem = existingItemMap.get(itemId)
        const returnedQty = returnedByItem[existingItem.id] || new Decimal(0)
        const requestedQty = new Decimal(reqItem.quantity || 0)
        if (requestedQty.lt(returnedQty)) {
          throw new ValidationError(
            `Cannot reduce quantity of "${existingItem.product_name}" below already returned quantity (${returnedQty.toString()})`
          )
        }
      }
    }

    // Process item inventory diffs
    const updatedSaleItems = []
    const inventoryAdjustments = []
    let newSubtotal = toMoney(0)

    for (const reqItem of newItems) {
      const itemId = reqItem.id || reqItem.sale_item_id
      let saleItemRecord = itemId ? existingItemMap.get(itemId) : null
      let product = null

      if (saleItemRecord) {
        product = saleItemRecord.product
        if (!product) {
          throw new NotFoundError(`Product associated with sale item not found`)
        }
      } else {
        const prodId = reqItem.product_id || reqItem.productId
        if (!prodId) {
          throw new ValidationError('Product ID is required for each sale item')
        }
        product = newProductMap.get(prodId)
        if (!product || !product.is_active) {
          throw new NotFoundError(`Product not found or inactive`)
        }
      }

      const sellingUnit = reqItem.unit || (saleItemRecord ? saleItemRecord.unit : product.pricing_unit || 'pcs')
      const newQty = new Decimal(reqItem.quantity || 0)
      if (newQty.lte(0)) {
        throw new ValidationError('Item quantity must be greater than zero')
      }

      const newBaseQty = toBaseUnitQuantity(newQty, sellingUnit, product.unit_category, product.base_unit)
      const oldBaseQty = saleItemRecord ? new Decimal(saleItemRecord.base_quantity) : new Decimal(0)
      const netBaseDiff = newBaseQty.minus(oldBaseQty)

      if (netBaseDiff.gt(0)) {
        inventoryAdjustments.push({
          product_id: product.id, delta: netBaseDiff.negated(), unit: product.base_unit,
          notes: `Sale ${sale.transaction_id} edit: quantity increased`,
        })
      } else if (netBaseDiff.lt(0)) {
        inventoryAdjustments.push({
          product_id: product.id, delta: netBaseDiff.abs(), unit: product.base_unit,
          notes: `Sale ${sale.transaction_id} edit: quantity decreased`,
        })
      }

      // Preserve snapshot unit price or apply item price
      const unitPrice = saleItemRecord ? toMoney(saleItemRecord.unit_price) : toMoney(product.our_price || product.price)
      const itemDisc = toMoney(reqItem.discount || (saleItemRecord ? saleItemRecord.discount : 0))
      const lineGross = calculateLineGross(newQty, sellingUnit, product.pricing_unit, unitPrice, product.unit_category)
      const lineTotal = lineGross.minus(itemDisc)
      newSubtotal = newSubtotal.plus(lineTotal)

      updatedSaleItems.push({
        id: saleItemRecord ? saleItemRecord.id : undefined,
        product_id: product.id,
        product_name: product.name,
        product_sku: product.sku,
        unit: sellingUnit,
        quantity: newQty,
        base_quantity: newBaseQty,
        base_unit: product.base_unit,
        pricing_unit: product.pricing_unit,
        unit_price: unitPrice,
        unit_cost_snapshot: saleItemRecord ? saleItemRecord.unit_cost_snapshot : toMoney(product.cost_price || 0),
        cost_price_snapshot: saleItemRecord ? saleItemRecord.cost_price_snapshot : (product.cost_price ? toMoney(product.cost_price) : null),
        usual_price_snapshot: saleItemRecord ? saleItemRecord.usual_price_snapshot : toMoney(product.usual_price || product.price),
        our_price_snapshot: saleItemRecord ? saleItemRecord.our_price_snapshot : toMoney(product.our_price || product.price),
        wholesale_price_snapshot: saleItemRecord ? saleItemRecord.wholesale_price_snapshot : toMoney(product.wholesale_price || 0),
        is_wholesale: saleItemRecord ? saleItemRecord.is_wholesale : false,
        predefined_discount_applied: saleItemRecord ? saleItemRecord.predefined_discount_applied : false,
        predefined_discount_amount: saleItemRecord ? saleItemRecord.predefined_discount_amount : toMoney(0),
        line_cost: calculateLineCost(newQty, sellingUnit, product.pricing_unit, toMoney(product.cost_price || 0), product.unit_category),
        discount: itemDisc,
        total: lineTotal,
      })
    }

    // Check items that were completely removed
    const newItemIds = new Set(newItems.map((i) => i.id || i.sale_item_id).filter(Boolean))
    for (const [existingId, oldItem] of existingItemMap.entries()) {
      if (!newItemIds.has(existingId)) {
        const retQty = returnedByItem[existingId] || new Decimal(0)
        if (retQty.gt(0)) {
          throw new ValidationError(`Cannot remove item "${oldItem.product_name}" because returns have been processed against it`)
        }

        // Restore this removed line in the batched stock adjustment below.
        const restoreQty = new Decimal(oldItem.base_quantity)
        inventoryAdjustments.push({
          product_id: oldItem.product_id, delta: restoreQty, unit: oldItem.base_unit,
          notes: `Sale ${sale.transaction_id} edit: item removed`,
        })

        await tx.saleItem.delete({ where: { id: existingId } })
      }
    }

    const discountAmt = data.discount_amount !== undefined ? toMoney(data.discount_amount) : toMoney(sale.discount_amount)
    const taxRate = toMoney(await getSettingValue('tax_rate', 0))
    const taxableAmount = Decimal.max(0, newSubtotal.minus(discountAmt))
    const taxAmount = roundMoney(taxableAmount.mul(taxRate).div(100))
    const additionalCharge = data.additional_charge !== undefined
      ? toMoney(data.additional_charge)
      : toMoney(sale.additional_charge || 0)
    if (additionalCharge.lt(0) || additionalCharge.gt(toMoney('99999999.99'))) {
      throw new ValidationError('Invalid additional charge', [
        { field: 'additional_charge', message: 'Additional charge must be between 0 and 99999999.99' },
      ])
    }
    const newTotal = taxableAmount.plus(taxAmount).plus(additionalCharge)

    // Check Paystack constraint: card/mobile money settled payment total cannot change
    const hasPaystack = sale.payments.some((p) => (p.method === 'CARD' || p.method === 'MOBILE_MONEY') && p.reference && !p.is_void)
    if (hasPaystack && !newTotal.equals(toMoney(sale.total_amount))) {
      throw new ValidationError('Cannot modify total amount of a sale with confirmed electronic Paystack payments')
    }

    // Upsert items
    for (const item of updatedSaleItems) {
      if (item.id) {
        await tx.saleItem.update({
          where: { id: item.id },
          data: {
            quantity: item.quantity,
            base_quantity: item.base_quantity,
            discount: item.discount,
            total: item.total,
          },
        })
      } else {
        await tx.saleItem.create({
          data: {
            sale_id: sale.id,
            ...item,
          },
        })
      }
    }

    // Recalculate balances and payment status
    const finalCustomerId = data.customer_id !== undefined ? (data.customer_id || null) : sale.customer_id
    if (finalCustomerId && finalCustomerId !== sale.customer_id) {
      const activeCustomer = await tx.customer.findFirst({
        where: { id: finalCustomerId, archived_at: null },
        select: { id: true },
      })
      if (!activeCustomer) {
        throw new ValidationError('Selected customer is archived or no longer available', [
          { field: 'customer_id', message: 'Restore this customer before assigning them to a sale' },
        ])
      }
    }
    const newPaymentMethod = data.payment_method || sale.payment_method || 'CASH'
    const isExplicitPaymentUpdate = data.payment_method !== undefined || data.amount_paid !== undefined
    let amountPaid = data.amount_paid !== undefined ? toMoney(data.amount_paid) : toMoney(sale.amount_paid)
    let newBalanceDue = toMoney(0)
    let changeGiven = toMoney(0)
    let newPaymentStatus = 'COMPLETED'

    if (newPaymentMethod === 'CREDIT') {
      if (!finalCustomerId) {
        throw new ValidationError('Credit sales require a registered customer', [
          { field: 'customer_id', message: 'Credit sales require a registered customer' },
        ])
      }
      if (amountPaid.lt(0)) {
        throw new ValidationError('Amount paid cannot be negative')
      }
      if (amountPaid.gt(newTotal)) {
        throw new ValidationError('Amount paid cannot exceed total amount for credit sale', [
          { field: 'amount_paid', message: `Amount paid (${amountPaid.toFixed(2)}) cannot exceed sale total (${newTotal.toFixed(2)})` },
        ])
      }
      newBalanceDue = newTotal.minus(amountPaid)
      newPaymentStatus = newBalanceDue.eq(0) ? 'COMPLETED' : (amountPaid.gt(0) ? 'PARTIALLY_PAID' : 'PENDING')
      changeGiven = toMoney(0)
    } else if (newPaymentMethod === 'CASH') {
      if (isExplicitPaymentUpdate && amountPaid.lt(newTotal) && !finalCustomerId) {
        throw new ValidationError('Partial payments or credit sales require a registered customer', [
          { field: 'amount_paid', message: 'Amount paid is less than total. Partial payments or credit sales require a registered customer.' },
        ])
      }
      if (!isExplicitPaymentUpdate && !finalCustomerId && sale.payment_status === 'COMPLETED') {
        amountPaid = newTotal
        newBalanceDue = toMoney(0)
        newPaymentStatus = 'COMPLETED'
        changeGiven = toMoney(0)
      } else if (amountPaid.lt(newTotal)) {
        newBalanceDue = newTotal.minus(amountPaid)
        newPaymentStatus = amountPaid.gt(0) ? 'PARTIALLY_PAID' : 'PENDING'
        changeGiven = toMoney(0)
      } else {
        newBalanceDue = toMoney(0)
        newPaymentStatus = 'COMPLETED'
        changeGiven = amountPaid.minus(newTotal)
      }
    } else {
      newBalanceDue = Decimal.max(0, newTotal.minus(amountPaid))
      newPaymentStatus = newBalanceDue.eq(0) ? 'COMPLETED' : (amountPaid.gt(0) ? 'PARTIALLY_PAID' : 'PENDING')
      changeGiven = toMoney(0)
    }

    // Update or create payment record
    const activePayment = sale.payments.find((p) => !p.is_void)
    if (activePayment) {
      await tx.payment.update({
        where: { id: activePayment.id },
        data: {
          method: newPaymentMethod,
          amount_paid: amountPaid,
          change_given: changeGiven,
        },
      })
    } else if (amountPaid.gt(0) || newPaymentMethod === 'CREDIT') {
      await tx.payment.create({
        data: {
          sale_id: sale.id,
          method: newPaymentMethod,
          amount_paid: amountPaid,
          change_given: changeGiven,
        },
      })
    }

    // Recalculate loyalty points if customer linked
    let newPoints = sale.loyalty_points_earned
    if (finalCustomerId) {
      const loyaltyRate = toMoney(await getSettingValue('loyalty_points_rate', 10))
      if (loyaltyRate.gt(0)) {
        newPoints = newTotal.div(loyaltyRate).floor().toNumber()
        const pointsDiff = newPoints - sale.loyalty_points_earned
        if (pointsDiff > 0) {
          await tx.customer.update({
            where: { id: finalCustomerId },
            data: { loyalty_points: { increment: pointsDiff } },
          })
        } else if (pointsDiff < 0) {
          const deduct = Math.abs(pointsDiff)
          const { count } = await tx.customer.updateMany({
            where: { id: finalCustomerId, loyalty_points: { gte: deduct } },
            data: { loyalty_points: { decrement: deduct } },
          })
          if (count === 0) {
            await tx.customer.update({ where: { id: finalCustomerId }, data: { loyalty_points: 0 } })
          }
        }
      }
    }

    await tx.sale.update({
      where: { id: sale.id },
      data: {
        subtotal: newSubtotal,
        discount_amount: discountAmt,
        additional_charge: additionalCharge,
        tax_amount: taxAmount,
        total_amount: newTotal,
        amount_paid: amountPaid,
        balance_due: newBalanceDue,
        payment_method: newPaymentMethod,
        payment_status: newPaymentStatus,
        loyalty_points_earned: newPoints,
        notes: data.notes !== undefined ? data.notes : sale.notes,
        customer_id: finalCustomerId,
      },
    })

    // Apply inventory after financial fields so dashboard summary row locks are
    // consistently acquired before product locks across checkout and edits.
    if (inventoryAdjustments.length) {
      const productIds = [...new Set(inventoryAdjustments.map((entry) => entry.product_id))].sort()
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id IN (${Prisma.join(productIds)}) ORDER BY id FOR UPDATE`
      const byProduct = new Map()
      for (const entry of inventoryAdjustments) {
        const row = byProduct.get(entry.product_id) || { net: new Decimal(0), running: new Decimal(0), minimum: new Decimal(0) }
        row.net = row.net.plus(entry.delta)
        row.running = row.running.plus(entry.delta)
        if (row.running.lt(row.minimum)) row.minimum = row.running
        byProduct.set(entry.product_id, row)
      }
      const values = [...byProduct].map(([id, row]) => Prisma.sql`(${id}, ${row.net}, ${row.minimum.negated()})`)
      const changed = await tx.$queryRaw`
        WITH adjustments(product_id, net_delta, minimum_stock) AS (VALUES ${Prisma.join(values)})
        UPDATE "Product" AS p
        SET quantity = p.quantity + adjustments.net_delta,
            updated_at = GREATEST((CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), p.updated_at + INTERVAL '1 millisecond')
        FROM adjustments
        WHERE p.id = adjustments.product_id AND p.quantity >= adjustments.minimum_stock
        RETURNING p.id, p.quantity, p.updated_at
      `
      const afterById = new Map(changed.map((row) => [row.id, row.quantity]))
      if (afterById.size !== byProduct.size) {
        const failed = [...byProduct.keys()].find((id) => !afterById.has(id))
        const line = inventoryAdjustments.find((entry) => entry.product_id === failed)
        const current = await tx.product.findUnique({ where: { id: failed }, select: { quantity: true, name: true } })
        throw new ValidationError(`Insufficient stock for "${current?.name || line?.product_id}". Available: ${current?.quantity ?? 0}`)
      }
      const runningStock = new Map([...byProduct].map(([id, row]) => [id, afterById.get(id).minus(row.net)]))
      const logs = inventoryAdjustments.map((entry) => {
        const previous = runningStock.get(entry.product_id)
        const next = previous.plus(entry.delta)
        runningStock.set(entry.product_id, next)
        return {
          product_id: entry.product_id, change_type: 'ADJUSTMENT', unit: entry.unit,
          quantity_change: entry.delta, previous_quantity: previous, new_quantity: next,
          user_id: userId, notes: entry.notes,
        }
      })
      await tx.inventoryLog.createMany({ data: logs })
    }

    return sale.id
  }, { maxWait: 10000, timeout: 30000 })
  return getSaleById(updatedSaleId)
}

async function cancelSale(saleId, { reason }, userId) {
  if (!reason || !String(reason).trim()) {
    throw new ValidationError('Cancellation reason is required', [
      { field: 'reason', message: 'Cancellation reason is required' },
    ])
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${saleId} FOR UPDATE`

    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      include: {
        sale_items: true,
        sales_returns: {
          include: { items: true },
        },
      },
    })
    if (!sale) throw new NotFoundError('Sale not found')

    if (sale.is_cancelled) {
      throw new ValidationError('Sale is already cancelled')
    }
    if (sale.is_legacy_import) {
      throw new ValidationError('Historical imported sales cannot be cancelled')
    }

    const wasRefunded = sale.payment_status === 'REFUNDED'

    // Calculate restocked quantities from sales returns
    const alreadyRestockedByItem = {}
    for (const sr of sale.sales_returns) {
      if (!sr.is_cancelled) {
        for (const item of sr.items) {
          if (item.restock) {
            alreadyRestockedByItem[item.sale_item_id] = (alreadyRestockedByItem[item.sale_item_id] || new Decimal(0)).plus(item.base_quantity)
          }
        }
      }
    }

    // Acquire financial-summary locks before product locks, matching checkout,
    // returns, refunds, and sale edits. A later stock failure rolls this back.
    await tx.sale.update({
      where: { id: saleId },
      data: {
        is_cancelled: true,
        cancelled_at: new Date(),
        cancelled_by: userId,
        cancellation_reason: reason.trim(),
        payment_status: 'REFUNDED',
        balance_due: 0,
      },
    })

    // Only restore remaining stock that was not already restored by refund or return
    if (!wasRefunded) {
      const restockItems = []
      for (const item of sale.sale_items) {
        const itemBaseQty = item.base_quantity != null ? new Decimal(item.base_quantity) : new Decimal(item.quantity)
        const alreadyRestocked = alreadyRestockedByItem[item.id] || new Decimal(0)
        const eligibleRestore = Decimal.max(0, itemBaseQty.minus(alreadyRestocked))
        if (eligibleRestore.gt(0)) restockItems.push({ ...item, restore_quantity: eligibleRestore })
      }
      await restockSaleItems(tx, restockItems, userId, () => `Cancellation of Sale ${sale.transaction_id}: ${reason.trim()}`)
    }

    // Revert loyalty points earned
    if (sale.customer_id && sale.loyalty_points_earned > 0) {
      const pts = sale.loyalty_points_earned
      const { count } = await tx.customer.updateMany({
        where: { id: sale.customer_id, loyalty_points: { gte: pts } },
        data: { loyalty_points: { decrement: pts } },
      })
      if (count === 0) {
        await tx.customer.update({ where: { id: sale.customer_id }, data: { loyalty_points: 0 } })
      }
    }

    return saleId
  }, { maxWait: 10000, timeout: 30000 })
  return getSaleById(saleId)
}

module.exports = {
  createSale,
  getSaleDetails,
  getSaleById,
  listSales,
  processRefund,
  completePaystackRefund,
  failPaystackRefund,
  getReceiptData,
  getSalePayments,
  voidSalePayment,
  updateSale,
  cancelSale,
}
