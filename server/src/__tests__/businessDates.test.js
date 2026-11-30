require('dotenv').config({ path: require('path').join(__dirname, '../../.env') })
jest.setTimeout(60000)
const request = require('supertest')
const app = require('../app')
const prisma = require('../utils/prismaClient')
const bcrypt = require('bcrypt')
const reportService = require('../services/reportService')

describe('Phase 3A: Business Dates and Consolidated Reports', () => {
  let adminToken
  let cashierToken
  let adminUser
  let cashierUser
  let testCategory
  let testProduct
  let testSupplier
  let historicalSale
  let liveSale
  let historicalPurchase

  beforeAll(async () => {
    // Clean up any stale data from previous test runs
    await prisma.stockAdjustmentItem.deleteMany({})
    await prisma.stockAdjustment.deleteMany({})
    await prisma.supplierPaymentAllocation.deleteMany({})
    await prisma.supplierPayment.deleteMany({})
    await prisma.purchaseItem.deleteMany({})
    await prisma.purchase.deleteMany({ where: { notes: { in: ['Phase 3A Purchase Default', 'Phase 3A Purchase Explicit'] } } })
    await prisma.payment.deleteMany({ where: { reference: { in: ['REF-PHASE3A-1', 'REF-PHASE3A-2'] } } })
    await prisma.saleItem.deleteMany({ where: { product_name: 'Phase 3A Test Item' } })
    await prisma.sale.deleteMany({ where: { notes: { in: ['Phase 3A Historical Sale', 'Phase 3A Live Sale'] } } })
    const staleProduct = await prisma.product.findUnique({ where: { sku: 'SKU-PHASE3A-01' } })
    if (staleProduct) {
      await prisma.inventoryLog.deleteMany({ where: { product_id: staleProduct.id } })
      await prisma.saleItem.deleteMany({ where: { product_id: staleProduct.id } })
      await prisma.purchaseItem.deleteMany({ where: { product_id: staleProduct.id } })
      await prisma.product.delete({ where: { id: staleProduct.id } })
    }
    await prisma.inventoryLog.deleteMany({ where: { notes: { contains: 'Phase 3A' } } })
    await prisma.category.deleteMany({ where: { name: 'Category Phase 3A' } })
    await prisma.supplier.deleteMany({ where: { name: 'Supplier Phase 3A' } })
    await prisma.authLog.deleteMany({ where: { user: { username: { in: ['phase3a_admin', 'phase3a_cashier'] } } } })
    await prisma.user.deleteMany({ where: { username: { in: ['phase3a_admin', 'phase3a_cashier'] } } })

    // Create admin and cashier users
    const hash = await bcrypt.hash('testpass123', 12)
    adminUser = await prisma.user.create({
      data: {
        username: 'phase3a_admin',
        email: 'phase3a_admin@test.com',
        password_hash: hash,
        full_name: 'Phase 3A Admin',
        role: 'ADMIN',
      },
    })

    cashierUser = await prisma.user.create({
      data: {
        username: 'phase3a_cashier',
        email: 'phase3a_cashier@test.com',
        password_hash: hash,
        full_name: 'Phase 3A Cashier',
        role: 'CASHIER',
      },
    })

    // Login tokens
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'phase3a_admin', password: 'testpass123' })
    adminToken = adminLogin.body.data.accessToken

    const cashierLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'phase3a_cashier', password: 'testpass123' })
    cashierToken = cashierLogin.body.data.accessToken

    // Seed test category, product, supplier
    testCategory = await prisma.category.create({
      data: { name: 'Category Phase 3A' },
    })

    testProduct = await prisma.product.create({
      data: {
        name: 'Phase 3A Test Item',
        sku: 'SKU-PHASE3A-01',
        category_id: testCategory.id,
        price: 50.0,
        cost_price: 30.0,
        quantity: 1000,
        base_unit: 'pcs',
        pricing_unit: 'pcs',
        unit_category: 'COUNT',
      },
    })

    testSupplier = await prisma.supplier.create({
      data: {
        name: 'Supplier Phase 3A',
        contact_person: 'Supplier Rep',
        phone: '0770000001',
      },
    })
  })

  afterAll(async () => {
    // Cleanup
    await prisma.stockAdjustmentItem.deleteMany({})
    await prisma.stockAdjustment.deleteMany({})
    await prisma.supplierPaymentAllocation.deleteMany({})
    await prisma.supplierPayment.deleteMany({})
    await prisma.purchaseItem.deleteMany({})
    await prisma.purchase.deleteMany({ where: { notes: { in: ['Phase 3A Purchase Default', 'Phase 3A Purchase Explicit'] } } })
    await prisma.payment.deleteMany({ where: { reference: { in: ['REF-PHASE3A-1', 'REF-PHASE3A-2'] } } })
    await prisma.saleItem.deleteMany({ where: { product_name: 'Phase 3A Test Item' } })
    await prisma.sale.deleteMany({ where: { notes: { in: ['Phase 3A Historical Sale', 'Phase 3A Live Sale'] } } })
    await prisma.inventoryLog.deleteMany({ where: { notes: { contains: 'Phase 3A' } } })
    if (testProduct) {
      await prisma.inventoryLog.deleteMany({ where: { product_id: testProduct.id } })
      await prisma.saleItem.deleteMany({ where: { product_id: testProduct.id } })
      await prisma.purchaseItem.deleteMany({ where: { product_id: testProduct.id } })
      await prisma.product.deleteMany({ where: { id: testProduct.id } })
    }
    if (testCategory) await prisma.category.deleteMany({ where: { id: testCategory.id } })
    if (testSupplier) await prisma.supplier.deleteMany({ where: { id: testSupplier.id } })
    await prisma.authLog.deleteMany({ where: { user_id: { in: [adminUser?.id, cashierUser?.id].filter(Boolean) } } })
    await prisma.user.deleteMany({ where: { id: { in: [adminUser?.id, cashierUser?.id].filter(Boolean) } } })
    await prisma.$disconnect()
  })

  describe('Sales and Purchase Business Dates', () => {
    it('POST /api/sales records a live sale with its default date behavior', async () => {
      const res = await request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ product_id: testProduct.id, quantity: 2 }],
          payment_method: 'CASH',
          amount_paid: 100,
          notes: 'Phase 3A Live Sale',
        })
      expect(res.status).toBe(201)
      expect(res.body.success).toBe(true)
      liveSale = res.body.data
      expect(liveSale.is_legacy_import).toBe(false)
      expect(liveSale.sale_date).toBeNull()
    })

    it('POST /api/sales with client-supplied is_legacy_import should be rejected with 422', async () => {
      const res = await request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          items: [{ product_id: testProduct.id, quantity: 1 }],
          payment_method: 'CASH',
          amount_paid: 50,
          is_legacy_import: true,
        })
      expect(res.status).toBe(422)
      expect(res.body.success).toBe(false)
    })

    it('preserves the business date of a historical sale', async () => {
      const historicalDateStr = '2021-06-15T10:30:00.000Z'
      // Create historical sale directly via database to simulate Phase 4 migration import
      historicalSale = await prisma.sale.create({
        data: {
          transaction_id: 'TXN-LEGACY-001',
          user_id: adminUser.id,
          sale_date: new Date(historicalDateStr),
          is_legacy_import: true,
          subtotal: 50,
          discount_amount: 0,
          tax_amount: 0,
          total_amount: 50,
          amount_paid: 50,
          balance_due: 0,
          payment_method: 'CASH',
          payment_status: 'COMPLETED',
          notes: 'Phase 3A Historical Sale',
          sale_items: {
            create: [
              {
                product_id: testProduct.id,
                product_name: testProduct.name,
                product_sku: testProduct.sku,
                unit: 'pcs',
                quantity: 1,
                base_quantity: 1,
                unit_price: 50,
                unit_cost_snapshot: 30,
                cost_price_snapshot: 30,
                total: 50,
                line_cost: 30,
              },
            ],
          },
          payments: {
            create: [
              {
                method: 'CASH',
                amount_paid: 50,
                change_given: 0,
              },
            ],
          },
        },
      })
      expect(historicalSale.is_legacy_import).toBe(true)
      expect(new Date(historicalSale.sale_date).toISOString()).toBe(historicalDateStr)
    })

    it('GET /api/sales should filter by is_legacy_import', async () => {
      const resLegacy = await request(app)
        .get('/api/sales?is_legacy_import=true')
        .set('Authorization', `Bearer ${adminToken}`)
      expect(resLegacy.status).toBe(200)
      expect(resLegacy.body.data.some((s) => s.id === historicalSale.id)).toBe(true)
      expect(resLegacy.body.data.some((s) => s.id === liveSale.id)).toBe(false)
    })

    it('GET /api/sales should filter by historical business date range', async () => {
      const res = await request(app)
        .get('/api/sales?start_date=2021-06-01&end_date=2021-06-30')
        .set('Authorization', `Bearer ${adminToken}`)
      expect(res.status).toBe(200)
      expect(res.body.data.some((s) => s.id === historicalSale.id)).toBe(true)
      expect(res.body.data.some((s) => s.id === liveSale.id)).toBe(false)
    })

    it('POST /api/purchases with client-supplied is_legacy_import should be rejected with 422', async () => {
      const res = await request(app)
        .post('/api/purchases')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          supplier_id: testSupplier.id,
          items: [{ product_id: testProduct.id, quantity: 5, unit_cost: 30 }],
          is_legacy_import: true,
        })
      expect(res.status).toBe(422)
      expect(res.body.success).toBe(false)
    })

    it('Historical purchases should be queryable by business date range', async () => {
      const purchaseDateStr = '2022-03-20T08:00:00.000Z'
      historicalPurchase = await prisma.purchase.create({
        data: {
          purchase_number: 'PO-LEGACY-001',
          supplier_id: testSupplier.id,
          user_id: adminUser.id,
          purchase_date: new Date(purchaseDateStr),
          is_legacy_import: true,
          status: 'ORDERED',
          payment_status: 'PENDING',
          subtotal: 150,
          total_amount: 150,
          amount_paid: 0,
          balance_due: 150,
          notes: 'Phase 3A Purchase Explicit',
          items: {
            create: [
              {
                product_id: testProduct.id,
                product_name: testProduct.name,
                product_sku: testProduct.sku,
                unit: 'pcs',
                quantity: 5,
                base_quantity: 5,
                unit_cost: 30,
                total_cost: 150,
              },
            ],
          },
        },
      })
      expect(historicalPurchase.is_legacy_import).toBe(true)
      expect(new Date(historicalPurchase.purchase_date).toISOString()).toBe(purchaseDateStr)
    })

    it('GET /api/purchases should filter by business date range', async () => {
      const res = await request(app)
        .get('/api/purchases?start_date=2022-03-01&end_date=2022-03-31')
        .set('Authorization', `Bearer ${adminToken}`)
      expect(res.status).toBe(200)
      expect(res.body.data.some((p) => p.id === historicalPurchase.id)).toBe(true)
    })
  })

  describe('Consolidated Reports by Business Date', () => {
    it('getSalesSummary should include historical sale when queried by historical date range', async () => {
      const summary = await reportService.getSalesSummary({
        start_date: '2021-06-01',
        end_date: '2021-06-30',
      })
      expect(summary.transaction_count).toBeGreaterThanOrEqual(1)
      expect(summary.total_revenue).toBeGreaterThanOrEqual(50)
    })

    it('getSalesByDay should group by historical sale_date when present', async () => {
      const days = await reportService.getSalesByDay({
        start_date: '2021-06-01',
        end_date: '2021-06-30',
      })
      expect(days.length).toBe(1)
      expect(days[0].value).toBe(50)
      expect(days[0].transactions).toBe(1)
    })

    it('getTopProducts uses the business date range', async () => {
      const topProductsSec = await reportService.getTopProducts({
        start_date: '2021-06-01',
        end_date: '2021-06-30',
      })
      expect(topProductsSec.length).toBe(1)
      expect(topProductsSec[0].sku).toBe('SKU-PHASE3A-01')
      expect(topProductsSec[0].value).toBe(50)

    })

    it('getCategoryPerformance uses the business date range', async () => {
      const catSec = await reportService.getCategoryPerformance({
        start_date: '2021-06-01',
        end_date: '2021-06-30',
      })
      expect(catSec.length).toBe(1)
      expect(catSec[0].label).toBe('Category Phase 3A')
      expect(catSec[0].value).toBe(50)
    })

    it('getCashierPerformance uses the business date range', async () => {
      const cashierSec = await reportService.getCashierPerformance({
        start_date: '2021-06-01',
        end_date: '2021-06-30',
      })
      expect(cashierSec.length).toBe(1)
      expect(cashierSec[0].transactions).toBe(1)
      expect(cashierSec[0].value).toBe(50)
    })

    it('getProfitReport uses the business date range', async () => {
      const profitSec = await reportService.getProfitReport({
        start_date: '2021-06-01',
        end_date: '2021-06-30',
      })
      expect(profitSec.length).toBe(1)
      expect(profitSec[0].sku).toBe('SKU-PHASE3A-01')
      expect(profitSec[0].revenue).toBe(50)
      expect(profitSec[0].cost).toBe(30)
      expect(profitSec[0].profit).toBe(20)
    })

    it('getFinancialStatement returns gross sales and COGS for the business date range', async () => {
      const finSec = await reportService.getFinancialStatement({
        start_date: '2021-06-01',
        end_date: '2021-06-30',
      })
      expect(finSec.gross_sales).toBe(50)
      expect(finSec.cogs).toBe(30)
      expect(finSec.gross_profit).toBe(20)

    })

    it('getDashboardSummary includes revenue and outstanding balances', async () => {
      const dashSec = await reportService.getDashboardSummary()
      expect(dashSec).toHaveProperty('today_revenue')
      expect(dashSec).toHaveProperty('total_customer_receivables')
      expect(dashSec).toHaveProperty('total_supplier_payables')
    })
  })

  describe('Historical Stock Adjustments', () => {
    const unknownId = '00000000-0000-0000-0000-000000000000'

    it('StockAdjustment records should be queryable and NOT mutate Product.quantity', async () => {
      // Check current authoritative stock
      const productBefore = await prisma.product.findUnique({ where: { id: testProduct.id } })
      const stockBefore = Number(productBefore.quantity)

      // Create a historical stock adjustment record
      const adjustment = await prisma.stockAdjustment.create({
        data: {
          adjustment_number: 'ADJ-TEST-PHASE3A',
          adjustment_date: new Date('2021-08-10T12:00:00.000Z'),
          user_id: adminUser.id,
          reason: 'Legacy physical audit difference',
          is_legacy_import: true,
          items: {
            create: [
              {
                product_id: testProduct.id,
                quantity_change: 15.0,
                unit: 'pcs',
                method_type: 1,
              },
            ],
          },
        },
        include: { items: true },
      })

      // Query stock adjustments via API
      const resList = await request(app)
        .get('/api/inventory/adjustments?is_legacy_import=true')
        .set('Authorization', `Bearer ${adminToken}`)
      expect(resList.status).toBe(200)
      expect(resList.body.data.some((a) => a.id === adjustment.id)).toBe(true)

      // Verify Product.quantity is completely unchanged (no silent triggers or mutations)
      const productAfter = await prisma.product.findUnique({ where: { id: testProduct.id } })
      const stockAfter = Number(productAfter.quantity)
      expect(stockAfter).toBe(stockBefore)
    })
  })
})
