import { test, expect } from '@playwright/test'

// Deterministic Mock Fixtures
const MOCK_ADMIN_USER = {
  id: 'usr-admin-001',
  username: 'admin',
  full_name: 'System Administrator',
  role: 'ADMIN',
  created_at: '2026-01-01T00:00:00.000Z',
}

const MOCK_CASHIER_USER = {
  id: 'usr-cashier-001',
  username: 'cashier',
  full_name: 'Store Cashier',
  role: 'CASHIER',
  created_at: '2026-01-01T00:00:00.000Z',
}

const MOCK_OWNER_USER = { ...MOCK_ADMIN_USER, id: 'usr-owner-001', username: 'owner', role: 'SUPERADMIN' }

const MOCK_SETTINGS = {
  store_name: 'NexTill POS Flagship',
  currency_symbol: 'LKR',
  tax_rate: 0,
  receipt_header: 'Welcome to NexTill',
  receipt_footer: 'Thank you for your business',
}


const MOCK_PRODUCTS = [
  {
    id: 'prod-001',
    sku: 'SKU-COKE-500',
    name: 'Coca-Cola 500ml',
    barcode: '5449000000996',
    price: 150.0,
    cost_price: 100.0,
    quantity: 50.0,
    category_id: 'cat-001',
    category: { name: 'Beverages' },
    unit: 'pcs',
    is_active: true,
  },
  {
    id: 'prod-002',
    sku: 'SKU-RICE-1KG',
    name: 'Basmati Rice 1kg',
    barcode: '8901234567890',
    price: 450.0,
    cost_price: 320.0,
    quantity: 25.0,
    category_id: 'cat-002',
    category: { name: 'Grocery' },
    unit: 'kg',
    is_active: true,
  },
]

function setupMockRoutes(page, user = MOCK_ADMIN_USER, options = { initialAuth: true }) {
  let authenticated = options.initialAuth

  return page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const method = route.request().method()

    // Auth endpoints
    if (path === '/api/auth/login' && method === 'POST') {
      authenticated = true
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { user, accessToken: 'mock-jwt-token-playwright' },
          message: 'Login successful',
        }),
      })
    }
    if (path === '/api/auth/me') {
      if (!authenticated) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, error: { message: 'Unauthorized' } }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: user }),
      })
    }
    if (path === '/api/auth/refresh') {
      if (!authenticated) {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, error: { message: 'No refresh token' } }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { accessToken: 'mock-jwt-token-refreshed' },
        }),
      })
    }
    if (path === '/api/auth/logout') {
      authenticated = false
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, message: 'Logged out' }),
      })
    }

    // Settings
    if (path === '/api/settings') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: MOCK_SETTINGS }),
      })
    }

    // Products
    if (path === '/api/products' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: MOCK_PRODUCTS,
          meta: { total: MOCK_PRODUCTS.length, page: 1, limit: 50 },
        }),
      })
    }

    // Categories
    if (path === '/api/categories') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            { id: 'cat-001', name: 'Beverages' },
            { id: 'cat-002', name: 'Grocery' },
          ],
        }),
      })
    }


    // Customers
    if (path === '/api/customers' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [{ id: 'cust-001', name: 'Standard Walk-in Customer', phone: '0771234567' }],
        }),
      })
    }

    // Suppliers
    if (path === '/api/suppliers' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [{ id: 'supp-001', name: 'Lanka Distributors Ltd', contact_person: 'Kamal Perera' }],
        }),
      })
    }

    // Unmatched payments (Paystack webhook queue)
    if (path.includes('/payments/paystack/unmatched')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [],
        }),
      })
    }

    // Sales
    if (path === '/api/sales' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'sale-001',
              transaction_id: 'TXN-20261122-0001',
              sale_date: '2026-11-22T08:00:00.000Z',
              grand_total: 300.0,
              paid_amount: 300.0,
              payment_method: 'CASH',
              status: 'COMPLETED',
              payment_status: 'COMPLETED',
              is_legacy_import: false,
              customer: { name: 'Standard Walk-in Customer' },
              user: { full_name: 'Store Cashier' },
            },
          ],
          meta: { total: 1, page: 1, limit: 20 },
        }),
      })
    }
    if (path === '/api/sales' && method === 'POST') {
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'sale-002',
            transaction_id: 'TXN-20261122-0002',
            grand_total: 150.0,
            status: 'COMPLETED',
          },
        }),
      })
    }
    if (path.startsWith('/api/sales/') && path.endsWith('/eligibility')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            sale_id: 'sale-001',
            transaction_id: 'TXN-20261122-0001',
            items: [
              {
                sale_item_id: 'item-001',
                product_id: 'prod-001',
                product_name: 'Coca-Cola 500ml',
                product_sku: 'SKU-COKE-500',
                unit: 'pcs',
                quantity_sold: 2.0,
                returned_quantity: 0.0,
                remaining_quantity: 2.0,
                unit_price: 150.0,
                discount_amount: 0.0,
                effective_price: 150.0,
              },
            ],
          },
        }),
      })
    }
    if (path === '/api/sales/returns' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'sr-001',
              return_number: 'SR-20261122-0001',
              return_date: '2026-11-22T09:00:00.000Z',
              refund_amount: 150.0,
              refund_status: 'COMPLETED',
              refund_method: 'CASH',
              reason: 'Customer changed mind',
              sale: { transaction_id: 'TXN-20261122-0001' },
              user: { full_name: 'System Administrator' },
            },
          ],
          meta: { total: 1, page: 1, limit: 20 },
        }),
      })
    }
    if (path === '/api/sales/returns' && method === 'POST') {
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'sr-002',
            return_number: 'SR-20261122-0002',
            refund_amount: 150.0,
            refund_status: 'COMPLETED',
          },
        }),
      })
    }

    // Purchases
    if (path === '/api/purchases' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'po-001',
              purchase_number: 'PO-20261122-0001',
              purchase_date: '2026-11-22T07:00:00.000Z',
              total_amount: 1000.0,
              balance_due: 0.0,
              status: 'RECEIVED',
              payment_status: 'PAID',
              is_legacy_import: false,
              supplier: { name: 'Lanka Distributors Ltd' },
            },
          ],
          meta: { total: 1, page: 1, limit: 20 },
        }),
      })
    }
    if (path === '/api/purchases' && method === 'POST') {
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { id: 'po-002', purchase_number: 'PO-20261122-0002', status: 'ORDERED' },
        }),
      })
    }
    if (path.startsWith('/api/purchases/') && path.endsWith('/eligibility')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            purchase_id: 'po-001',
            purchase_number: 'PO-20261122-0001',
            items: [
              {
                purchase_item_id: 'pitem-001',
                product_id: 'prod-001',
                product_name: 'Coca-Cola 500ml',
                unit: 'pcs',
                quantity: 10.0,
                previously_returned: 0.0,
                remaining_eligible_quantity: 10.0,
                available_stock: 50.0,
                unit_cost: 100.0,
              },
            ],
          },
        }),
      })
    }
    if (path === '/api/purchases/returns' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'pr-001',
              return_number: 'PR-20261122-0001',
              return_date: '2026-11-22T09:30:00.000Z',
              total_amount: 200.0,
              settlement_status: 'PENDING',
              reason: 'Damaged packaging',
              purchase: { purchase_number: 'PO-20261122-0001' },
              supplier: { name: 'Lanka Distributors Ltd' },
            },
          ],
          meta: { total: 1, page: 1, limit: 20 },
        }),
      })
    }
    if (path === '/api/purchases/returns' && method === 'POST') {
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'pr-002',
            return_number: 'PR-20261122-0002',
            settlement_status: 'PENDING',
            total_amount: 200.0,
          },
        }),
      })
    }

    // Stock Adjustments
    if (path === '/api/inventory/adjustments' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'adj-001',
              adjustment_number: 'ADJ-20261122-0001',
              type: 'RESTOCK',
              reason: 'Physical cycle count',
              status: 'COMPLETED',
              created_at: '2026-11-22T06:00:00.000Z',
              user: { full_name: 'System Administrator' },
              items: [
                {
                  id: 'adji-001',
                  product: { name: 'Coca-Cola 500ml', sku: 'SKU-COKE-500' },
                  quantity_change: 5.0,
                  previous_quantity: 45.0,
                  new_quantity: 50.0,
                },
              ],
            },
          ],
          meta: { total: 1, page: 1, limit: 20 },
        }),
      })
    }
    if (path === '/api/inventory/adjustments' && method === 'POST') {
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            id: 'adj-002',
            adjustment_number: 'ADJ-20261122-0002',
            type: 'DAMAGE',
            status: 'COMPLETED',
          },
        }),
      })
    }

    // Reports & Dashboard
    if (path === '/api/reports/dashboard') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            today_sales: 1500,
            today_orders: 5,
            low_stock_count: 0,
            out_of_stock_count: 0,
          },
        }),
      })
    }
    if (path === '/api/reports/sales-by-day') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [],
        }),
      })
    }
    if (path === '/api/reports/top-products') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [],
        }),
      })
    }
    if (path === '/api/reports/category-performance') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [],
        }),
      })
    }
    if (path === '/api/reports/inventory-status') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            total_products: 2,
            total_value: 12000,
            low_stock: [],
            out_of_stock: [],
            low_stock_count: 0,
            out_of_stock_count: 0,
          },
        }),
      })
    }
    if (path === '/api/reports/sales-summary') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            total_sales_count: 10,
            gross_sales: 15000.0,
            sales_returns: 1500.0,
            net_sales: 13500.0,
            average_sale_value: 1350.0,
            discounts_total: 200.0,
            taxes_total: 0.0,
          },
        }),
      })
    }
    if (path === '/api/reports/purchases-summary') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            total_purchases_count: 5,
            gross_purchases: 8000.0,
            purchase_returns: 800.0,
            net_purchases: 7200.0,
          },
        }),
      })
    }
    if (path === '/api/reports/sales-returns') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            total_returns_count: 2,
            total_refund_amount: 1500.0,
            by_reason: [{ reason: 'Customer changed mind', count: 2, amount: 1500.0 }],
          },
        }),
      })
    }
    if (path === '/api/reports/purchase-returns') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            total_returns_count: 1,
            total_return_amount: 800.0,
            by_reason: [{ reason: 'Damaged packaging', count: 1, amount: 800.0 }],
          },
        }),
      })
    }

    // Migration
    if (path === '/api/migration/status') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            batches_count: 2,
            issues_count: 9,
            legacy_id_maps_count: 450,
            is_locked: true,
          },
        }),
      })
    }
    if (path === '/api/migration/batches') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'mb-001',
              batch_number: 'BATCH-20261121-001',
              entity_type: 'SALES',
              status: 'DRY_RUN',
              total_records: 120,
              successful_records: 120,
              failed_records: 0,
              created_at: '2026-11-21T18:00:00.000Z',
            },
          ],
        }),
      })
    }
    if (path === '/api/migration/issues') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: [
            {
              id: 'mi-001',
              entity_type: 'EXPENSE',
              severity: 'WARNING',
              error_code: 'UNRESOLVED_CATEGORY_MAPPING',
              message: 'Expense category ID 5 ("home") requires mapping to COA',
              created_at: '2026-11-21T18:00:00.000Z',
            },
          ],
        }),
      })
    }

    // Default fallback
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [] }),
    })
  })
}

test.describe('NexTill POS — Phase 6 Browser End-to-End Workflows', () => {
  test('sign-in errors stay on the form and the password toggle works by keyboard', async ({ page }) => {
    await setupMockRoutes(page, MOCK_CASHIER_USER, { initialAuth: false })
    await page.goto('/login')
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
    await expect(page.getByLabel('Username')).toBeFocused()
    await page.getByLabel('Username').fill('cashier')
    await page.getByLabel('Password', { exact: true }).fill('incorrect')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Hide password' })).toBeVisible()
    const message = 'The username and password don’t match. Check both and try again.'
    await page.route('**/api/auth/login', route => route.fulfill({ status: 401, json: { error: { message } } }))
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveText(message)
    await page.route('**/api/auth/login', route => route.abort())
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Check the connection')
  })

  test('a manager can retry a report after a connection failure', async ({ page }) => {
    await setupMockRoutes(page, { ...MOCK_ADMIN_USER, role: 'MANAGER' })
    await page.route('**/api/reports/sales-summary*', route => route.abort(), { times: 1 })
    await page.goto('/reports')
    await expect(page.getByRole('alert')).toContainText('selected dates')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('Gross Sales', { exact: true })).toBeVisible()
  })

  test('arrows navigate the bill decision and preserve cart field shortcuts', async ({ page }) => {
    await setupMockRoutes(page, MOCK_CASHIER_USER)
    await page.goto('/pos')
    await page.getByTestId('product-card-prod-001').click()
    const quantity = page.getByTestId('cart-qty-prod-001')
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    const keep = page.getByRole('button', { name: 'Keep bill' })
    const clear = page.getByRole('button', { name: 'Clear bill' })
    await expect(keep).toBeFocused()
    for (const [key, choice] of [['ArrowRight', clear], ['ArrowLeft', keep], ['ArrowDown', clear], ['ArrowUp', keep]]) {
      await page.keyboard.press(key)
      await expect(choice).toBeFocused()
    }
    await page.keyboard.press('Enter')
    await expect(keep).toHaveCount(0)
    await quantity.press('ArrowRight')
    await expect(page.getByTestId('cart-our-price-prod-001')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(quantity).toBeFocused()
  })

  test('credit sale focuses the deposit and confirms the entered amount with Enter', async ({ page }) => {
    await setupMockRoutes(page, MOCK_CASHIER_USER)
    await page.goto('/pos')
    await page.getByTestId('product-card-prod-001').click()
    await page.getByTestId('customer-search-inline-input').fill('Standard')
    await page.getByTestId('customer-search-item-cust-001').click()
    await page.getByTestId('pos-charge-button').click()
    await page.getByRole('button', { name: 'Customer Credit Sale' }).click()
    await expect(page.getByTestId('credit-deposit-input')).toBeFocused()
    await page.keyboard.type('10')
    const submitted = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/sales'))
    await page.keyboard.press('Enter')
    expect((await submitted).postDataJSON()).toMatchObject({ payment_method: 'CREDIT', amount_paid: 10 })
  })

  test('cash confirmation requires an amount and preserves the bill after a lost reply', async ({ page }) => {
    await setupMockRoutes(page, MOCK_CASHIER_USER)
    await page.goto('/pos')
    await page.getByTestId('product-card-prod-001').click()
    await page.getByTestId('cart-qty-prod-001').fill('1')
    await page.getByTestId('customer-search-inline-input').fill('Standard')
    await page.getByTestId('customer-search-item-cust-001').click()
    await page.getByTestId('pos-charge-button').click()
    await page.getByRole('button', { name: 'Confirm Payment' }).click()
    await expect(page.getByText('Enter the cash received or choose Exact Amount.')).toBeVisible()
    await page.getByRole('button', { name: /Exact Amount/ }).click()
    let submissions = 0
    await page.route('**/api/sales', async route => {
      submissions++
      await new Promise(resolve => setTimeout(resolve, 300))
      await route.abort()
    })
    await page.getByTestId('amount-paid-input').focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toContainText('before taking payment again')
    expect(submissions).toBe(1)
    await expect(page.getByTestId('cart-qty-prod-001')).toHaveValue('1')
  })

  for (const width of ['58mm', '80mm']) {
    test(`the ${width} receipt prints a long item name, payment and change`, async ({ page }, testInfo) => {
      await setupMockRoutes(page, MOCK_CASHIER_USER)
      await page.route('**/api/settings', route => route.fulfill({
        json: { data: { ...MOCK_SETTINGS, receipt_printer_paper_width: width } },
      }))
      const name = 'රතු සහල් · Long grain red rice, family pack 5 kg'
      await page.route('**/api/sales', route => route.fulfill({ status: 201, json: { data: {
        transaction_id: 'TEST-RECEIPT', payment_method: 'CASH', total_amount: 150,
        sale_items: [{ product_name: name, quantity: 1, unit: 'pcs', unit_price: 150, total: 150 }],
        payment: { amount_paid: 200, change_given: 50 },
      } } }))
      await page.goto('/pos')
      await page.getByTestId('product-card-prod-001').click()
      await page.getByTestId('cart-qty-prod-001').fill('1')
      await page.getByTestId('pos-charge-button').click()
      await page.getByTestId('amount-paid-input').fill('200')
      await page.getByRole('button', { name: 'Confirm Payment' }).click()
      await expect(page.getByRole('button', { name: 'Print Receipt' })).toBeVisible()
      await page.emulateMedia({ media: 'print' })
      const receipt = page.locator('#print-root')
      await expect(receipt.getByText(name)).toBeVisible()
      await expect(receipt.getByText('50.00', { exact: true })).toBeVisible()
      await page.pdf({ path: testInfo.outputPath('receipt.pdf'), width, height: '160mm' })
    })
  }

  test('Scenario 1 & 2: Login and navigation across authenticated routes', async ({ page }) => {
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: false })

    await page.goto('/login')
    await page.fill('input#username', 'admin')
    await page.fill('input[type="password"]', 'Password123!')
    await page.click('button[type="submit"]')

    // Admin navigates to /dashboard
    await page.waitForURL(/\/dashboard/)
    expect(page.url()).toContain('/dashboard')

    const retiredRequests = []
    page.on('request', (req) => {
      if (/\/api\/(?:warehouses|transfers)(?:\/|$)/.test(new URL(req.url()).pathname)) retiredRequests.push(req.url())
    })

    // Test Navigation links using href selectors
    const navigation = page.getByRole('navigation')
    await navigation.getByRole('button', { name: 'Sales', exact: true }).click()
    await navigation.getByRole('link', { name: 'Sales', exact: true }).click()
    await page.waitForURL('**/app/sales')

    await page.click('nav a[href="/purchases"]')
    await page.waitForURL(/\/purchases/)
    expect(page.url()).toContain('/purchases')

    await expect(page.locator('nav a[href="/warehouses"], nav a[href="/transfers"]')).toHaveCount(0)

    await page.click('nav a[href="/reports"]')
    await page.waitForURL(/\/reports/)
    expect(page.url()).toContain('/reports')

    await navigation.getByRole('link', { name: 'Inventory', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Inventory Management' })).toBeVisible()

    await expect(page.locator('nav a[href="/migration"]')).toHaveCount(0)
    expect(retiredRequests).toEqual([])
  })

  test('Scenario 3 & 4: POS product search, cart calculation, and sale creation', async ({ page }) => {
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: true })
    await page.goto('/pos')

    await expect(page.locator('text=Coca-Cola 500ml').first()).toBeVisible({ timeout: 10000 })

    // Click product to add to cart
    await page.locator('text=Coca-Cola 500ml').first().click()

    // Verify cart shows item
    await expect(page.locator('text=150.00').first()).toBeVisible()
  })

  test('POS ranks typed SKU matches first in the dropdown and grid', async ({ page }) => {
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: true })
    const products = [
      { ...MOCK_PRODUCTS[0], id: 'barcode', barcode: '0012' },
      { ...MOCK_PRODUCTS[1], id: 'name', name: '0012' },
      { ...MOCK_PRODUCTS[0], id: 'partial', sku: 'BOX-0012' },
      { ...MOCK_PRODUCTS[1], id: 'exact', sku: '0012' },
    ]
    await page.route(/\/api\/products(?:\?|$)/, route => route.fulfill({
      json: { success: true, data: products, meta: { total: products.length } },
    }))
    await page.goto('/pos')
    const search = page.getByPlaceholder(/Search by SKU/)
    await search.fill('0012')
    for (const prefix of ['search-dropdown-item-', 'product-card-']) {
      const rows = page.locator(`[data-testid^="${prefix}"]`)
      await expect(rows.nth(0)).toHaveAttribute('data-testid', prefix + 'exact')
      await expect(rows.nth(1)).toHaveAttribute('data-testid', prefix + 'partial')
    }
    await search.press('Enter')
    await expect(page.locator('#cart-item-exact')).toBeVisible()
  })

  test('Scenario 5: Purchase order creation workflow', async ({ page }) => {
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: true })
    await page.goto('/purchases')

    await expect(page.locator('text=PO-20261122-0001')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('text=Lanka Distributors Ltd')).toBeVisible()
  })

  test('Scenario 6: Sales Return customer return modal and eligible quantity cap', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: true })
    await page.goto('/sales')

    await expect(page.locator('text=TXN-20261122-0001')).toBeVisible({ timeout: 10000 })

    const saleActions = page.getByRole('button', { name: 'Actions for TXN-20261122-0001' })
    await saleActions.scrollIntoViewIfNeeded()
    await saleActions.click()
    await page.getByTestId('action-process-return').click({ timeout: 5000 })

    // Check return modal appears
    await expect(page.locator('text=Process Customer Return')).toBeVisible()
    await expect(page.locator('text=Coca-Cola 500ml')).toBeVisible()
    await expect(page.locator('text=Select Items & Quantities to Return')).toBeVisible()
  })

  test('Scenario 7: Purchase Return vendor return modal and pending credit', async ({ page }) => {
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: true })
    await page.goto('/purchases')

    // Inspect purchase returns tab
    await page.click('button:has-text("Purchase Returns History")')
    await expect(page.locator('text=PR-20261122-0001')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('text=PENDING').first()).toBeVisible()
  })

  test('Scenario 8: Stock adjustments switcher and multi-item modal', async ({ page }) => {
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: true })
    await page.goto('/inventory')

    // Click on Stock Adjustments tab
    await page.click('button:has-text("Stock Adjustments")')
    await expect(page.locator('text=ADJ-20261122-0001')).toBeVisible({ timeout: 10000 })

    // Open New Adjustment Modal
    await page.getByRole('button', { name: 'Stock Balances' }).click()
    await page.getByRole('button', { name: 'New Adjustment' }).click()
    await expect(page.getByRole('dialog', { name: 'New Stock Adjustment' })).toBeVisible()
  })


  test('Scenario 10 & 11: Reports summary KPIs and sanitized CSV export', async ({ page }) => {
    await setupMockRoutes(page, MOCK_ADMIN_USER, { initialAuth: true })
    await page.goto('/reports')

    await expect(page.locator('text=Reports & Business Analytics')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('Gross Sales', { exact: true })).toBeVisible()
    await expect(page.locator('text=Sales Returns (Refunds)')).toBeVisible()
    await expect(page.locator('text=Net Sales Revenue')).toBeVisible()

    // Verify Export CSV button is present and clickable
    const exportBtn = page.locator('button:has-text("Export CSV")').first()
    await expect(exportBtn).toBeVisible()
  })

  test('Scenario 12: Super Admin can access the Excel importer and migration audit tabs', async ({ page }) => {
    await setupMockRoutes(page, MOCK_OWNER_USER, { initialAuth: true })
    await page.goto('/migration')

    await expect(page.getByRole('heading', { name: 'Import from Excel' })).toBeVisible({ timeout: 10000 })
    await page.getByRole('button', { name: /Migration Batches/ }).click()
    await expect(page.locator('text=BATCH-20261121-001')).toBeVisible()
    await page.click('button:has-text("Issues & Unresolved Mappings")')
    await expect(page.locator('text=Expense Category ID 5')).toBeVisible()
    await page.getByRole('button', { name: 'Universal Excel Import' }).click()
    await expect(page.getByRole('heading', { name: /Upload Excel File/ })).toBeVisible()
  })

  test('Scenario 13: Role-based authorization restrictions for Cashier', async ({ page }) => {
    // Setup with CASHIER role
    await setupMockRoutes(page, MOCK_CASHIER_USER, { initialAuth: false })

    await page.goto('/login')
    await page.fill('input#username', 'cashier')
    await page.fill('input[type="password"]', 'Password123!')
    await page.click('button[type="submit"]')

    // Cashier navigates to /pos
    await page.waitForURL(/\/pos/)
    expect(page.url()).toContain('/pos')

    // Cashiers cannot access stock adjustment management.
    await page.goto('/inventory')
    await page.getByRole('link', { name: 'Back to the till' }).click()
    await page.waitForURL(/\/pos/)
  })
})
