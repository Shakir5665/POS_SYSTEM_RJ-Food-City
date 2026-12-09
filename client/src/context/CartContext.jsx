import { useRef, useState, useCallback, useMemo } from 'react'
import { CartContext } from './contexts'
import { useSettings } from '../hooks/useSettings'
import { cartTotals } from '../utils/money'
import { getUnitFactor, getAvailableStockForItem } from '../utils/uom'

const itemIndexes = new WeakMap()
function getItemIndex(items) {
  let index = itemIndexes.get(items)
  if (!index) {
    index = new Map(items.map((item, position) => [item.product_id, position]))
    itemIndexes.set(items, index)
  }
  return index
}

function getItem(items, id) {
  return items[getItemIndex(items).get(id)]
}

function updateItem(state, id, changes) {
  const position = getItemIndex(state.items).get(id)
  if (position === undefined) return state
  const item = state.items[position]
  const patch = typeof changes === 'function' ? changes(item) : changes
  if (Object.keys(patch).every((key) => Object.is(item[key], patch[key]))) return state
  const items = state.items.slice()
  items[position] = { ...item, ...patch }
  // Updates do not change positions. Reuse the read-only position index.
  itemIndexes.set(items, getItemIndex(state.items))
  return { ...state, items }
}

function buildProductReconcilePatch(item, product, { includeMetadata = true } = {}) {
  const nextQuantityAvailable = product.quantity ?? product.quantity_available
  if (!includeMetadata) {
    return nextQuantityAvailable !== undefined ? { quantity_available: nextQuantityAvailable } : {}
  }

  const nextUsual = product.usual_price ?? product.price
  const nextCatalogOur = product.our_price ?? product.price
  const nextWholesale = product.wholesale_price ?? 0
  const nextCost = product.cost_price ?? null
  const nextUnitCategory = product.unit_category || item.unit_category || 'COUNT'
  const nextBaseUnit = product.base_unit || item.base_unit || 'pcs'
  const nextPricingUnit = product.pricing_unit || item.pricing_unit || 'pcs'

  const patch = {
    name: product.name,
    sku: product.sku,
    barcode: product.barcode,
    cost_price: nextCost,
    usual_price: nextUsual,
    wholesale_price: nextWholesale,
    catalog_our_price: nextCatalogOur,
    base_unit: nextBaseUnit,
    pricing_unit: nextPricingUnit,
    ...(nextQuantityAvailable !== undefined ? { quantity_available: nextQuantityAvailable } : {}),
  }

  if (nextUnitCategory !== item.unit_category) {
    patch.unit_category = nextUnitCategory
    patch.unit = nextPricingUnit
  }

  if (!item.manual_price_override) {
    const nextOur = item.is_wholesale
      ? nextWholesale
      : (item.apply_predefined_discount !== false ? nextCatalogOur : nextUsual)
    patch.our_price = nextOur
    patch.price = nextOur
  }

  return patch
}

function cartReducer(state, action) {
  const payload = action.payload
  switch (action.type) {
    case 'ADD_ITEM': {
      const existing = getItem(state.items, payload.product_id)
      if (existing) {
        const step = existing.unit_category === 'COUNT' ? 1 : (existing.unit === 'g' || existing.unit === 'ml' ? 100 : (existing.unit === 'cm' || existing.unit === 'mm' ? 10 : 1))
        const addAmount = payload.initialQuantity !== undefined ? Number(payload.initialQuantity) : step
        const reconcilePatch = buildProductReconcilePatch(existing, payload, { includeMetadata: true })
        return updateItem(state, payload.product_id, {
          ...reconcilePatch,
          quantity: Number((Number(existing.quantity || 0) + addAmount).toFixed(3)),
        })
      }
      const items = [...state.items, {
        ...payload,
        unit: payload.pricing_unit || payload.base_unit || 'pcs',
        quantity: Number(payload.initialQuantity !== undefined ? payload.initialQuantity : 1),
        discount: '',
        apply_predefined_discount: true,
        is_wholesale: false,
        manual_price_override: false,
        catalog_our_price: payload.our_price ?? payload.price,
      }]
      const index = new Map(getItemIndex(state.items))
      index.set(payload.product_id, items.length - 1)
      itemIndexes.set(items, index)
      return { ...state, items }
    }
    case 'RECONCILE_PRODUCTS': {
      const { productMap, isMetadataFresh } = payload
      if (!productMap || state.items.length === 0) return state
      let nextItems = null
      for (let i = 0; i < state.items.length; i++) {
        const item = state.items[i]
        const product = productMap.get(item.product_id)
        if (!product || product.is_active === false) continue
        const includeMetadata = typeof isMetadataFresh === 'function' ? Boolean(isMetadataFresh(item.product_id)) : true
        const patch = buildProductReconcilePatch(item, product, { includeMetadata })
        const changed = Object.keys(patch).some((key) => !Object.is(item[key], patch[key]))
        if (!changed) continue
        if (!nextItems) nextItems = state.items.slice()
        nextItems[i] = { ...item, ...patch }
      }
      if (!nextItems) return state
      itemIndexes.set(nextItems, getItemIndex(state.items))
      return { ...state, items: nextItems }
    }
    case 'REMOVE_ITEM': {
      const position = getItemIndex(state.items).get(payload)
      if (position === undefined) return state
      const items = state.items.slice()
      items.splice(position, 1)
      return { ...state, items }
    }
    case 'UPDATE_QUANTITY':
      return updateItem(state, payload.product_id, { quantity: payload.quantity })
    case 'UPDATE_ADDITIONAL_CHARGE':
      return Object.is(state.additional_charge, payload) ? state : { ...state, additional_charge: payload }
    case 'TOGGLE_PREDEFINED_DISCOUNT':
      return updateItem(state, payload.product_id, (item) => {
        const applied = payload.applied !== undefined ? Boolean(payload.applied) : !item.apply_predefined_discount
        return {
          apply_predefined_discount: applied,
          manual_price_override: false,
          our_price: item.is_wholesale ? item.our_price : (applied ? (item.catalog_our_price ?? item.price) : (item.usual_price ?? item.price)),
        }
      })
    case 'TOGGLE_WHOLESALE':
      return updateItem(state, payload.product_id, (item) => {
        const wholesale = payload.is_wholesale !== undefined ? Boolean(payload.is_wholesale) : !item.is_wholesale
        return {
          is_wholesale: wholesale,
          manual_price_override: false,
          our_price: wholesale ? (item.wholesale_price ?? 0) : (item.catalog_our_price ?? item.price),
        }
      })
    case 'UPDATE_UNIT':
      return updateItem(state, payload.product_id, (item) => {
        if (item.unit === payload.newUnit) return {}
        const convertedQty = Number(((Number(item.quantity) * getUnitFactor(item.unit_category, item.unit)) / getUnitFactor(item.unit_category, payload.newUnit)).toFixed(3))
        return { unit: payload.newUnit, quantity: convertedQty > 0 ? convertedQty : 1 }
      })
    case 'UPDATE_OUR_PRICE':
      return updateItem(state, payload.product_id, (item) => {
        const expectedAutoPrice = item.is_wholesale
          ? Number(item.wholesale_price ?? 0)
          : (item.apply_predefined_discount !== false
            ? Number(item.catalog_our_price ?? item.price)
            : Number(item.usual_price ?? item.price))
        const parsed = Number(payload.our_price)
        const isOverride = payload.our_price !== '' && Number.isFinite(parsed) && parsed !== expectedAutoPrice
        return {
          our_price: payload.our_price,
          price: payload.our_price === '' ? item.price : payload.our_price,
          manual_price_override: isOverride,
        }
      })
    case 'UPDATE_DISCOUNT':
      return updateItem(state, payload.product_id, { discount: payload.discount })
    case 'SET_CUSTOMER':
      return Object.is(state.customer, payload) ? state : { ...state, customer: payload }
    case 'CLEAR_CART':
      return initialState
    default:
      return state
  }
}

const initialState = {
  items: [],
  customer: null,
  additional_charge: '',
}

export function CartProvider({ children }) {
  const [state, setState] = useState(initialState)
  // Keep a synchronous shadow of reducer state so back-to-back scanner events
  // validate against each other even when React batches their renders.
  const currentStateRef = useRef(state)

  function dispatchAtomic(action) {
    const nextState = cartReducer(currentStateRef.current, action)
    if (nextState === currentStateRef.current) return nextState
    currentStateRef.current = nextState
    setState(nextState)
    return nextState
  }

  const settings = useSettings()
  // Exact totals, including tax, matching what the server will charge
  const {
    usual_subtotal,
    predefined_discounts,
    subtotal,
    tax,
    total,
    distinct_items,
    total_quantity,
    additional_charge: calculatedAdditionalCharge,
  } = useMemo(() => cartTotals(state.items, settings.tax_rate, state.additional_charge), [state.items, settings.tax_rate, state.additional_charge])

  const getCartSnapshot = useCallback(() => currentStateRef.current, [])

  const addItem = useCallback((product, initialQuantity = 1) => {
    if (!product) return { added: false, reason: 'missing-product' }
    const currentState = currentStateRef.current
    const productId = product.id || product.product_id
    const existing = getItem(currentState.items, productId)
    const payload = {
      product_id: productId,
      name: product.name,
      price: product.price,
      usual_price: product.usual_price ?? product.price,
      our_price: product.our_price ?? product.price,
      wholesale_price: product.wholesale_price ?? 0,
      cost_price: product.cost_price ?? null,
      sku: product.sku,
      barcode: product.barcode,
      quantity_available: product.quantity ?? product.quantity_available,
      unit_category: product.unit_category || 'COUNT',
      base_unit: product.base_unit || 'pcs',
      pricing_unit: product.pricing_unit || 'pcs',
      initialQuantity: Number(initialQuantity),
    }
    const candidate = existing || {
      ...payload,
      unit: payload.pricing_unit,
      quantity: 0,
    }
    const available = getAvailableStockForItem(candidate, currentState.items, product)
    const currentQuantity = Number(existing?.quantity || 0)
    const requestedQuantity = existing
      ? Number((currentQuantity + payload.initialQuantity).toFixed(3))
      : payload.initialQuantity

    if (!Number.isFinite(payload.initialQuantity) || payload.initialQuantity <= 0 || requestedQuantity > available) {
      return { added: false, reason: 'stock', available, unit: candidate.unit || candidate.pricing_unit }
    }

    dispatchAtomic({ type: 'ADD_ITEM', payload })
    return { added: true, quantity: requestedQuantity }
  }, [])

  const incrementItem = useCallback((product_id, amount = 1, productData = null) => {
    const currentState = currentStateRef.current
    const item = getItem(currentState.items, product_id)
    if (!item) return { updated: false, reason: 'missing-item' }
    const available = getAvailableStockForItem(item, currentState.items, productData)
    const nextQuantity = Number((Number(item.quantity || 0) + Number(amount)).toFixed(3))
    if (!Number.isFinite(nextQuantity) || nextQuantity <= Number(item.quantity || 0) || nextQuantity > available) {
      return { updated: false, reason: 'stock', available, unit: item.unit || item.base_unit }
    }
    dispatchAtomic({ type: 'UPDATE_QUANTITY', payload: { product_id, quantity: String(nextQuantity) } })
    return { updated: true, quantity: nextQuantity }
  }, [])

  const removeItem = useCallback((product_id) => { dispatchAtomic({ type: 'REMOVE_ITEM', payload: product_id }) }, [])

  const updateQuantity = useCallback((product_id, quantity) => {
    const currentState = currentStateRef.current
    const item = getItem(currentState.items, product_id)
    const parsedQuantity = quantity === '' || quantity === '0.' ? null : Number(quantity)
    if (item && parsedQuantity !== null && Number.isFinite(parsedQuantity)) {
      const available = getAvailableStockForItem(item, currentState.items)
      if (parsedQuantity < 0 || parsedQuantity > available) {
        return { updated: false, reason: 'stock', available, unit: item.unit || item.base_unit }
      }
    }
    dispatchAtomic({ type: 'UPDATE_QUANTITY', payload: { product_id, quantity } })
    return { updated: true }
  }, [])

  const togglePredefinedDiscount = useCallback((product_id, applied) => { dispatchAtomic({ type: 'TOGGLE_PREDEFINED_DISCOUNT', payload: { product_id, applied } }) }, [])
  const toggleWholesale = useCallback((product_id, is_wholesale) => { dispatchAtomic({ type: 'TOGGLE_WHOLESALE', payload: { product_id, is_wholesale } }) }, [])
  const updateUnit = useCallback((product_id, newUnit) => { dispatchAtomic({ type: 'UPDATE_UNIT', payload: { product_id, newUnit } }) }, [])
  const updateDiscount = useCallback((product_id, discount) => { dispatchAtomic({ type: 'UPDATE_DISCOUNT', payload: { product_id, discount } }) }, [])
  const updateOurPrice = useCallback((product_id, our_price) => { dispatchAtomic({ type: 'UPDATE_OUR_PRICE', payload: { product_id, our_price } }) }, [])
  const reconcileProducts = useCallback((products, { isMetadataFresh } = {}) => {
    const prevState = currentStateRef.current
    if (!prevState.items.length) return { updated: false, priceChangedIds: [] }
    const productMap = products instanceof Map
      ? products
      : new Map((products || []).filter(Boolean).map((p) => [p.id || p.product_id, p]))
    if (!productMap.size) return { updated: false, priceChangedIds: [] }

    const nextState = dispatchAtomic({ type: 'RECONCILE_PRODUCTS', payload: { productMap, isMetadataFresh } })
    if (nextState === prevState) return { updated: false, priceChangedIds: [] }

    const priceChangedIds = []
    for (let i = 0; i < prevState.items.length; i++) {
      const before = prevState.items[i]
      const after = nextState.items[i]
      if (
        after &&
        before.product_id === after.product_id &&
        (Number(before.our_price) !== Number(after.our_price) || Number(before.usual_price) !== Number(after.usual_price))
      ) {
        priceChangedIds.push(after.product_id)
      }
    }
    return { updated: true, priceChangedIds }
  }, [])
  const setCustomer = useCallback((customer) => { dispatchAtomic({ type: 'SET_CUSTOMER', payload: customer }) }, [])
  const updateAdditionalCharge = useCallback((additionalCharge) => {
    dispatchAtomic({ type: 'UPDATE_ADDITIONAL_CHARGE', payload: additionalCharge })
  }, [])
  const clearCart = useCallback(() => { dispatchAtomic({ type: 'CLEAR_CART' }) }, [])

  const contextValue = useMemo(() => ({
    ...state,
    getCartSnapshot,
    usual_subtotal,
    predefined_discounts,
    subtotal,
    tax,
    total,
    distinct_items,
    total_quantity,
    additional_charge: state.additional_charge,
    calculated_additional_charge: calculatedAdditionalCharge,
    addItem,
    incrementItem,
    removeItem,
    updateQuantity,
    togglePredefinedDiscount,
    toggleWholesale,
    updateUnit,
    updateDiscount,
    updateOurPrice,
    reconcileProducts,
    setCustomer,
    updateAdditionalCharge,
    clearCart,
  }), [
    state,
    getCartSnapshot,
    usual_subtotal,
    predefined_discounts,
    subtotal,
    tax,
    total,
    distinct_items,
    total_quantity,
    calculatedAdditionalCharge,
    addItem,
    incrementItem,
    removeItem,
    updateQuantity,
    togglePredefinedDiscount,
    toggleWholesale,
    updateUnit,
    updateDiscount,
    updateOurPrice,
    reconcileProducts,
    setCustomer,
    updateAdditionalCharge,
    clearCart,
  ])

  return (
    <CartContext.Provider value={contextValue}>
      {children}
    </CartContext.Provider>
  )
}
