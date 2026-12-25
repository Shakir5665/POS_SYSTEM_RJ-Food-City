const { Prisma } = require('@prisma/client')
const prisma = require('../utils/prismaClient')
const { NotFoundError, ConflictError, ValidationError } = require('../utils/errors')
const { Decimal, toMoney } = require('../utils/money')

async function listCustomers({ page = 1, per_page = 20, search, archived = false, sort = 'debt' } = {}) {
  const take = Math.min(per_page, 100)
  const skip = (page - 1) * take
  const pattern = `%${search || ''}%`
  const status = archived ? Prisma.sql`c.archived_at IS NOT NULL` : Prisma.sql`c.archived_at IS NULL`
  const filter = search
    ? Prisma.sql`${status} AND (c.name ILIKE ${pattern} OR c.phone ILIKE ${pattern} OR c.email ILIKE ${pattern})`
    : status

  // Rank the full filtered list before pagination. Use a stable order for ties.
  const order = sort === 'newest' ? Prisma.sql`c.created_at DESC,`
    : sort === 'name' ? Prisma.empty : Prisma.sql`outstanding_debt DESC,`

  const [rows, [count]] = await Promise.all([
    prisma.$queryRaw`
      SELECT c.*,
        COALESCE((
          SELECT SUM(balance_due) FROM "Sale"
          WHERE customer_id = c.id AND payment_status IN ('PENDING', 'PARTIALLY_PAID') AND balance_due > 0
        ), 0) AS outstanding_debt,
        json_build_object(
          'sales', (SELECT COUNT(*) FROM "Sale" WHERE customer_id = c.id),
          'customer_payments', (SELECT COUNT(*) FROM "CustomerPayment" WHERE customer_id = c.id),
          'sales_returns', (SELECT COUNT(*) FROM "SalesReturn" WHERE customer_id = c.id)
        ) AS "_count"
      FROM "Customer" c
      WHERE ${filter}
      ORDER BY ${order} lower(c.name), c.id
      LIMIT ${take} OFFSET ${skip}
    `,
    prisma.$queryRaw`
      SELECT COUNT(*) FILTER (WHERE ${filter})::int AS total,
             COUNT(*) FILTER (WHERE c.archived_at IS NULL)::int AS active_total,
             COUNT(*) FILTER (WHERE c.archived_at IS NOT NULL)::int AS archived_total
      FROM "Customer" c
    `,
  ])

  const customers = rows.map(row => ({ ...row, outstanding_debt: Number(row.outstanding_debt) }))
  return { customers, ...count, page, per_page: take, total_pages: Math.ceil(count.total / take) }
}

async function getCustomerById(id) {
  const customer = await prisma.customer.findUnique({
    where: { id },
    include: {
      _count: { select: { sales: true } },
    },
  })
  if (!customer) throw new NotFoundError('Customer not found')

  const debtAgg = await prisma.sale.aggregate({
    where: {
      customer_id: id,
      payment_status: { in: ['PENDING', 'PARTIALLY_PAID'] },
      balance_due: { gt: 0 },
    },
    _sum: { balance_due: true },
  })
  const outstanding_debt = debtAgg._sum.balance_due ? Number(debtAgg._sum.balance_due) : 0

  return { ...customer, outstanding_debt }
}

async function createCustomer(data) {
  const email = data.email?.trim().toLowerCase() || null
  if (email) {
    const existing = await prisma.customer.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })
    if (existing) throw new ConflictError('Email already registered')
  }

  return prisma.customer.create({
    data: {
      name: data.name,
      phone: data.phone || null,
      email,
      address: data.address || null,
    },
  })
}

async function updateCustomer(id, data) {
  const email = data.email === undefined ? undefined : data.email?.trim().toLowerCase() || null
  const existing = await prisma.customer.findUnique({ where: { id } })
  if (!existing) throw new NotFoundError('Customer not found')
  if (existing.archived_at) throw new ConflictError('Restore this customer before editing their details')

  if (email && email !== existing.email?.toLowerCase()) {
    const conflict = await prisma.customer.findFirst({
      where: { email: { equals: email, mode: 'insensitive' }, id: { not: id } },
    })
    if (conflict) throw new ConflictError('Email already registered')
  }

  return prisma.customer.update({
    where: { id },
    data: {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.phone !== undefined && { phone: data.phone || null }),
      ...(email !== undefined && { email }),
      ...(data.address !== undefined && { address: data.address || null }),
    },
  })
}

async function archiveCustomer(id) {
  const customer = await prisma.customer.findUnique({ where: { id }, select: { id: true, archived_at: true } })
  if (!customer) throw new NotFoundError('Customer not found')
  if (customer.archived_at) throw new ConflictError('Customer is already archived')

  return prisma.customer.update({ where: { id }, data: { archived_at: new Date() } })
}

async function restoreCustomer(id) {
  const customer = await prisma.customer.findUnique({ where: { id }, select: { id: true, archived_at: true } })
  if (!customer) throw new NotFoundError('Customer not found')
  if (!customer.archived_at) throw new ConflictError('Customer is already active')

  return prisma.customer.update({ where: { id }, data: { archived_at: null } })
}

async function permanentlyDeleteCustomer(id) {
  return prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id }, select: { id: true, archived_at: true } })
    if (!customer) throw new NotFoundError('Customer not found')
    if (!customer.archived_at) throw new ConflictError('Archive the customer before permanent deletion')

    const [sales, payments, returns] = await Promise.all([
      tx.sale.count({ where: { customer_id: id } }),
      tx.customerPayment.count({ where: { customer_id: id } }),
      tx.salesReturn.count({ where: { customer_id: id } }),
    ])
    if (sales || payments || returns) {
      throw new ConflictError(
        `This customer has linked history and cannot be permanently deleted (sales: ${sales}, payments: ${payments}, returns: ${returns}).`
      )
    }

    try {
      await tx.customer.delete({ where: { id } })
    } catch (error) {
      if (error.code === 'P2003') {
        throw new ConflictError('This customer now has linked records and cannot be permanently deleted')
      }
      throw error
    }
    return { id }
  })
}

async function getCustomerPurchases(id, { page = 1, per_page = 20 } = {}) {
  const customer = await prisma.customer.findUnique({ where: { id } })
  if (!customer) throw new NotFoundError('Customer not found')

  const skip = (page - 1) * per_page
  const take = Math.min(per_page, 100)

  const [sales, total] = await Promise.all([
    prisma.sale.findMany({
      where: { customer_id: id },
      skip,
      take,
      orderBy: { created_at: 'desc' },
      include: {
        _count: { select: { sale_items: true } },
        user: { select: { full_name: true } },
      },
    }),
    prisma.sale.count({ where: { customer_id: id } }),
  ])

  return { sales, total, page, per_page: take, total_pages: Math.ceil(total / take) }
}

async function getCustomerCreditSales(id, { page = 1, per_page = 20 } = {}) {
  const customer = await prisma.customer.findUnique({ where: { id } })
  if (!customer) throw new NotFoundError('Customer not found')

  const skip = (page - 1) * per_page
  const take = Math.min(per_page, 100)

  const where = {
    customer_id: id,
    OR: [
      { payment_method: 'CREDIT' },
      { balance_due: { gt: 0 } },
      { payment_status: 'PARTIALLY_PAID' },
    ],
  }

  const [sales, total] = await Promise.all([
    prisma.sale.findMany({
      where,
      skip,
      take,
      orderBy: { created_at: 'desc' },
      include: {
        _count: { select: { sale_items: true } },
        user: { select: { full_name: true } },
        customer_payment_allocations: {
          include: { customer_payment: true },
        },
      },
    }),
    prisma.sale.count({ where }),
  ])

  return { sales, total, page, per_page: take, total_pages: Math.ceil(total / take) }
}

async function getCustomerPayments(id, { page = 1, per_page = 20 } = {}) {
  const customer = await prisma.customer.findUnique({ where: { id } })
  if (!customer) throw new NotFoundError('Customer not found')

  const skip = (page - 1) * per_page
  const take = Math.min(per_page, 100)

  const [payments, total] = await Promise.all([
    prisma.customerPayment.findMany({
      where: { customer_id: id },
      skip,
      take,
      orderBy: { created_at: 'desc' },
      include: {
        user: { select: { full_name: true } },
        allocations: {
          include: {
            sale: { select: { transaction_id: true, total_amount: true, balance_due: true } },
          },
        },
      },
    }),
    prisma.customerPayment.count({ where: { customer_id: id } }),
  ])

  return { payments, total, page, per_page: take, total_pages: Math.ceil(total / take) }
}

async function recordCustomerPayment(customerId, { amount, payment_method = 'CASH', reference, notes }, userId) {
  const customer = await prisma.customer.findUnique({ where: { id: customerId } })
  if (!customer) throw new NotFoundError('Customer not found')

  const paymentAmount = toMoney(amount)
  if (paymentAmount.lte(0)) {
    throw new ValidationError('Payment amount must be greater than zero', [
      { field: 'amount', message: 'Payment amount must be greater than zero' },
    ])
  }

  // Fetch all unpaid or partially paid credit sales for this customer (oldest first - FIFO)
  const unpaidSales = await prisma.sale.findMany({
    where: {
      customer_id: customerId,
      payment_status: { in: ['PENDING', 'PARTIALLY_PAID'] },
      balance_due: { gt: 0 },
    },
    orderBy: { created_at: 'asc' },
  })

  const totalOutstanding = unpaidSales.reduce((sum, s) => sum.plus(toMoney(s.balance_due)), toMoney(0))

  if (unpaidSales.length === 0 || totalOutstanding.lte(0)) {
    throw new ValidationError('Customer has no outstanding balance', [
      { field: 'amount', message: 'Customer has no outstanding debt to pay' },
    ])
  }

  if (paymentAmount.gt(totalOutstanding)) {
    throw new ValidationError('Payment exceeds outstanding debt', [
      { field: 'amount', message: `Payment amount (${paymentAmount.toFixed(2)}) exceeds total outstanding debt (${totalOutstanding.toFixed(2)})` },
    ])
  }

  return prisma.$transaction(async (tx) => {
    // 1. Create the customer payment record
    const payment = await tx.customerPayment.create({
      data: {
        customer_id: customerId,
        user_id: userId,
        amount: paymentAmount,
        payment_method: payment_method || 'CASH',
        reference: reference || null,
        notes: notes || null,
      },
      include: {
        user: { select: { full_name: true } },
      },
    })

    let remaining = paymentAmount
    const allocations = []

    // 2. FIFO Allocation across unpaid sales
    for (const sale of unpaidSales) {
      if (remaining.lte(0)) break

      const currentBalance = toMoney(sale.balance_due)
      const allocAmt = Decimal.min(remaining, currentBalance)
      const newBalance = currentBalance.minus(allocAmt)
      const newAmountPaid = toMoney(sale.amount_paid).plus(allocAmt)
      const newStatus = newBalance.eq(0) ? 'COMPLETED' : 'PARTIALLY_PAID'

      // Create allocation record
      const allocation = await tx.customerPaymentAllocation.create({
        data: {
          customer_payment_id: payment.id,
          sale_id: sale.id,
          amount: allocAmt,
        },
      })
      allocations.push(allocation)

      // Update sale balance and status
      await tx.sale.update({
        where: { id: sale.id },
        data: {
          balance_due: newBalance,
          amount_paid: newAmountPaid,
          payment_status: newStatus,
        },
      })

      remaining = remaining.minus(allocAmt)
    }

    return {
      payment,
      allocations,
      allocated_amount: paymentAmount.minus(remaining).toNumber(),
    }
  }, { maxWait: 10000, timeout: 30000 })
}

async function getCustomerAccountStatement(customerId) {
  const customer = await prisma.customer.findUnique({ where: { id: customerId } })
  if (!customer) throw new NotFoundError('Customer not found')

  const [sales, payments] = await Promise.all([
    prisma.sale.findMany({
      where: { customer_id: customerId },
      orderBy: { created_at: 'asc' },
      select: {
        id: true,
        transaction_id: true,
        total_amount: true,
        amount_paid: true,
        balance_due: true,
        payment_method: true,
        payment_status: true,
        created_at: true,
        payments: {
          select: { amount_paid: true },
        },
      },
    }),
    prisma.customerPayment.findMany({
      where: { customer_id: customerId },
      orderBy: { created_at: 'asc' },
      include: {
        user: { select: { full_name: true } },
      },
    }),
  ])

  const entries = []

  sales.forEach((s) => {
    const total = Number(s.total_amount)
    const initialPaid = s.payments.reduce((sum, p) => sum + Number(p.amount_paid), 0)
    const netCredit = total - initialPaid

    if (s.payment_method === 'CREDIT' || Number(s.balance_due) > 0 || netCredit > 0 || s.payment_status === 'PARTIALLY_PAID') {
      entries.push({
        date: s.created_at,
        type: 'CREDIT_SALE',
        reference: s.transaction_id,
        sale_id: s.id,
        description: `Credit Sale (${s.payment_method})`,
        debit: total,
        credit: initialPaid,
        amount: netCredit,
      })
    }
  })

  payments.forEach((p) => {
    entries.push({
      date: p.created_at,
      type: 'PAYMENT',
      reference: p.reference || `PAY-${p.id.slice(0, 8)}`,
      payment_id: p.id,
      description: `Debt Repayment (${p.payment_method}) - ${p.user?.full_name || 'Cashier'}`,
      debit: 0,
      credit: Number(p.amount),
      amount: -Number(p.amount),
    })
  })

  entries.sort((a, b) => new Date(a.date) - new Date(b.date))

  let runningBalance = 0
  const statementEntries = entries.map((e) => {
    runningBalance += e.debit - e.credit
    return {
      ...e,
      running_balance: Number(runningBalance.toFixed(2)),
    }
  })

  const totalCreditGranted = entries.reduce((s, e) => s + e.debit, 0)
  const totalRepayments = entries.reduce((s, e) => s + e.credit, 0)

  return {
    customer,
    total_credit_granted: Number(totalCreditGranted.toFixed(2)),
    total_repayments: Number(totalRepayments.toFixed(2)),
    current_balance: Number(runningBalance.toFixed(2)),
    statement: statementEntries,
  }
}

module.exports = {
  listCustomers,
  getCustomerById,
  createCustomer,
  updateCustomer,
  archiveCustomer,
  restoreCustomer,
  permanentlyDeleteCustomer,
  getCustomerPurchases,
  getCustomerCreditSales,
  getCustomerPayments,
  recordCustomerPayment,
  getCustomerAccountStatement,
}

// Picker candidates are limited before calculating their current balances.
module.exports.searchPosCustomers = async function searchPosCustomers(search = '') {
  const query = search.trim()
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`
  const rows = await prisma.$queryRaw`
    WITH candidates AS (
      SELECT id, name, phone, email, address FROM "Customer"
      WHERE archived_at IS NULL AND (${query} = '' OR name ILIKE ${pattern} OR phone ILIKE ${pattern} OR email ILIKE ${pattern})
      ORDER BY CASE WHEN lower(name) = lower(${query}) OR lower(phone) = lower(${query}) THEN 0
                    WHEN name ILIKE ${pattern.slice(1)} OR phone ILIKE ${pattern.slice(1)} THEN 1
                    WHEN name ILIKE ${pattern} OR phone ILIKE ${pattern} THEN 2 ELSE 3 END, name, id
      LIMIT 100
    )
    SELECT c.*, COALESCE(d.balance, 0) AS outstanding_debt
    FROM candidates c
    LEFT JOIN LATERAL (
      SELECT SUM(balance_due) AS balance FROM "Sale"
      WHERE customer_id = c.id AND payment_status IN ('PENDING', 'PARTIALLY_PAID') AND balance_due > 0
    ) d ON true
    ORDER BY c.name, c.id
  `
  return rows.map(row => ({ ...row, outstanding_debt: Number(row.outstanding_debt) }))
}
