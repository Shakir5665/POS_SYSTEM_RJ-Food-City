import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import DashboardPage from '../pages/DashboardPage'
import InventoryPage from '../pages/InventoryPage'
import { productsService } from '../services/products'
import { inventoryService } from '../services/inventory'
import { reportsService } from '../services/reports'

vi.mock('../layouts/DashboardLayout', () => ({ DashboardLayout: ({ children }) => children }))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({}) }))
vi.mock('../utils/realtime', () => ({
  subscribeRealtimeEvents: () => () => {},
  broadcastRealtimeEvent: vi.fn(),
}))
vi.mock('../services/reports', () => ({ reportsService: { dashboard: vi.fn() } }))
vi.mock('../services/products', () => ({ productsService: { get: vi.fn() } }))
vi.mock('../services/inventory', () => ({
  inventoryService: { list: vi.fn(), lowStock: vi.fn(), restock: vi.fn() },
}))

const product = { id: 'p-2', name: 'Rice', sku: 'R2', quantity: 2, base_unit: 'kg' }

function Location() {
  return <output data-testid="query">{useLocation().search}</output>
}

beforeEach(() => {
  vi.clearAllMocks()
  reportsService.dashboard.mockResolvedValue({ data: { inventory: { low_stock: [product] } } })
  const empty = { data: { data: [], meta: { total: 0, total_pages: 1 } } }
  inventoryService.list.mockResolvedValue(empty)
  inventoryService.lowStock.mockResolvedValue(empty)
  productsService.get.mockResolvedValue({ data: { data: { ...product, quantity: 4 } } })
})

async function clickAlert() {
  render(
    <MemoryRouter>
      <Location />
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
      </Routes>
    </MemoryRouter>
  )
  const link = await screen.findByRole('link', { name: /Adjust stock for Rice/i })
  expect(productsService.get).not.toHaveBeenCalled()
  fireEvent.click(link)
  return within(await screen.findByRole('dialog', { name: 'Adjust Stock' }))
}

it('restocks the selected product with fresh details even when absent from the list', async () => {
  const dialog = await clickAlert()
  const quantity = await dialog.findByLabelText('Quantity to Add (kg)')
  expect(quantity).toHaveFocus()
  expect(dialog.getByText('Rice')).toBeInTheDocument()
  expect(dialog.getByText(/4.*kg/)).toBeInTheDocument()
  expect(productsService.get).toHaveBeenCalledWith('p-2', expect.anything())
  expect(inventoryService.restock).not.toHaveBeenCalled()
  fireEvent.change(quantity, { target: { value: '3' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Restock' }))
  await screen.findByText('?tab=low')
  expect(inventoryService.restock).toHaveBeenCalledWith(expect.objectContaining({
    product_id: 'p-2', quantity: 3, unit: 'kg',
  }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('clears the product link on cancel without changing stock', async () => {
  const dialog = await clickAlert()
  fireEvent.click(await dialog.findByRole('button', { name: 'Cancel' }))
  expect(screen.getByTestId('query').textContent).toBe('?tab=low')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(inventoryService.restock).not.toHaveBeenCalled()
})

it('does not allow restocking an unavailable product', async () => {
  productsService.get.mockRejectedValueOnce(new Error())
  const dialog = await clickAlert()
  expect(await dialog.findByRole('alert')).toHaveTextContent('Could not load')
  expect(dialog.queryByRole('spinbutton')).toBeNull()
})
