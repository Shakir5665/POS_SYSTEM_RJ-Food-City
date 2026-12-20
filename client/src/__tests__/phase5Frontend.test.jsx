import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MigrationPage from '../pages/MigrationPage'
import SalesPage from '../pages/SalesPage'
import CustomersPage from '../pages/CustomersPage'
import { customersService } from '../services/customers'
import PurchasesPage from '../pages/PurchasesPage'
import ReportsPage from '../pages/ReportsPage'
import InventoryPage from '../pages/InventoryPage'
import FinancePage from '../pages/FinancePage'
import { migrationService } from '../services/migration'
import { returnsService } from '../services/returns'
import { stockAdjustmentService } from '../services/stockAdjustment'
import { salesService } from '../services/sales'
import { purchasesService } from '../services/purchases'
import { reportsService } from '../services/reports'
import { inventoryService } from '../services/inventory'
import { productsService } from '../services/products'
import { suppliersService } from '../services/suppliers'
import { financeService } from '../services/finance'

// Mock services
vi.mock('../services/payments', () => ({
  paymentsService: { unmatched: async () => ({ data: { data: [] } }) },
}))
vi.mock('../services/customers', () => ({ customersService: { list: vi.fn() } }))

vi.mock('../services/finance', () => ({
  financeService: {
    categories: vi.fn(),
    summary: vi.fn(),
    expenses: vi.fn(),
    createExpense: vi.fn(),
  },
}))

vi.mock('../services/migration', () => ({
  migrationService: {
    getStatus: vi.fn(),
    listBatches: vi.fn(),
    getBatch: vi.fn(),
    listIssues: vi.fn(),
  },
}))

vi.mock('../services/returns', () => ({
  returnsService: {
    getSaleEligibility: vi.fn(),
    createSalesReturn: vi.fn(),
    listSalesReturns: vi.fn(),
    getSalesReturn: vi.fn(),
    getPurchaseEligibility: vi.fn(),
    createPurchaseReturn: vi.fn(),
    listPurchaseReturns: vi.fn(),
    getPurchaseReturn: vi.fn(),
  },
}))

vi.mock('../services/stockAdjustment', () => ({
  stockAdjustmentService: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
  },
}))

vi.mock('../services/sales', () => ({
  salesService: {
    list: vi.fn(),
    get: vi.fn(),
    refund: vi.fn(),
  },
}))

vi.mock('../services/purchases', () => ({
  purchasesService: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    receive: vi.fn(),
  },
}))

vi.mock('../services/reports', () => ({
  reportsService: {
    salesSummary: vi.fn(),
    purchasesSummary: vi.fn(),
    salesReturns: vi.fn(),
    purchaseReturns: vi.fn(),
    salesByDay: vi.fn(),
    topProducts: vi.fn(),
    categoryPerformance: vi.fn(),
    cashierPerformance: vi.fn(),
    profit: vi.fn(),
    financialStatement: vi.fn(),
  },
}))

vi.mock('../services/inventory', () => ({
  inventoryService: {
    list: vi.fn(),
    lowStock: vi.fn().mockResolvedValue({ data: { data: [] } }),
    adjust: vi.fn(),
    restock: vi.fn(),
    log: vi.fn(),
  },
}))

vi.mock('../services/products', () => ({
  productsService: {
    list: vi.fn(),
  },
}))

vi.mock('../services/suppliers', () => ({
  suppliersService: {
    list: vi.fn().mockResolvedValue({ data: { data: [] } }),
    create: vi.fn(),
    update: vi.fn(),
  },
}))

// Mock Auth
vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'usr-1', full_name: 'Test Admin', role: 'ADMIN' },
    isAuthenticated: true,
    isLoading: false,
    logout: vi.fn(),
  }),
}))

// Mock Settings
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({
    currency_symbol: 'LKR',
  }),
}))

describe('Phase 5 Frontend Comprehensive Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })


  describe('2. Migration Engine & Dashboard (MigrationPage)', () => {
    it('renders audit batches, unresolved mappings alert, and locked Excel dropzone', async () => {
      migrationService.listBatches.mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'batch-1',
              batch_number: 'BATCH-20261122-001',
              entity_type: 'PRODUCT',
              source_file: 'legacy_data_template.xlsx',
              file_checksum: 'b392557f09df3dd191aed9f178f89722d10a44b43294949c670e53f24bac03a4',
              total_records: 120,
              successful_records: 120,
              failed_records: 0,
              status: 'COMPLETED',
              created_at: new Date().toISOString(),
            },
          ],
        },
      })

      migrationService.listIssues.mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'iss-1',
              severity: 'ERROR',
              entity_type: 'EXPENSE',
              legacy_id: 'EXP-005',
              issue_code: 'UNRESOLVED_CATEGORY_MAPPING',
              description: 'Expense category "home" has no mapping',
            },
          ],
        },
      })

      migrationService.getStatus.mockResolvedValueOnce({
        data: {
          data: { total_batches: 1, total_records: 120 },
        },
      })

      render(
        <MemoryRouter>
          <MigrationPage />
        </MemoryRouter>
      )

      expect(screen.getByText('Universal Excel Import')).toBeInTheDocument()
      expect(screen.getAllByText(/Migration Batches/i).length).toBeGreaterThan(0)
      expect(screen.getByText(/Issues & Unresolved Mappings/i)).toBeInTheDocument()
      expect(screen.queryByText(/Excel Import \(Phase 4B Readiness\)/i)).not.toBeInTheDocument()

      // Switch to Issues tab to verify known unresolved mappings alert
      fireEvent.click(screen.getByText(/Issues & Unresolved Mappings/i))
      expect(screen.getByText(/Known Unresolved Legacy Mappings/i)).toBeInTheDocument()
      expect(screen.getByText(/Expense Category ID 5/i)).toBeInTheDocument()
      expect(screen.getByText(/Orphan Sub-Records/i)).toBeInTheDocument()
    })
  })

  it('keeps customer totals visible when a search has no matches', async () => {
    const totals = { active_total: 42, archived_total: 3, page: 1 }
    customersService.list
      .mockResolvedValueOnce({ data: { data: [], meta: { ...totals, total: 42, total_pages: 3 } } })
      .mockResolvedValueOnce({ data: { data: [], meta: { ...totals, total: 0, total_pages: 0 } } })
    render(<MemoryRouter><CustomersPage /></MemoryRouter>)
    expect(await screen.findByRole('tab', { name: 'Active Customers 42' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } })
    expect(await screen.findByText('0 matches')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Active Customers 42' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Archived 3' })).toBeInTheDocument()
  })

  describe('3. Sales Management & Sales Returns (SalesPage)', () => {
    it('combines the payment method with dates and resets both filters', async () => {
      salesService.list.mockResolvedValue({ data: { data: [], meta: { page: 1, total_pages: 1 } } })
      render(<MemoryRouter><SalesPage /></MemoryRouter>)
      const method = screen.getByRole('combobox', { name: 'Payment method' })
      expect(Array.from(method.options, option => option.value)).toEqual(['', 'CASH', 'CREDIT'])
      expect(method).toHaveValue('')
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
      for (const value of ['CASH', 'CREDIT']) {
        fireEvent.change(method, { target: { value } })
        await waitFor(() => expect(salesService.list).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 1, payment_method: value, start_date: '2026-12-01' }),
          expect.anything()
        ))
      }
      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
      expect(method).toHaveValue('')
      expect(salesService.list.mock.lastCall[0].payment_method).toBeUndefined()
      expect(salesService.list.mock.lastCall[0].start_date).toBeUndefined()
    })

    it('displays legacy badge and opens return modal with eligibility', async () => {
      salesService.list.mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'sale-1',
              transaction_id: 'TXN-1001',
              sale_date: '2026-11-20T10:00:00.000Z',
              created_at: '2026-11-20T10:00:00.000Z',
              total_amount: 150.0,
              payment_status: 'COMPLETED',
              payment_method: 'CASH',
              is_legacy_import: false,
              user: { full_name: 'Cashier Alice' },
              customer: { name: 'Bob' },
            },
            {
              id: 'sale-legacy',
              transaction_id: 'TXN-LEGACY-01',
              sale_date: '2021-05-10T10:00:00.000Z',
              created_at: '2021-05-10T10:00:00.000Z',
              total_amount: 50.0,
              payment_status: 'COMPLETED',
              payment_method: 'CASH',
              is_legacy_import: true,
              user: { full_name: 'Migrated User' },
              customer: { name: 'Charlie' },
            },
          ],
          meta: { page: 1, total_pages: 1 },
        },
      })

      returnsService.getSaleEligibility.mockResolvedValueOnce({
        data: {
          data: {
            sale: { id: 'sale-1', transaction_id: 'TXN-1001' },
            items: [
              {
                sale_item_id: 'si-1',
                product_id: 'prod-1',
                product_name: 'Fresh Milk',
                product_sku: 'MILK-01',
                quantity_sold: '3',
                returned_quantity: '0',
                remaining_quantity: '3',
                unit_price: 50.0,
              },
            ],
          },
        },
      })

      render(
        <MemoryRouter>
          <SalesPage />
        </MemoryRouter>
      )

      await waitFor(() => {
        expect(screen.getByText('TXN-1001')).toBeInTheDocument()
        expect(screen.getByText('TXN-LEGACY-01')).toBeInTheDocument()
        expect(screen.getByText('Legacy Import')).toBeInTheDocument()
      })

      // Click Action menu on live sale and choose Process Return
      const actionBtn = screen.getByTestId('sale-actions-sale-1')
      fireEvent.click(actionBtn)

      const processReturnBtn = await screen.findByTestId('action-process-return')
      fireEvent.click(processReturnBtn)

      await waitFor(() => {
        expect(screen.getByText(/Process Customer Return: TXN-1001/i)).toBeInTheDocument()
        expect(screen.getByText('Fresh Milk')).toBeInTheDocument()
        expect(screen.getByText('MILK-01')).toBeInTheDocument()
      })
    })

    it('renders Sales Returns History tab and lists past customer returns', async () => {
      salesService.list.mockResolvedValueOnce({ data: { data: [], meta: { page: 1, total_pages: 1 } } })
      returnsService.listSalesReturns.mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'sr-1',
              return_number: 'SR-20261122-0001',
              return_date: '2026-11-22T10:30:00.000Z',
              sale: { transaction_id: 'TXN-1001' },
              customer: { name: 'Bob' },
              total_refund_amount: 50.0,
              refund_status: 'COMPLETED',
              user: { full_name: 'Manager Dave' },
            },
          ],
          meta: { page: 1, total_pages: 1 },
        },
      })

      render(
        <MemoryRouter>
          <SalesPage />
        </MemoryRouter>
      )

      // Switch to Sales Returns History tab
      fireEvent.click(screen.getByText('Sales Returns History'))

      await waitFor(() => {
        expect(screen.getByText('SR-20261122-0001')).toBeInTheDocument()
        expect(screen.getByText('Manager Dave')).toBeInTheDocument()
      })
    })
  })

  describe('4. Purchases Management & Vendor Returns (PurchasesPage)', () => {
    it('selects an uncached exact SKU ahead of partial SKU, name and barcode matches', async () => {
      const exact = { id: 'exact', sku: '0012', name: 'Tea' }
      const partial = { id: 'partial', sku: 'LOT-0012', name: 'Coffee' }
      const name = { id: 'name', sku: 'OTHER', name: '0012' }
      const barcode = { id: 'barcode', sku: 'BEANS', name: 'Beans', barcode: '0012' }
      purchasesService.list.mockResolvedValueOnce({ data: { data: [] } })
      suppliersService.list.mockResolvedValueOnce({ data: { data: [] } })
      productsService.list
        .mockResolvedValueOnce({ data: { data: [name, barcode, partial], meta: { total: 4 } } })
        .mockResolvedValueOnce({ data: { data: [exact, partial, barcode, name] } })

      render(<MemoryRouter><PurchasesPage /></MemoryRouter>)
      fireEvent.click(screen.getByRole('button', { name: /New Purchase Order/i }))
      const order = await screen.findByRole('dialog', { name: 'Create New Purchase Order' })
      const picker = within(order).getByPlaceholderText(/Search by SKU/)
      fireEvent.change(picker, { target: { value: '0012' } })
      const options = await within(order).findAllByRole('option', { name: /SKU:/ })
      expect(options).toHaveLength(4)
      expect(options[0]).toHaveTextContent('Tea')
      expect(options[1]).toHaveTextContent('Coffee')
      fireEvent.keyDown(picker, { key: 'Enter' })
      expect(within(order).getByText('Tea')).toBeVisible()
      expect(picker).not.toBeInTheDocument()
    })

    it('adds, edits, and removes suppliers while preserving the purchase draft', async () => {
      const response = (data) => ({ data: { data } })
      const supplier = { id: 'supplier-2', name: 'New Supplier Ltd.' }
      purchasesService.list.mockResolvedValueOnce(response([]))
      productsService.list.mockResolvedValueOnce(response([]))
      suppliersService.list.mockResolvedValueOnce(response([{ id: 'supplier-1', name: 'Existing Supplier' }]))
      suppliersService.create.mockResolvedValueOnce(response(supplier))
      suppliersService.update
        .mockResolvedValueOnce(response({ ...supplier, name: 'Renamed Supplier' }))
        .mockResolvedValueOnce(response({ ...supplier, is_active: false }))

      render(<MemoryRouter><PurchasesPage /></MemoryRouter>)
      fireEvent.click(screen.getByRole('button', { name: /New Purchase Order/i }))
      const purchase = await screen.findByRole('dialog', { name: 'Create New Purchase Order' })
      const notes = within(purchase).getByPlaceholderText('e.g. Expected Friday batch')
      fireEvent.change(notes, { target: { value: 'Keep the order draft' } })

      fireEvent.click(within(purchase).getByRole('button', { name: '+ New Supplier' }))
      expect(screen.getByLabelText(/Supplier Name/)).toHaveValue('')
      fireEvent.change(screen.getByLabelText(/Supplier Name/), { target: { value: supplier.name } })
      fireEvent.click(screen.getByRole('button', { name: 'Add Supplier' }))
      const selectSupplier = () => within(purchase).getByRole('combobox', { name: /Supplier/ })
      await waitFor(() => expect(selectSupplier()).toHaveValue(supplier.name))
      expect(suppliersService.create).toHaveBeenCalledWith(expect.objectContaining({ name: supplier.name }))

      fireEvent.click(within(purchase).getByRole('button', { name: 'Edit supplier' }))
      expect(screen.getByLabelText(/Supplier Name/)).toHaveValue(supplier.name)
      fireEvent.change(screen.getByLabelText(/Supplier Name/), { target: { value: 'Renamed Supplier' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
      await waitFor(() => expect(selectSupplier()).toHaveDisplayValue('Renamed Supplier'))

      fireEvent.click(within(purchase).getByRole('button', { name: 'Delete supplier' }))
      const confirm = screen.getByRole('dialog', { name: 'Delete Supplier' })
      expect(suppliersService.update).toHaveBeenCalledTimes(1)
      fireEvent.click(within(confirm).getByRole('button', { name: 'Delete Supplier' }))
      await waitFor(() => expect(selectSupplier()).toHaveValue(''))
      expect(suppliersService.update).toHaveBeenLastCalledWith(supplier.id, { is_active: false })
      fireEvent.focus(selectSupplier())
      expect(within(purchase).queryByRole('option', { name: 'Renamed Supplier' })).not.toBeInTheDocument()
      expect(notes).toBeVisible()
      expect(notes).toHaveValue('Keep the order draft')
      expect(purchasesService.create).not.toHaveBeenCalled()
    })

    it('suggests suppliers beyond the initial list and selects by keyboard', async () => {
      const response = (data) => ({ data: { data } })
      purchasesService.list.mockResolvedValueOnce(response([]))
      productsService.list.mockResolvedValueOnce(response([]))
      suppliersService.list
        .mockResolvedValueOnce(response([{ id: 'supplier-1', name: 'Lanka Stores', phone: '0771112222' }]))
        .mockResolvedValueOnce(response([{ id: 'supplier-201', name: 'Lanka Stores', email: 'east@example.com' }]))

      render(<MemoryRouter><PurchasesPage /></MemoryRouter>)
      fireEvent.click(screen.getByRole('button', { name: /New Purchase Order/i }))
      const order = await screen.findByRole('dialog', { name: 'Create New Purchase Order' })
      const picker = within(order).getByRole('combobox', { name: /Supplier/ })
      fireEvent.change(picker, { target: { value: 'east@example.com' } })
      expect(await within(order).findByRole('option', { name: /east@example.com/ })).toBeVisible()
      expect(suppliersService.list).toHaveBeenLastCalledWith(
        { search: 'east@example.com', per_page: 10, is_active: true },
        expect.any(AbortSignal),
      )
      fireEvent.keyDown(picker, { key: 'ArrowDown' })
      fireEvent.keyDown(picker, { key: 'Enter' })
      expect(picker).toHaveValue('Lanka Stores')
      fireEvent.click(within(order).getByRole('button', { name: 'Edit supplier' }))
      expect(screen.getByLabelText('Email')).toHaveValue('east@example.com')
      expect(purchasesService.create).not.toHaveBeenCalled()
    })

    it('displays purchase orders, legacy import badge, and opens vendor return modal', async () => {
      purchasesService.list.mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'po-1',
              purchase_number: 'PO-20261120-001',
              purchase_date: '2026-11-20T09:00:00.000Z',
              created_at: '2026-11-20T09:00:00.000Z',
              total_amount: 500.0,
              amount_paid: 500.0,
              balance_due: 0,
              status: 'RECEIVED',
              payment_status: 'COMPLETED',
              is_legacy_import: false,
              supplier: { name: 'Nestle Supplier' },
              items: [{ id: 'pi-1' }],
            },
            {
              id: 'po-legacy',
              purchase_number: 'PO-LEGACY-01',
              purchase_date: '2021-04-10T09:00:00.000Z',
              created_at: '2021-04-10T09:00:00.000Z',
              total_amount: 300.0,
              amount_paid: 300.0,
              balance_due: 0,
              status: 'RECEIVED',
              payment_status: 'COMPLETED',
              is_legacy_import: true,
              supplier: { name: 'Historical Supplier' },
              items: [{ id: 'pi-leg' }],
            },
          ],
          meta: { page: 1, total_pages: 1, total: 2 },
        },
      })

      returnsService.getPurchaseEligibility.mockResolvedValueOnce({
        data: {
          data: {
            purchase: { id: 'po-1', purchase_number: 'PO-20261120-001' },
            items: [
              {
                purchase_item_id: 'pi-1',
                product_id: 'prod-1',
                product_name: 'Nestle Coffee',
                product_sku: 'NES-01',
                quantity_received: '10',
                returned_quantity: '0',
                remaining_quantity: '10',
                available_stock: 8,
                unit_cost: 50.0,
              },
            ],
          },
        },
      })

      render(
        <MemoryRouter>
          <PurchasesPage />
        </MemoryRouter>
      )

      await waitFor(() => {
        expect(screen.getByText('PO-20261120-001')).toBeInTheDocument()
        expect(screen.getByText('PO-LEGACY-01')).toBeInTheDocument()
        expect(screen.getByText('Legacy Import')).toBeInTheDocument()
      })

      // Click Return on live received purchase
      const returnButtons = screen.getAllByRole('button', { name: /^Return$/i })
      expect(returnButtons.length).toBe(1) // Only on live received PO, not legacy
      fireEvent.click(returnButtons[0])

      await waitFor(() => {
        expect(screen.getByText(/Return Goods to Supplier: PO-20261120-001/i)).toBeInTheDocument()
        expect(screen.getByText('Nestle Coffee')).toBeInTheDocument()
        expect(screen.getByText('NES-01')).toBeInTheDocument()
      })
    })

    it('renders Purchase Returns History tab and lists past supplier returns', async () => {
      purchasesService.list.mockResolvedValueOnce({ data: { data: [], meta: { page: 1, total_pages: 1, total: 0 } } })
      returnsService.listPurchaseReturns.mockResolvedValueOnce({
        data: {
          data: [
            {
              id: 'pr-1',
              return_number: 'PR-20261122-0001',
              return_date: '2026-11-22T11:00:00.000Z',
              purchase: { purchase_number: 'PO-20261120-001' },
              supplier: { name: 'Nestle Supplier' },
              total_amount: 100.0,
              settlement_status: 'PENDING',
              user: { full_name: 'Manager Dave' },
            },
          ],
          meta: { page: 1, total_pages: 1, total: 1 },
        },
      })

      render(
        <MemoryRouter>
          <PurchasesPage />
        </MemoryRouter>
      )

      // Switch to Purchase Returns History tab
      fireEvent.click(screen.getByText('Purchase Returns History'))

      await waitFor(() => {
        expect(screen.getByText('PR-20261122-0001')).toBeInTheDocument()
        expect(screen.getByText('PENDING')).toBeInTheDocument()
      })
    })
  })

  it('suggests categories for filtering and recording expenses', async () => {
    financeService.categories.mockResolvedValue({ data: { data: [
      { id: 'rent', name: 'Rent' },
      { id: 'utilities', name: 'Utilities' },
    ] } })
    financeService.summary.mockResolvedValue({ data: { data: null } })
    financeService.expenses.mockResolvedValue({ data: { data: [] } })
    financeService.createExpense.mockResolvedValue({})

    render(<MemoryRouter><FinancePage /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Operating Expenses' }))
    const filter = screen.getByRole('combobox', { name: 'Category' })
    fireEvent.change(filter, { target: { value: 'uti' } })
    fireEvent.click(await screen.findByRole('option', { name: 'Utilities' }))
    await waitFor(() => expect(financeService.expenses).toHaveBeenLastCalledWith(
      expect.objectContaining({ category_id: 'utilities' }),
      expect.any(AbortSignal),
    ))
    const requestsBeforeTyping = financeService.expenses.mock.calls.length
    const priorSignal = financeService.expenses.mock.lastCall[1]
    const searchInput = screen.getByLabelText('Search expenses')
    for (const value of ['p', 'po', 'power']) {
      fireEvent.change(searchInput, { target: { value } })
    }
    expect(searchInput).toHaveValue('power')
    await waitFor(() => expect(financeService.expenses).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'power', category_id: 'utilities' }),
      expect.any(AbortSignal),
    ))
    expect(financeService.expenses.mock.calls.length).toBe(requestsBeforeTyping + 1)
    expect(priorSignal.aborted).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '+ Record Expense' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Record Operating Expense' }))
    const picker = dialog.getByRole('combobox', { name: /Expense Category/ })
    fireEvent.change(picker, { target: { value: 'uti' } })
    expect(dialog.getByRole('option', { name: 'Utilities' })).toBeVisible()
    fireEvent.keyDown(picker, { key: 'ArrowDown' })
    fireEvent.keyDown(picker, { key: 'Enter' })
    fireEvent.change(dialog.getByLabelText(/Amount/), { target: { value: '75' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Record Expense' }))
    await waitFor(() => expect(financeService.createExpense).toHaveBeenCalledWith(
      expect.objectContaining({ category_id: 'utilities', amount: 75 }),
    ))
  })

  describe('5. Reports & Analytics (ReportsPage)', () => {
    it('displays gross sales, sales returns, and net sales revenue on summary tab', async () => {
      reportsService.salesSummary.mockResolvedValueOnce({
        data: {
          gross_sales: 1000.0,
          sales_returns: 200.0,
          sales_return_count: 2,
          net_sales: 800.0,
          total_revenue: 1000.0,
          transaction_count: 10,
          average_sale: 100.0,
          total_discount: 10.0,
          total_tax: 0.0,
        },
      })

      render(
        <MemoryRouter>
          <ReportsPage />
        </MemoryRouter>
      )

      await waitFor(() => {
        expect(screen.getByText('Gross Sales')).toBeInTheDocument()
        expect(screen.getByText('Sales Returns (Refunds)')).toBeInTheDocument()
        expect(screen.getByText('Net Sales Revenue')).toBeInTheDocument()
      })
    })

    it('switches to Purchases Summary tab and displays net purchases KPIs', async () => {
      reportsService.salesSummary.mockResolvedValueOnce({ data: {} })
      reportsService.purchasesSummary.mockResolvedValueOnce({
        data: {
          gross_purchases: 5000.0,
          purchase_returns: 500.0,
          return_count: 1,
          net_purchases: 4500.0,
          order_count: 5,
          average_order: 1000.0,
        },
      })

      render(
        <MemoryRouter>
          <ReportsPage />
        </MemoryRouter>
      )

      fireEvent.click(screen.getByText('Purchases Summary'))

      await waitFor(() => {
        expect(screen.getByText('Gross Purchases')).toBeInTheDocument()
        expect(screen.getByText('Purchase Returns (Defects)')).toBeInTheDocument()
        expect(screen.getByText('Net Purchases Cost')).toBeInTheDocument()
      })
    })
  })

  describe('6. Stock Adjustment View Switcher (InventoryPage)', () => {
    it('renders stock adjustments view switcher and displays adjustment history', async () => {
      inventoryService.list.mockResolvedValue({
        data: { data: [], meta: { page: 1, total_pages: 1, total: 0 } },
      })
      stockAdjustmentService.list.mockResolvedValue({
        data: {
          data: [
            {
              id: 'adj-1',
              adjustment_number: 'ADJ-20261122-001',
              adjustment_type: 'RECONCILIATION',
              adjustment_date: '2026-11-22T08:00:00.000Z',
              user: { full_name: 'Inventory Manager' },
              items: [{ id: 'ai-1', quantity_change: 5, product: { name: 'Item 1' } }],
            },
          ],
          meta: { page: 1, total_pages: 1 },
        },
      })

      render(
        <MemoryRouter>
          <InventoryPage />
        </MemoryRouter>
      )

      expect(screen.getByText('Stock Balances')).toBeInTheDocument()
      expect(screen.getByText('Stock Adjustments')).toBeInTheDocument()

      // Switch to Stock Adjustments tab
      fireEvent.click(screen.getByRole('button', { name: /Stock Adjustments/i }))

      await waitFor(() => {
        expect(screen.getByText('ADJ-20261122-001')).toBeInTheDocument()
        expect(screen.queryByText(/New Adjustment/i)).not.toBeInTheDocument()
      })
    })
  })
})
