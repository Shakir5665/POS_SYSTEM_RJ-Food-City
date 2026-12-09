import { useRef, useState, useCallback, useMemo } from 'react'
import { CartContext } from './contexts'
import { useSettings } from '../hooks/useSettings'
import { cartTotals } from '../utils/money'
import { getUnitFactor, getAvailableStockForItem } from '../utils/uom'

function cartReducer(state, action) {
  switch (action.type) {
    case 'ADD_ITEM': {
      const product = action.payload
      const existing = state.items.find((i) => i.product_id === product.product_id)
      if (existing) {
        const step = existing.unit_category === 'COUNT' ? 1 : (existing.unit === 'g' || existing.unit === 'ml' ? 100 : (existing.unit === 'cm' || existing.unit === 'mm' ? 10 : 1))
        const currentQty = Number(existing.quantity || 0)
        const addAmount = product.initialQuantity !== undefined ? Number(product.initialQuantity) : step
        const nextQty = Number((currentQty + addAmount).toFixed(3))
        return {
          ...state,
          items: state.items.map((i) =>
            i.product_id === product.product_id
              ? { ...i, quantity: nextQty }
              : i
          ),
        }
      }
      const initialUnit = product.pricing_unit || product.base_unit || 'pcs'
      const initialQty = Number(product.initialQuantity !== undefined ? product.initialQuantity : 1)
      return {
        ...state,
        items: [
          ...state.items,
          {
            ...product,
            unit: initialUnit,
            quantity: initialQty,
            discount: '',
            apply_predefined_discount: true,
            is_wholesale: false,
            catalog_our_price: product.our_price ?? product.price,
          },
        ],
      }
    }
    case 'REMOVE_ITEM':
      return { ...state, items: state.items.filter((i) => i.product_id !== action.payload) }
    case 'UPDATE_QUANTITY':
      return {
        ...state,
        items: state.items.map((i) =>
          i.product_id === action.payload.product_id ? { ...i, quantity: action.payload.quantity } : i
        ),
      }
    case 'UPDATE_ADDITIONAL_CHARGE':
      return { ...state, additional_charge: action.payload }
    case 'TOGGLE_PREDEFINED_DISCOUNT': {
      const { product_id, applied } = action.payload
      return {
        ...state,
        items: state.items.map((i) => {
          if (i.product_id !== product_id) return i
          const nextApplied = applied !== undefined ? Boolean(applied) : !i.apply_predefined_discount
          const nextOurPrice = nextApplied
            ? (i.catalog_our_price ?? i.price)
            : (i.usual_price ?? i.price)
          return {
            ...i,
            apply_predefined_discount: nextApplied,
            our_price: i.is_wholesale ? i.our_price : nextOurPrice,
          }
        }),
      }
    }
    case 'TOGGLE_WHOLESALE': {
      const { product_id, is_wholesale } = action.payload
      return {
        ...state,
        items: state.items.map((i) => {
          if (i.product_id !== product_id) return i
          const nextIsWholesale = is_wholesale !== undefined ? Boolean(is_wholesale) : !i.is_wholesale
          return {
            ...i,
            is_wholesale: nextIsWholesale,
            our_price: nextIsWholesale ? (i.wholesale_price ?? 0) : (i.catalog_our_price ?? i.price),
          }
        }),
      }
    }
    case 'UPDATE_UNIT': {
      const { product_id, newUnit } = action.payload
      return {
        ...state,
        items: state.items.map((i) => {
          if (i.product_id !== product_id) return i
          if (i.unit === newUnit) return i
          const factorOld = getUnitFactor(i.unit_category, i.unit)
          const factorNew = getUnitFactor(i.unit_category, newUnit)
          const convertedQty = Number(((Number(i.quantity) * factorOld) / factorNew).toFixed(3))
          return {
            ...i,
            unit: newUnit,
            quantity: convertedQty > 0 ? convertedQty : 1,
          }
        }),
      }
    }
    case 'UPDATE_OUR_PRICE': {
      const { product_id, our_price } = action.payload
      return {
        ...state,
        items: state.items.map((i) =>
          i.product_id === product_id
            ? { ...i, our_price, price: our_price === '' ? i.price : our_price }
            : i
        ),
      }
    }
    case 'UPDATE_DISCOUNT':
      return {
        ...state,
        items: state.items.map((i) =>
          i.product_id === action.payload.product_id ? { ...i, discount: action.payload.discount } : i
        ),
      }
    case 'SET_CUSTOMER':
      return { ...state, customer: action.payload }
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
  } = cartTotals(state.items, settings.tax_rate, state.additional_charge)

  const getCartSnapshot = useCallback(() => currentStateRef.current, [])

  const addItem = useCallback((product, initialQuantity = 1) => {
    if (!product) return { added: false, reason: 'missing-product' }
    const currentState = currentStateRef.current
    const productId = product.id || product.product_id
    const existing = currentState.items.find((item) => item.product_id === productId)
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
    const item = currentState.items.find((row) => row.product_id === product_id)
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
    const item = currentState.items.find((row) => row.product_id === product_id)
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
