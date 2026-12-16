import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react'

const getPosProductColumnCount = (width) => {
  if (typeof window === 'undefined' && width == null) return 2
  const availableWidth = Number(width) || Math.round(window.innerWidth * 0.65)
  if (availableWidth < 440) return 2
  if (availableWidth < 640) return 3
  if (availableWidth < 840) return 4
  if (availableWidth < 1160) return 5
  return 6
}

/**
 * State machine and shortcut handler for the keyboard-first POS experience.
 */
export function usePOSKeyboard({
  products = [],
  cartItems = [],
  lastAddedId,
  onAddProduct,
  onIncrementCartItem,
  onUpdateCartQuantity,
  onRemoveCartItem,
  onOpenClearConfirm,
  onToggleCartUnit,
  onSetCartWholesale,
  onToggleCartDiscount,
  onOpenPayment,
  onToggleCustomerSearch,
  isModalOpen = false,
  searchRef,
  productGridRef,
}) {
  const [selectedProductIndex, setSelectedProductIndex] = useState(0)
  const [selectedCartId, setSelectedCartId] = useState(null)
  const [activeZone, setActiveZone] = useState('SEARCH') // 'SEARCH' | 'PRODUCTS' | 'CART'
  const [productColumnCount, setProductColumnCount] = useState(getPosProductColumnCount)

  useEffect(() => {
    const element = productGridRef?.current
    const updateColumns = () => {
      setProductColumnCount(getPosProductColumnCount(element?.clientWidth))
    }
    updateColumns()
    let observer
    if (element && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateColumns)
      observer.observe(element)
    } else {
      window.addEventListener('resize', updateColumns)
    }
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updateColumns)
    }
  }, [productGridRef])

  // Derive clamped values during render:
  const safeProductIndex = products.length === 0
    ? 0
    : Math.min(selectedProductIndex, products.length - 1)

  // Keep selection on the same product when another row is removed.
  const selectedIndex = activeZone === 'CART'
    ? cartItems.findIndex(row => row.product_id === selectedCartId)
    : -1
  const safeCartIndex = selectedIndex >= 0
    ? selectedIndex
    : cartItems.findIndex(row => row.product_id === lastAddedId)
  const activeCartItem = cartItems[safeCartIndex]
  const setSelectedCartIndex = useCallback((index) => {
    setSelectedCartId(cartItems[index]?.product_id ?? null)
  }, [cartItems])

  const handlerRef = useRef(null)
  useLayoutEffect(() => {
    function handleKeyDown(e) {
      if (e.defaultPrevented) return
      // If a modal is open, let modal handle its own keys (Tab, Esc, Enter)
      if (isModalOpen) return

      // Global F-Keys
      if (e.key === 'F1') {
        e.preventDefault()
        setActiveZone('SEARCH')
        searchRef.current?.focus()
        searchRef.current?.select()
        return
      }

      if (e.key === 'F2') {
        e.preventDefault()
        if (cartItems.length > 0) {
          onOpenPayment?.()
        }
        return
      }

      if (e.key === 'F3' || e.key === 'F4') {
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
        e.preventDefault()
        if (e.repeat) return
        const item = activeCartItem
        if (!item) return
        if (e.key === 'F4') onSetCartWholesale?.(item.product_id, !item.is_wholesale)
        else onToggleCartDiscount?.(item)
        return
      }

      if (e.key === 'F5') {
        e.preventDefault()
        if (!e.repeat) onToggleCustomerSearch?.()
        return
      }

      if (e.key === 'F10' || e.key === 'F12') {
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
        e.preventDefault()
        if (e.repeat || cartItems.length === 0) return
        if (e.key === 'F12') onOpenClearConfirm?.()
        else if (activeCartItem) onRemoveCartItem?.(activeCartItem.product_id)
        return
      }

      // Shortcut 'S' / 's' to immediately activate product search (even from quantity editing box)
      if ((e.key === 's' || e.key === 'S' || e.code === 'KeyS') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // If product search input is already focused, let user type 's' or 'S' normally
        if (document.activeElement === searchRef.current) {
          return
        }

        // If customer search text input is focused, let user type 's' or 'S' normally
        if (document.activeElement?.getAttribute('data-testid') === 'customer-search-inline-input') {
          return
        }

        e.preventDefault()
        setActiveZone('SEARCH')
        if (searchRef.current) {
          searchRef.current.focus()
          searchRef.current.select?.()
        }
        return
      }

      const isInputFocused =
        document.activeElement &&
        (document.activeElement.tagName === 'INPUT' ||
          document.activeElement.tagName === 'TEXTAREA' ||
          document.activeElement.tagName === 'SELECT')

      // If search input is focused, search input's onKeyDown handles arrows and Enter directly
      if (document.activeElement === searchRef.current) {
        return
      }

      // If another input is focused (cart qty, our-price, discount), don't intercept
      if (isInputFocused) return

      const cols = productColumnCount || 2

      // Product grid: left / right / up / down. Skip while the cart list is the active zone
      // so existing cart arrow, +/-, Delete, and U shortcuts stay unchanged.
      if (activeZone !== 'CART' && products.length > 0) {
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          setSelectedProductIndex(Math.min(products.length - 1, safeProductIndex + 1))
          return
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          setSelectedProductIndex(Math.max(0, safeProductIndex - 1))
          return
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          setSelectedProductIndex(Math.min(products.length - 1, safeProductIndex + cols))
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          if (safeProductIndex < cols) {
            setActiveZone('SEARCH')
            searchRef.current?.focus()
          } else {
            setSelectedProductIndex(Math.max(0, safeProductIndex - cols))
          }
          return
        }
        if (e.key === 'Enter' && activeZone === 'PRODUCTS') {
          e.preventDefault()
          const prod = products[safeProductIndex]
          if (prod) onAddProduct?.(prod)
          return
        }
        if (e.key === 'Tab' && activeZone === 'PRODUCTS') {
          e.preventDefault()
          if (cartItems.length > 0) {
            setActiveZone('CART')
            setSelectedCartIndex(0)
          } else {
            setActiveZone('SEARCH')
            searchRef.current?.focus()
          }
          return
        }
      }

      // Cart navigation
      if (activeZone === 'CART' && cartItems.length > 0) {
        const currentItem = activeCartItem

        if (e.key === 'ArrowDown') {
          e.preventDefault()
          setSelectedCartIndex(Math.min(cartItems.length - 1, (safeCartIndex >= 0 ? safeCartIndex : 0) + 1))
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          setSelectedCartIndex(Math.max(0, (safeCartIndex >= 0 ? safeCartIndex : 0) - 1))
          return
        }
        if (e.key === '+' || e.key === '=') {
          e.preventDefault()
          if (currentItem) {
            const step = currentItem.unit_category === 'COUNT' ? 1 : currentItem.unit === 'g' || currentItem.unit === 'ml' ? 100 : 0.5
            if (onIncrementCartItem) {
              onIncrementCartItem(currentItem.product_id, step)
            } else {
              onUpdateCartQuantity?.(currentItem.product_id, Number((Number(currentItem.quantity) + step).toFixed(3)))
            }
          }
          return
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault()
          if (currentItem) {
            const step = currentItem.unit_category === 'COUNT' ? 1 : currentItem.unit === 'g' || currentItem.unit === 'ml' ? 100 : 0.5
            const nextQty = Number((Number(currentItem.quantity) - step).toFixed(3))
            if (nextQty > 0) {
              onUpdateCartQuantity?.(currentItem.product_id, nextQty)
            } else {
              onRemoveCartItem?.(currentItem.product_id)
            }
          }
          return
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          if (currentItem) {
            onRemoveCartItem?.(currentItem.product_id)
          }
          return
        }
        if (e.key === 'u' || e.key === 'U') {
          e.preventDefault()
          if (currentItem) {
            onToggleCartUnit?.(currentItem.product_id)
          }
          return
        }
        if (e.key === 'Tab') {
          e.preventDefault()
          setActiveZone('SEARCH')
          searchRef.current?.focus()
          return
        }
      }
    }

    handlerRef.current = handleKeyDown
  }, [
    products,
    cartItems,
    activeCartItem,
    setSelectedCartIndex,
    safeProductIndex,
    safeCartIndex,
    activeZone,
    productColumnCount,
    isModalOpen,
    onAddProduct,
    onIncrementCartItem,
    onUpdateCartQuantity,
    onRemoveCartItem,
    onOpenClearConfirm,
    onToggleCartUnit,
    onSetCartWholesale,
    onToggleCartDiscount,
    onOpenPayment,
    onToggleCustomerSearch,
    searchRef,
  ])

  useEffect(() => {
    const listener = (event) => handlerRef.current?.(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return {
    selectedProductIndex: safeProductIndex,
    setSelectedProductIndex,
    activeCartItem,
    setSelectedCartIndex,
    activeZone,
    setActiveZone,
    productColumnCount,
  }
}
