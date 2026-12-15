import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import POSPage, { CartItem } from '../pages/POSPage'
import { CartProvider } from '../context/CartContext'
import { AuthContext, SettingsContext } from '../context/contexts'

vi.mock('../services/products', () => {
  const mockProducts = [
    {
      id: 'prod-1',
      name: 'Fresh Milk 1L',
      sku: 'MLK-001',
      barcode: '111111',
      price: 450,
      our_price: 420,
      usual_price: 450,
      cost_price: 350,
      quantity: 20,
      low_stock_threshold: 5,
      unit_category: 'VOLUME',
      base_unit: 'L',
      pricing_unit: 'L',
      category_id: 'cat-1',
      is_active: true,
    },
    {
      id: 'prod-2',
      name: 'Fresh Butter 200g',
      sku: 'BTR-002',
      barcode: '222222',
      price: 600,
      our_price: 600,
      usual_price: 600,
      cost_price: 500,
      quantity: 12,
      low_stock_threshold: 5,
      unit_category: 'WEIGHT',
      base_unit: 'kg',
      pricing_unit: 'kg',
      category_id: 'cat-1',
      is_active: true,
    },
  ]
  const mockResponse = {
    data: {
      data: mockProducts,
      meta: { total: 2 },
    },
  }
  return {
    productsService: {
      list: vi.fn().mockResolvedValue(mockResponse),
      posSearch: vi.fn().mockResolvedValue(mockResponse),
      posSync: vi.fn().mockResolvedValue({ data: { data: [], meta: { has_more: false } } }),
      posExact: vi.fn(),
      posBulk: vi.fn(),
      posGet: vi.fn(),
      getAll: vi.fn().mockResolvedValue(mockResponse),
      categories: vi.fn().mockResolvedValue({ data: { data: [] } }),
      getCategories: vi.fn().mockResolvedValue({ data: { data: [] } }),
      byBarcode: vi.fn(),
    },
  }
})

vi.mock('../services/customers', () => ({
  customersService: {
    getAll: vi.fn().mockResolvedValue({ data: { data: [] } }),
    list: vi.fn().mockResolvedValue({ data: { data: [] } }),
  },
}))

vi.mock('../services/sales', () => ({
  salesService: {
    create: vi.fn(),
  },
}))

vi.mock('../hooks/useSuccessBell', () => ({
  useSuccessBell: () => ({ play: vi.fn(), prime: vi.fn() }),
}))

const mockSettings = {
  currency_symbol: 'LKR',
  tax_rate: 0,
  store_name: 'Raja Food City',
}

const mockAuth = {
  user: { id: 'u1', name: 'Cashier', role: 'CASHIER' },
  logout: vi.fn(),
}

function CartItemHarness() {
  const [qty, setQty] = useState('1')
  const item = {
    product_id: 'prod-w1',
    name: 'Basmati Rice',
    price: 300,
    usual_price: 300,
    our_price: 300,
    cost_price: 240,
    unit_category: 'WEIGHT',
    unit: 'kg',
    base_unit: 'kg',
    pricing_unit: 'kg',
    quantity: qty,
    quantity_available: 50,
  }
  return (
    <SettingsContext.Provider value={mockSettings}>
      <CartItem
        item={item}
        index={0}
        allCartItems={[item]}
        onUpdate={(_, nextQty) => setQty(nextQty)}
        onRemove={() => {}}
      />
    </SettingsContext.Provider>
  )
}

function CartItemDraftHarness({ onUpdate }) {
  const item = {
    product_id: 'prod-w1',
    name: 'Basmati Rice',
    price: 300,
    usual_price: 300,
    our_price: 300,
    cost_price: 240,
    unit_category: 'WEIGHT',
    unit: 'kg',
    base_unit: 'kg',
    pricing_unit: 'kg',
    quantity: '1',
    quantity_available: 50,
  }
  return (
    <SettingsContext.Provider value={mockSettings}>
      <CartItem item={item} allCartItems={[item]} onUpdate={onUpdate} onRemove={() => {}} />
    </SettingsContext.Provider>
  )
}

function renderPOSPage() {
  return render(
    <MemoryRouter>
      <AuthContext.Provider value={mockAuth}>
        <SettingsContext.Provider value={mockSettings}>
          <CartProvider>
            <POSPage />
          </CartProvider>
        </SettingsContext.Provider>
      </AuthContext.Provider>
    </MemoryRouter>
  )
}

describe('POSPage & CartItem interactions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('places the cursor immediately after "." when "." is entered in the cart quantity box', () => {
    render(<CartItemHarness />)
    const qtyInput = screen.getByTestId('cart-qty-prod-w1')
    qtyInput.focus()
    expect(document.activeElement).toBe(qtyInput)

    fireEvent.change(qtyInput, { target: { value: '.' } })

    expect(qtyInput.value).toBe('0.')
    expect(qtyInput.selectionStart).toBe(2)
    expect(qtyInput.selectionEnd).toBe(2)
  })

  it('shows manual quantity edits immediately and commits once after typing settles', () => {
    vi.useFakeTimers()
    const onUpdate = vi.fn()
    render(<CartItemDraftHarness onUpdate={onUpdate} />)
    const qtyInput = screen.getByTestId('cart-qty-prod-w1')
    const start = performance.now()

    fireEvent.change(qtyInput, { target: { value: '2.5' } })

    const inputLatencyMs = performance.now() - start
    console.info(`Manual quantity input latency: ${inputLatencyMs.toFixed(2)} ms`)
    expect(qtyInput).toHaveValue('2.5')
    expect(inputLatencyMs).toBeLessThan(50)
    expect(onUpdate).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(80))
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate).toHaveBeenCalledWith('prod-w1', '2.5')
    vi.useRealTimers()
  })

  it('discards pending quantity drafts when the scanner accepts a barcode frame', () => {
    vi.useFakeTimers()
    const onUpdate = vi.fn()
    render(<CartItemDraftHarness onUpdate={onUpdate} />)
    const qtyInput = screen.getByTestId('cart-qty-prod-w1')

    fireEvent.change(qtyInput, { target: { value: '1234' } })
    act(() => qtyInput.dispatchEvent(new CustomEvent('pos:scanner-frame', { detail: { accepted: true, code: '1234' } })))
    expect(qtyInput).toHaveValue('1')

    act(() => vi.advanceTimersByTime(250))
    expect(onUpdate).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('moves the highlighted product suggestion with all four arrows', async () => {
    renderPOSPage()
    const searchInput = await screen.findByPlaceholderText(/Search by SKU, name, or scan barcode/i)
    await screen.findByTestId('product-card-prod-1')

    fireEvent.focus(searchInput)
    fireEvent.change(searchInput, { target: { value: 'Fresh' } })

    const firstSuggestion = await screen.findByTestId('search-dropdown-item-prod-2')
    const secondSuggestion = await screen.findByTestId('search-dropdown-item-prod-1')

    // First suggestion is selected with dark theme classes
    expect(firstSuggestion.className).toContain('from-slate-950')
    expect(firstSuggestion.className).toContain('via-blue-950')
    expect(firstSuggestion.className).toContain('to-indigo-950')
    expect(firstSuggestion.className).toContain('text-white')
    expect(secondSuggestion.className).not.toContain('from-slate-950')

    for (const key of ['ArrowRight', 'ArrowDown']) {
      fireEvent.keyDown(searchInput, { key })
      expect(secondSuggestion.className).toContain('from-slate-950')
      fireEvent.keyDown(searchInput, { key: key === 'ArrowRight' ? 'ArrowLeft' : 'ArrowUp' })
      expect(firstSuggestion.className).toContain('from-slate-950')
    }
  })

  it('adds rapid consecutive cached scans in order without dropping repeated scans', async () => {
    renderPOSPage()
    await screen.findByTestId('product-card-prod-1')

    const scan = (code) => {
      for (const key of code) fireEvent.keyDown(window, { key })
      fireEvent.keyDown(window, { key: 'Enter' })
    }

    scan('111111')
    scan('222222')
    scan('111111')

    await waitFor(() => {
      expect(screen.getByTestId('cart-qty-prod-1')).toHaveValue('2')
      expect(screen.getByTestId('cart-qty-prod-2')).toHaveValue('1')
    })
    const cartRows = [...document.querySelectorAll('[data-cart-item]')]
    expect(cartRows.map((row) => row.id)).toEqual(['cart-item-prod-1', 'cart-item-prod-2'])
    expect(cartRows[0]).toHaveClass('bg-gradient-to-br')
    expect(cartRows[1]).not.toHaveClass('bg-gradient-to-br')
  })

  it('targets the last scan with F3 and F4 regardless of focus or selected row', async () => {
    renderPOSPage()
    const milk = await screen.findByTestId('product-card-prod-1')
    const search = screen.getByPlaceholderText(/Search by SKU, name, or scan barcode/i)
    fireEvent.keyDown(search, { key: 'F4' })
    for (const code of ['111111', '222222', '111111']) {
      for (const key of code) fireEvent.keyDown(window, { key })
      fireEvent.keyDown(window, { key: 'Enter' })
    }
    await waitFor(() => expect(screen.getByTestId('cart-qty-prod-1')).toHaveValue('2'))
    const discount = screen.getByTestId('predefined-discount-toggle-prod-1')
    const wholesale = screen.getByTestId('wholesale-toggle-prod-1')
    const butterQty = screen.getByTestId('cart-qty-prod-2')
    fireEvent.focus(search)
    fireEvent.keyDown(search, { key: 'F4' })
    expect(discount).not.toBeChecked()
    fireEvent.keyDown(search, { key: 'F4', repeat: true })
    expect(discount).not.toBeChecked()
    fireEvent.focus(butterQty)
    fireEvent.keyDown(butterQty, { key: 'F4' })
    expect(discount).toBeChecked()
    fireEvent.keyDown(butterQty, { key: 'F3' })
    expect(wholesale).toBeChecked()
    expect(screen.getByTestId('wholesale-toggle-prod-2')).not.toBeChecked()
    fireEvent.keyDown(milk, { key: 'F3' })
    expect(wholesale).not.toBeChecked()

    fireEvent.click(screen.getByTitle('Clear cart'))
    fireEvent.keyDown(window, { key: 'F3' })
    expect(wholesale).not.toBeChecked()
    fireEvent.click(screen.getByText('Keep bill'))

    fireEvent.click(document.querySelector('#cart-item-prod-1 [title="Remove item"]'))
    fireEvent.keyDown(search, { key: 'F3' })
    expect(screen.getByTestId('wholesale-toggle-prod-2')).toBeChecked()
    fireEvent.click(screen.getByTitle('Clear cart'))
    fireEvent.click(screen.getByText('Clear bill'))
    fireEvent.keyDown(search, { key: 'F4' })
    expect(screen.queryByText('Clear this bill?')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cart-qty-prod-2')).not.toBeInTheDocument()
  })

  it('keeps a barcode scan out of a focused cart quantity input', async () => {
    renderPOSPage()
    await screen.findByTestId('product-card-prod-1')
    const scanAtWindow = (code) => {
      for (const key of code) fireEvent.keyDown(window, { key })
      fireEvent.keyDown(window, { key: 'Enter' })
    }
    scanAtWindow('111111')
    const milkQty = await screen.findByTestId('cart-qty-prod-1')
    expect(milkQty).toHaveValue('1')
    milkQty.focus()
    milkQty.select()

    for (const key of '222222') fireEvent.keyDown(milkQty, { key })
    fireEvent.keyDown(milkQty, { key: 'Enter' })

    await waitFor(() => expect(screen.getByTestId('cart-qty-prod-2')).toHaveValue('1'))
    expect(milkQty).toHaveValue('1')
  })
})
