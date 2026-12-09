import { getUnitFactor } from './uom'

/**
 * Exact money arithmetic for the cart. Amounts are converted to whole
 * pesewas (integers) before any maths, so 3 × LKR 0.10 is exactly LKR 0.30.
 * The rules match the server's salesService so the screen shows the same
 * total the server will charge.
 */

/** Convert LKR (number or numeric string) to whole pesewas. */
export function toPesewas(amount) {
  const n = Number(amount)
  return Number.isFinite(n) ? Math.round(n * 100) : 0
}

/** Convert whole pesewas back to LKR. */
export function fromPesewas(pesewas) {
  return pesewas / 100
}

// Integer division of non-negative integers, rounding halves up (like the server)
function divideRoundHalfUp(numerator, denominator) {
  return Math.floor((2 * numerator + denominator) / (2 * denominator))
}

function getPricingQuantity(item) {
  const qty = Number(item.quantity || 0)
  if (item.unit_category === 'WEIGHT' || item.unit_category === 'VOLUME' || item.unit_category === 'LENGTH') {
    const factorSelling = getUnitFactor(item.unit_category, item.unit || item.pricing_unit)
    const factorPricing = getUnitFactor(item.unit_category, item.pricing_unit || item.unit)
    return (qty * factorSelling) / factorPricing
  }
  return qty
}

/** Line gross at standard Usual Price in pesewas. */
export function lineUsualGrossPesewas(item) {
  const usualPricePesewas = toPesewas(item.usual_price != null ? item.usual_price : item.price)
  const pricingQty = getPricingQuantity(item)
  return Math.round(pricingQty * usualPricePesewas)
}

/** Line predefined discount in pesewas: (Usual Price - Our Price) * Qty if enabled, or (Usual Price - Wholesale Price) * Qty if wholesale. */
export function linePredefinedDiscountPesewas(item) {
  const usualPesewas = toPesewas(item.usual_price != null ? item.usual_price : item.price)
  const pricingQty = getPricingQuantity(item)

  if (item.is_wholesale) {
    const wholesalePesewas = toPesewas(item.wholesale_price != null ? item.wholesale_price : 0)
    if (usualPesewas <= wholesalePesewas) return 0
    return Math.round(pricingQty * (usualPesewas - wholesalePesewas))
  }

  const ourPesewas = toPesewas(item.our_price != null ? item.our_price : item.price)
  const applyPredefined = item.apply_predefined_discount !== false
  if (!applyPredefined || usualPesewas <= ourPesewas) return 0
  return Math.round(pricingQty * (usualPesewas - ourPesewas))
}

/** Line total in pesewas: effective price × quantity − line discount. */
function calculateLineTotalPesewas(item) {
  if (item.is_wholesale) {
    const wholesalePesewas = toPesewas(item.wholesale_price != null ? item.wholesale_price : 0)
    const pricingQty = getPricingQuantity(item)
    return Math.round(pricingQty * wholesalePesewas)
  }
  const usualPesewas = toPesewas(item.usual_price != null ? item.usual_price : item.price)
  const ourPesewas = toPesewas(item.our_price != null ? item.our_price : item.price)
  const applyPredefined = item.apply_predefined_discount !== false
  const effectivePricePesewas = applyPredefined ? ourPesewas : usualPesewas
  const discountPesewas = toPesewas(item.discount)
  const pricingQty = getPricingQuantity(item)

  const lineGross = Math.round(pricingQty * effectivePricePesewas)
  return Math.max(0, lineGross - discountPesewas)
}

// Rows are immutable in CartProvider. Weak keys release removed/edited rows.
const lineAmounts = new WeakMap()
function getLineAmounts(item) {
  let amounts = lineAmounts.get(item)
  if (!amounts) {
    amounts = {
      usual: lineUsualGrossPesewas(item),
      predefined: linePredefinedDiscountPesewas(item),
      total: calculateLineTotalPesewas(item),
    }
    lineAmounts.set(item, amounts)
  }
  return amounts
}

export function lineTotalPesewas(item) {
  return getLineAmounts(item).total
}

/**
 * Cart totals in LKR. Tax is charged on subtotal and
 * rounded once, to the nearest pesewa, halves up.
 * @param {Array<{price, usual_price, our_price, quantity, discount, apply_predefined_discount}>} items
 * @param {number|string} taxRate - percent, e.g. 12.5
 */
export function cartTotals(items, taxRate, additionalCharge = 0) {
  let usualSubtotal = 0
  let predefinedDiscounts = 0
  let subtotal = 0
  let totalQuantity = 0
  for (const item of items) {
    const line = getLineAmounts(item)
    usualSubtotal += line.usual
    predefinedDiscounts += line.predefined
    subtotal += line.total
    totalQuantity += Number(item.quantity || 0)
  }
  const rateHundredths = Math.round(Number(taxRate || 0) * 100) // 12.5% → 1250
  const tax = rateHundredths > 0 ? divideRoundHalfUp(subtotal * rateHundredths, 10000) : 0
  const additionalChargePesewas = toPesewas(additionalCharge)

  return {
    usual_subtotal: fromPesewas(usualSubtotal),
    predefined_discounts: fromPesewas(predefinedDiscounts),
    subtotal: fromPesewas(subtotal),
    tax: fromPesewas(tax),
    additional_charge: fromPesewas(additionalChargePesewas),
    total: fromPesewas(subtotal + tax + additionalChargePesewas),
    distinct_items: items.length,
    total_quantity: Number(totalQuantity.toFixed(3)),
  }
}
