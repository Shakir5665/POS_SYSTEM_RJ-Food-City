import { SEARCH_DELAY_MS } from '../hooks/useSearchTerm'
import { useProductSearch } from '../hooks/useProductSearch'
import { skuMatchRank } from '../utils/productSearch'
import { staffMessage } from '../utils/staffMessage'
import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, memo } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useCart } from '../hooks/useCart'
import { productsService } from '../services/products'
import { salesService } from '../services/sales'
import { customersService } from '../services/customers'
import { formatAmount,formatCurrency } from '../utils/formatCurrency'
import { toPesewas, fromPesewas, lineTotalPesewas } from '../utils/money'
import { formatQuantityWithUnit, getAvailableStockForItem, getCartStockIndex, getUnitFactor } from '../utils/uom'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Modal } from '../components/Modal'
import { Badge } from '../components/Badge'
import { Receipt } from '../components/Receipt'
import { LogoutModal } from '../components/LogoutModal'
import { RefreshPageButton } from '../components/RefreshPageButton'
import { broadcastRealtimeEvent } from '../utils/realtime'
import { useAuth } from '../hooks/useAuth'
import { useSettings } from '../hooks/useSettings'
import { useBarcodeScanner } from '../hooks/useBarcodeScanner'
import { useSuccessBell } from '../hooks/useSuccessBell'
import { usePOSKeyboard } from '../hooks/usePOSKeyboard'

function CostPrice({ value }) {
  if (value == null || value === '') return null

  return (
    <span className="shrink-0 whitespace-nowrap text-[12px] font-bold leading-4 text-slate-200">
      Cost: {formatAmount(value)}
    </span>
  )
}

function createBarcodeIndex(products) {
  const index = new Map()
  for (const product of products) {
    const barcode = String(product.barcode || '').trim()
    if (barcode && product.is_active !== false && !index.has(barcode)) index.set(barcode, product)
  }
  return index
}

function createBarcodeFrameEndIndex(products) {
  const codes = [...createBarcodeIndex(products).keys()]
  const prefixes = new Set()
  for (const code of codes) {
    for (let length = 1; length < code.length; length += 1) prefixes.add(code.slice(0, length))
  }
  return new Set(codes.filter((code) => !prefixes.has(code)))
}

// ─── Payment Modal (Cash, Credit & Partial Payments) ──────────────────────────
function PaymentModal({ isOpen, onClose, total, customer, onConfirm, onOpenQuickCustomer, isLoading, paymentError }) {
  const { currency_symbol: currencySymbol = 'LKR' } = useSettings()
  const [paymentMethod, setPaymentMethod] = useState('CASH')
  const [amountPaid, setAmountPaid] = useState('')
  const [deposit, setDeposit] = useState('0')
  const [errors, setErrors] = useState({})
  const amountPaidInputRef = useRef(null)

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        amountPaidInputRef.current?.focus()
        amountPaidInputRef.current?.select?.()
      }, 50)
      return () => clearTimeout(timer)
    }
  }, [isOpen])

  const cashVal = parseFloat(amountPaid) || 0
  const paidEnough = amountPaid !== '' && toPesewas(amountPaid) >= toPesewas(total)
  const isPartial = customer && amountPaid !== '' && toPesewas(amountPaid) >= 0 && toPesewas(amountPaid) < toPesewas(total)
  const change = paidEnough ? fromPesewas(toPesewas(amountPaid) - toPesewas(total)) : 0
  const balanceDue = isPartial ? fromPesewas(toPesewas(total) - toPesewas(amountPaid)) : 0

  const depositVal = parseFloat(deposit) || 0
  const creditBalanceDue = Math.max(0, fromPesewas(toPesewas(total) - toPesewas(depositVal)))

  const handleConfirm = useCallback(() => {
    if (isLoading) return
    if (paymentMethod === 'CASH') {
      if (amountPaid === '') {
        setErrors({ amountPaid: 'Enter the cash received or choose Exact Amount.' })
        amountPaidInputRef.current?.focus()
        return
      }
      if (!customer && (!amountPaid || !paidEnough)) {
        setErrors({ amountPaid: `Amount must be at least ${formatCurrency(total)}. Select a customer for partial or credit payments.` })
        return
      }
      if (customer && amountPaid !== '' && cashVal < 0) {
        setErrors({ amountPaid: 'Amount paid cannot be negative' })
        return
      }
      onConfirm({
        payment_method: 'CASH',
        amount_paid: cashVal,
      })
    } else if (paymentMethod === 'CREDIT') {
      if (!customer) {
        setErrors({ general: 'A registered customer is required for credit sales.' })
        return
      }
      if (depositVal < 0) {
        setErrors({ deposit: 'Deposit cannot be negative' })
        return
      }
      if (depositVal > total) {
        setErrors({ deposit: `Deposit cannot exceed total amount (${formatCurrency(total)})` })
        return
      }
      onConfirm({
        payment_method: 'CREDIT',
        amount_paid: depositVal,
      })
    }
  }, [paymentMethod, customer, amountPaid, paidEnough, total, cashVal, onConfirm, depositVal, isLoading])

  useEffect(() => {
    function onKeyDown(e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        handleConfirm()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleConfirm])

  return (
    <Modal isOpen={isOpen} onClose={isLoading ? undefined : onClose} title="Complete Payment" size="md">
      <div className="space-y-4">
        {/* Total Due & Customer Badge */}
        <div className="relative flex max-sm:flex-wrap items-center justify-between gap-3 overflow-hidden rounded-2xl border border-white/90 bg-gradient-to-br from-white/90 via-primary-50/85 to-indigo-100/70 p-4 shadow-[0_14px_32px_-22px_rgba(37,99,235,0.5),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-primary-100/70 backdrop-blur-md">
          <div>
            <p className="text-3xs font-bold uppercase tracking-[0.16em] text-primary-700">Amount Due</p>
            <p className="mt-1 text-3xl font-extrabold tracking-tight text-primary-950">{formatCurrency(total)}</p>
          </div>
          <div className="text-right">
            {customer ? (
              <div className="rounded-xl border border-white/90 bg-white/75 px-3 py-2 shadow-[0_6px_18px_-12px_rgba(30,64,175,0.45),inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-md">
                <p className="text-xs font-bold text-slate-900">{customer.name}</p>
                <p className="text-3xs text-emerald-700 font-bold tracking-wide uppercase">Registered Customer</p>
              </div>
            ) : (
              <div className="rounded-xl border border-white/90 bg-white/65 px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-md">
                <p className="text-xs font-semibold text-slate-700">Walk-in Customer</p>
                <p className="text-3xs text-slate-400 font-medium">Credit disabled</p>
              </div>
            )}
          </div>
        </div>

        {/* Payment Method Tabs */}
        <div className="flex gap-1 rounded-xl border border-white/90 bg-slate-100/70 p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.05)] backdrop-blur-sm">
          <button
            type="button"
            onClick={() => { setPaymentMethod('CASH'); setErrors({}) }}
            className={`flex-1 rounded-lg px-2 py-2.5 text-sm font-bold transition ${
              paymentMethod === 'CASH'
                ? 'bg-white text-primary-700 shadow-[0_4px_12px_-8px_rgba(30,64,175,0.5),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-primary-100/80'
                : 'text-slate-500 hover:bg-white/50 hover:text-slate-800'
            }`}
          >
            Cash / Partial Payment
          </button>
          <button
            type="button"
            onClick={() => { setPaymentMethod('CREDIT'); setErrors({}) }}
            className={`flex-1 rounded-lg px-2 py-2.5 text-sm font-bold transition ${
              paymentMethod === 'CREDIT'
                ? 'bg-white text-primary-700 shadow-[0_4px_12px_-8px_rgba(30,64,175,0.5),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-primary-100/80'
                : 'text-slate-500 hover:bg-white/50 hover:text-slate-800'
            }`}
          >
            Customer Credit Sale
          </button>
        </div>

        {errors.general && (
          <div className="bg-danger-50/90 border border-danger-200/80 text-danger-700 rounded-xl p-3 text-xs font-medium">
            {errors.general}
          </div>
        )}

        {/* CASH / PARTIAL PAYMENT TAB */}
        {paymentMethod === 'CASH' && (
          <div className="space-y-3">
            <Input
              ref={amountPaidInputRef}
              id="amount-paid-input"
              data-testid="amount-paid-input"
              label={`Cash Received (${currencySymbol})`}
              type="number"
              step="any"
              autoFocus
              value={amountPaid}
              onChange={(e) => { setAmountPaid(e.target.value); setErrors({}) }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleConfirm()
                }
              }}
              placeholder={Number(total || 0).toFixed(2)}
              error={errors.amountPaid}
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setAmountPaid(String(total)); setErrors({}) }}
              className="rounded-xl border border-white/90 bg-gradient-to-r from-primary-50/90 to-indigo-50/90 px-3 py-1.5 text-xs font-bold text-primary-700 shadow-[0_5px_14px_-10px_rgba(37,99,235,0.65),inset_0_1px_0_rgba(255,255,255,0.95)] transition hover:border-primary-200 hover:from-primary-100 hover:to-indigo-100"
              >
                Exact Amount ({formatCurrency(total)})
              </button>
            </div>

            {/* Change banner */}
            {paidEnough && (
              <div className="flex justify-between items-center bg-emerald-50/80 border border-emerald-200/80 rounded-xl px-3.5 py-2.5 shadow-2xs">
                <span className="text-sm text-emerald-800 font-semibold">Change to give</span>
                <span className="font-extrabold text-emerald-700 text-xl tracking-tight">{formatCurrency(change)}</span>
              </div>
            )}

            {/* Partial payment banner */}
            {isPartial && (
              <div className="bg-amber-50/80 border border-amber-200/80 rounded-xl p-3 text-sm space-y-1 shadow-2xs">
                <div className="flex justify-between text-amber-900 font-semibold">
                  <span>Partial Payment:</span>
                  <span>{formatCurrency(cashVal)}</span>
                </div>
                <div className="flex justify-between text-danger-700 font-bold border-t border-amber-200/60 pt-1">
                  <span>{customer.name} still owes:</span>
                  <span>{formatCurrency(balanceDue)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* CREDIT SALE TAB */}
        {paymentMethod === 'CREDIT' && (
          <div className="space-y-3">
            {!customer ? (
              <div className="bg-amber-50/80 border border-amber-200/80 rounded-2xl p-4 text-center space-y-2 shadow-2xs">
                <p className="text-sm font-bold text-amber-900">
                  Registered Customer Required
                </p>
                <p className="text-xs text-slate-600">
                  Credit sales cannot be issued to walk-in customers. Please select or quick-register a customer first.
                </p>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onClose()
                    onOpenQuickCustomer?.()
                  }}
                >
                  Quick Register Customer
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-3 shadow-2xs">
                  <p className="text-3xs uppercase tracking-wider font-bold text-slate-500">Customer Account</p>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">{customer.name}</p>
                  <p className="text-xs text-slate-500">{customer.phone || customer.email || 'No phone recorded'}</p>
                </div>

                <Input
                  label={`Amount paid today (${currencySymbol})`}
                  type="number"
                  step="any"
                  value={deposit}
                  onChange={(e) => { setDeposit(e.target.value); setErrors({}) }}
                  placeholder="0.00"
                  error={errors.deposit}
                />

                <div className="bg-danger-50/80 border border-danger-200/80 rounded-xl p-3 shadow-2xs">
                  <div className="flex justify-between text-sm font-bold text-danger-800">
                    <span>Customer still owes:</span>
                    <span>{formatCurrency(creditBalanceDue)}</span>
                  </div>
                  <p className="text-3xs text-danger-600 mt-1 font-medium">
                    This amount will be added to {customer.name}&apos;s account.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {paymentError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{paymentError}</p>}
        {/* Action buttons */}
        <div className="flex gap-3 pt-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={isLoading}>
            Cancel
          </Button>
          <Button
            variant={paymentMethod === 'CREDIT' ? 'warning' : 'success'}
            className="flex-1"
            onClick={handleConfirm}
            isLoading={isLoading}
            disabled={paymentMethod === 'CREDIT' && !customer}
          >
            {paymentMethod === 'CREDIT' ? 'Confirm Credit Sale' : 'Confirm Payment'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

// ─── Quick Customer Registration Modal ──────────────────────────────────────────
function QuickCustomerModal({ isOpen, onClose, onCustomerCreated }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [address, setAddress] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e) {
    if (e) e.preventDefault()
    if (!name.trim()) {
      setError('Customer name is required')
      return
    }
    setIsLoading(true)
    setError('')
    try {
      const res = await customersService.create({
        name: name.trim(),
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        address: address.trim() || undefined,
      })
      const newCust = res.data?.data || res.data
      toast.success(`Customer "${newCust.name}" registered successfully!`)
      onCustomerCreated(newCust)
      onClose()
    } catch (err) {
      const msg = staffMessage(err, 'Could not register customer')
      setError(msg)
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Quick Customer Registration" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="bg-danger-50/90 border border-danger-200/80 text-danger-700 rounded-xl p-3 text-xs font-medium">
            {error}
          </div>
        )}
        <Input
          label="Customer Full Name *"
          value={name}
          onChange={(e) => { setName(e.target.value); setError('') }}
          placeholder="e.g. Ama Osei"
          autoFocus
          required
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Phone Number"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. 0244123456"
          />
          <Input
            label="Email Address"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="e.g. ama@example.com"
          />
        </div>
        <Input
          label="Address / Location"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="e.g. Colombo Central Market"
        />

        <div className="flex max-sm:flex-wrap justify-end gap-3 pt-2">
          <Button variant="secondary" type="button" onClick={onClose} disabled={isLoading}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" isLoading={isLoading}>
            Register & Select
          </Button>
        </div>
      </form>
    </Modal>
  )
}

// ─── Customer Search Modal ─────────────────────────────────────────────────────
export function InlineCustomerSelector({ customer, customersList = [], onSelect, onOpenQuickCustomer }) {
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [extraCustomers, setExtraCustomers] = useState([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const containerRef = useRef(null)
  const inputRef = useRef(null)

  const localCustomers = useMemo(() => {
    const map = new Map()
    for (const c of customersList || []) {
      if (c && c.id) map.set(c.id, c)
    }
    for (const c of extraCustomers) {
      if (c && c.id) map.set(c.id, c)
    }
    return Array.from(map.values())
  }, [customersList, extraCustomers])

  // Fallback initial fetch if parent hasn't loaded customers yet
  useEffect(() => {
    if (customersList && customersList.length > 0) return
    let cancelled = false
    customersService.list({ per_page: 100 })
      .then((res) => {
        if (!cancelled && res.data?.data) {
          setExtraCustomers(res.data.data)
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [customersList])

  // Background search to discover uncached customers in database without blocking UI
  useEffect(() => {
    if (!isOpen || !query.trim()) return
    const controller = new AbortController()
    const timeout = setTimeout(async () => {
      try {
        const res = await customersService.list({ search: query.trim(), per_page: 30 }, controller.signal)
        const serverResults = res.data?.data || []
        if (!controller.signal.aborted && serverResults.length > 0) {
          setExtraCustomers((prev) => {
            const map = new Map(prev.map((c) => [c.id, c]))
            serverResults.forEach((c) => map.set(c.id, c))
            return Array.from(map.values())
          })
        }
      } catch {
        // ignore
      }
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [isOpen, query])

  // Instant in-memory relevance ranking
  const sortedResults = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return localCustomers.slice(0, 10)

    const scored = []
    for (const c of localCustomers) {
      const name = (c.name || '').toLowerCase()
      const phone = (c.phone || '').toLowerCase()
      const email = (c.email || '').toLowerCase()

      let score = 0
      if (name === q || phone === q) {
        score = 100 // exact match
      } else if (name.startsWith(q) || phone.startsWith(q)) {
        score = 80 // prefix match
      } else if (name.includes(q) || phone.includes(q)) {
        score = 50 // substring match
      } else if (email.includes(q)) {
        score = 30 // email match
      }

      if (score > 0) {
        scored.push({ customer: c, score })
      }
    }

    scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, 10).map((s) => s.customer)
  }, [localCustomers, query])

  const totalDropdownItems = 1 + sortedResults.length
  const safeSelectedIndex = sortedResults.length === 0 ? 0 : Math.min(Math.max(0, selectedIndex), totalDropdownItems - 1)

  // Auto-scroll highlighted dropdown item into view
  useEffect(() => {
    if (isOpen) {
      const el = document.getElementById(`customer-search-item-${safeSelectedIndex}`)
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [safeSelectedIndex, isOpen])

  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  return (
    <div ref={containerRef} className="relative flex-1">
      {customer && !isOpen ? (
        <div className="flex items-center justify-between px-3 py-1.5 rounded-xl border border-primary-200/90 bg-primary-50/80 backdrop-blur-sm hover:bg-primary-50 transition shadow-2xs">
          <div
            onClick={() => {
              setIsOpen(true)
              setTimeout(() => inputRef.current?.focus(), 50)
            }}
            className="flex-1 min-w-0 cursor-pointer flex items-center gap-2"
          >
            <svg className="w-4 h-4 text-primary-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            </svg>
            <div className="truncate">
              <span className="text-xs font-bold text-slate-900">{customer.name}</span>
              {(customer.phone || customer.email) && (
                <span className="text-3xs text-slate-500 ml-1.5 font-medium">
                  ({customer.phone || customer.email})
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onSelect(null)
            }}
            className="p-1 text-slate-400 hover:text-danger-600 rounded-lg hover:bg-danger-50 transition"
            title="Remove customer (Walk-in)"
            aria-label="Remove customer"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      ) : (
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-400">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <input
            ref={inputRef}
            type="text"
            data-testid="customer-search-inline-input"
            value={query}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              const val = e.target.value
              setQuery(val)
              setIsOpen(true)
              setSelectedIndex(val.trim() ? 1 : 0)
            }}
            onKeyDown={(e) => {
              if (!isOpen) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  setIsOpen(true)
                  return
                }
                return
              }

              const totalItems = 1 + sortedResults.length

              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelectedIndex((prev) => (prev + 1) % totalItems)
                return
              }

              if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelectedIndex((prev) => (prev - 1 + totalItems) % totalItems)
                return
              }

              if (e.key === 'Escape') {
                e.preventDefault()
                setIsOpen(false)
                return
              }

              if (e.key === 'Enter') {
                e.preventDefault()
                e.stopPropagation()
                if (safeSelectedIndex === 0) {
                  onSelect(null)
                  setIsOpen(false)
                  setQuery('')
                } else {
                  const selectedCust = sortedResults[safeSelectedIndex - 1]
                  if (selectedCust) {
                    onSelect(selectedCust)
                    setIsOpen(false)
                    setQuery('')
                  }
                }
                return
              }
            }}
            placeholder="Search customer by name or phone (F5)..."
            className="w-full pl-8 pr-8 py-1.5 text-xs font-medium rounded-xl border border-slate-200/90 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 bg-white/90 shadow-2xs transition-all"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setSelectedIndex(0)
              }}
              className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-400 hover:text-slate-600"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      )}

      {isOpen && (
        <div
          data-testid="customer-search-dropdown"
          className="absolute left-0 right-0 top-full mt-2 z-50 bg-white/95 backdrop-blur-xl rounded-2xl shadow-glass-xl border border-white/90 divide-y divide-slate-100 max-h-72 overflow-y-auto"
        >
          {/* Walk-in option */}
          <div
            id="customer-search-item-0"
            data-testid="customer-search-item-walk-in"
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setSelectedIndex(0)}
            onClick={() => {
              onSelect(null)
              setIsOpen(false)
              setQuery('')
            }}
            className={`px-3.5 py-2.5 cursor-pointer flex items-center justify-between transition select-none ${
              safeSelectedIndex === 0
                ? 'bg-primary-50/90 text-primary-950 font-bold border-l-4 border-primary-600 pl-[10px]'
                : 'text-slate-700 hover:bg-slate-50/80'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              </div>
              <div>
                <span className="text-xs font-bold">Walk-in Customer (None)</span>
                <p className="text-3xs text-slate-400 font-medium">Cash / Immediate payment only</p>
              </div>
            </div>
            <span className="text-3xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-bold">Default</span>
          </div>

          {/* Customer results */}
          {sortedResults.length === 0 && query.trim() ? (
            <div className="py-4 text-center px-3">
              <p className="text-xs text-slate-500 font-medium">No customers found for &quot;{query}&quot;.</p>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false)
                  onOpenQuickCustomer?.()
                }}
                className="mt-1.5 text-xs text-primary-600 hover:text-primary-800 font-bold"
              >
                + Quick Register Customer
              </button>
            </div>
          ) : (
            sortedResults.map((c, idx) => {
              const itemIndex = idx + 1
              const isSelected = safeSelectedIndex === itemIndex
              const isCurrentCustomer = customer?.id === c.id

              return (
                <div
                  key={c.id}
                  id={`customer-search-item-${itemIndex}`}
                  data-testid={`customer-search-item-${c.id}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setSelectedIndex(itemIndex)}
                  onClick={() => {
                    onSelect(c)
                    setIsOpen(false)
                    setQuery('')
                  }}
                  className={`px-3.5 py-2.5 cursor-pointer flex items-center justify-between transition select-none ${
                    isSelected
                      ? 'bg-primary-50/90 text-primary-950 font-bold border-l-4 border-primary-600 pl-[10px]'
                      : isCurrentCustomer
                      ? 'bg-primary-50/40 text-primary-900'
                      : 'hover:bg-slate-50/80 text-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                    <div className="w-7 h-7 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-xs font-extrabold flex-shrink-0">
                      {(c.name || 'C').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-xs text-slate-900 truncate">{c.name}</p>
                      <p className="text-3xs text-slate-400 truncate mt-0.5 font-medium">
                        {c.phone || c.email || 'No contact info'}
                      </p>
                    </div>
                  </div>

                  <div className="text-right flex-shrink-0">
                    {Number(c.outstanding_debt || 0) > 0 ? (
                      <span className="inline-block text-3xs px-2 py-0.5 rounded-full font-bold bg-danger-50 text-danger-700 border border-danger-200">
                        Debt: {c.outstanding_debt}
                      </span>
                    ) : (
                      <span className="text-3xs text-emerald-700 font-bold">Clean balance</span>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}

// ─── Cart Item Row ─────────────────────────────────────────────────────────────
function scrollCartItemToTop(input) {
  const container = document.querySelector('[data-cart-scroll-container]')
  const row = input?.closest('[data-cart-item]')
  if (!container || !row) return

  const rowTop = row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
  container.scrollTo({ top: Math.max(0, rowTop - 8), behavior: 'smooth' })
}

export const CartItem = memo(function CartItem({
  item,
  index = 0,
  maxStock = getAvailableStockForItem(item),
  onUpdate,
  onIncrement,
  onRemove,
  onToggleDiscount,
  onToggleWholesale,
  onOurPriceChange,
  onUnitChange,
  isSelected,
  isLastAdded,
  focusSignal = 0,
}) {
  const qtyInputRef = useRef(null)
  const ourPriceInputRef = useRef(null)
  const pendingDotCursorRef = useRef(false)
  const [stockError, setStockError] = useState('')
  const [isEditingQuantity, setIsEditingQuantity] = useState(false)
  const [isEditingOurPrice, setIsEditingOurPrice] = useState(false)
  const [ourPriceDraft, setOurPriceDraft] = useState(() =>
    String(item.our_price != null ? item.our_price : item.price ?? '')
  )
  const [prevPriceProp, setPrevPriceProp] = useState(
    item.our_price != null ? item.our_price : item.price
  )
  const currentPriceProp = item.our_price != null ? item.our_price : item.price
  if (prevPriceProp !== currentPriceProp) {
    setPrevPriceProp(currentPriceProp)
    if (!isEditingOurPrice) {
      setOurPriceDraft(currentPriceProp == null ? '' : String(currentPriceProp))
    }
  }

  const current = item.quantity === '' ? 0 : parseFloat(item.quantity)
  const currentVal = isNaN(current) ? 0 : current
  const isAtStockLimit = maxStock <= 0 || currentVal >= maxStock

  const usualPrice = Number(item.usual_price != null ? item.usual_price : item.price)
  const catalogOurPrice = Number(item.catalog_our_price != null ? item.catalog_our_price : (item.our_price != null ? item.our_price : item.price))
  const hasPredefinedDiscount = usualPrice > catalogOurPrice
  const isPredefinedApplied = item.apply_predefined_discount !== false
  const predefinedDiff = Math.max(0, usualPrice - catalogOurPrice)

  let pricingQty = currentVal
  if (item.unit_category === 'WEIGHT' || item.unit_category === 'VOLUME' || item.unit_category === 'LENGTH') {
    const factorSelling = getUnitFactor(item.unit_category, item.unit || item.pricing_unit)
    const factorPricing = getUnitFactor(item.unit_category, item.pricing_unit || item.unit)
    pricingQty = (currentVal * factorSelling) / factorPricing
  }
  const predefinedDiscountAmount = isPredefinedApplied && hasPredefinedDiscount
    ? Number((predefinedDiff * pricingQty).toFixed(2))
    : 0

  useEffect(() => {
    if (focusSignal > 0) {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    }
  }, [focusSignal])

  useLayoutEffect(() => {
    if (!pendingDotCursorRef.current) return
    pendingDotCursorRef.current = false
    const input = qtyInputRef.current
    if (!input) return

    const placeCursorAfterDot = () => {
      if (document.activeElement === input && input.value === '0.') {
        input.setSelectionRange(2, 2)
      }
    }

    placeCursorAfterDot()
    queueMicrotask(placeCursorAfterDot)
    requestAnimationFrame(placeCursorAfterDot)
  })

  function handleDecrement() {
    setStockError('')
    if (currentVal <= 0) {
      onUpdate(item.product_id, '0')
      return
    }
    const nextVal = Math.max(0, Number((currentVal - 1).toFixed(3)))
    onUpdate(item.product_id, nextVal === 0 ? '0' : String(nextVal))
  }

  function handleIncrement() {
    if (isAtStockLimit) return
    setStockError('')
    if (onIncrement) {
      onIncrement(item.product_id, 1)
      return
    }
    const nextVal = Math.min(maxStock, Number((currentVal + 1).toFixed(3)))
    onUpdate(item.product_id, String(nextVal))
  }

  function handleQuantityChange(val) {
    if (val === '') {
      setStockError('')
      onUpdate(item.product_id, '')
      return
    }

    if (val.includes('-')) {
      val = val.replace(/-/g, '')
      if (val === '') {
        setStockError('')
        onUpdate(item.product_id, '')
        return
      }
    }

    if (item.unit_category === 'COUNT') {
      if (val.includes('.')) {
        val = val.split('.')[0]
        if (val === '') {
          setStockError('')
          onUpdate(item.product_id, '')
          return
        }
      }
      val = val.replace(/[^\d]/g, '')
      if (val === '') {
        setStockError('')
        onUpdate(item.product_id, '')
        return
      }
    } else {
      val = val.replace(/[^\d.]/g, '')
      const parts = val.split('.')
      if (parts.length > 2) {
        val = parts[0] + '.' + parts.slice(1).join('')
      }
      if (parts.length === 2 && parts[1].length > 3) {
        val = parts[0] + '.' + parts[1].slice(0, 3)
      }
    }

    if (val === '.') {
      pendingDotCursorRef.current = true
      onUpdate(item.product_id, '0.')
      return
    }

    const num = parseFloat(val)
    if (isNaN(num)) return
    if (num < 0) {
      setStockError('')
      onUpdate(item.product_id, '0')
      return
    }

    const unitLabel = item.unit || item.base_unit || 'units'
    if (num > maxStock) {
      setStockError(`Only ${maxStock} ${unitLabel} available in stock.`)
      onUpdate(item.product_id, String(maxStock))
      return
    }

    setStockError('')
    onUpdate(item.product_id, val)
  }

  function handleQuantityBlur() {
    setIsEditingQuantity(false)
    if (item.quantity === '' || isNaN(parseFloat(item.quantity))) {
      onUpdate(item.product_id, '0')
    }
  }

  function commitOurPrice(raw) {
    let val = String(raw ?? '').trim()
    if (val === '' || val === '.') {
      const fallback = item.catalog_our_price != null ? item.catalog_our_price : (item.our_price != null ? item.our_price : item.price)
      setOurPriceDraft(String(fallback ?? ''))
      onOurPriceChange?.(item.product_id, fallback)
      return
    }
    val = val.replace(/[^\d.]/g, '')
    const parts = val.split('.')
    if (parts.length > 2) val = parts[0] + '.' + parts.slice(1).join('')
    if (parts.length === 2 && parts[1].length > 2) val = parts[0] + '.' + parts[1].slice(0, 2)
    const num = parseFloat(val)
    if (isNaN(num) || num < 0) {
      const fallback = item.catalog_our_price != null ? item.catalog_our_price : (item.our_price != null ? item.our_price : item.price)
      setOurPriceDraft(String(fallback ?? ''))
      onOurPriceChange?.(item.product_id, fallback)
      return
    }
    const normalized = Number(num.toFixed(2))
    setOurPriceDraft(String(normalized))
    onOurPriceChange?.(item.product_id, normalized)
  }

  function handleOurPriceChange(raw) {
    let val = String(raw ?? '')
    if (val.includes('-')) val = val.replace(/-/g, '')
    val = val.replace(/[^\d.]/g, '')
    const parts = val.split('.')
    if (parts.length > 2) val = parts[0] + '.' + parts.slice(1).join('')
    if (parts.length === 2 && parts[1].length > 2) val = parts[0] + '.' + parts[1].slice(0, 2)
    setOurPriceDraft(val)
    if (val === '' || val === '.') return
    const num = parseFloat(val)
    if (!isNaN(num) && num >= 0) {
      onOurPriceChange?.(item.product_id, Number(num.toFixed(2)))
    }
  }

  function handleQtyKeyDown(e) {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      ourPriceInputRef.current?.focus()
      ourPriceInputRef.current?.select?.()
      return
    }

    const allQtyInputs = Array.from(document.querySelectorAll('input[data-field="qty"]'))
    const currentIndex = allQtyInputs.indexOf(e.target)

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (currentIndex >= 0 && currentIndex < allQtyInputs.length - 1) {
        const nextInput = allQtyInputs[currentIndex + 1]
        nextInput?.focus()
        nextInput?.select?.()
      } else {
        qtyInputRef.current?.focus()
        qtyInputRef.current?.select?.()
      }
      return
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (currentIndex > 0) {
        const prevInput = allQtyInputs[currentIndex - 1]
        prevInput?.focus()
        prevInput?.select?.()
        if (currentIndex === 1) scrollCartItemToTop(prevInput)
      } else {
        qtyInputRef.current?.focus()
        qtyInputRef.current?.select?.()
        scrollCartItemToTop(qtyInputRef.current)
      }
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      // If there is another product line in the cart after this one, advance focus to it
      if (currentIndex >= 0 && currentIndex < allQtyInputs.length - 1) {
        const nextInput = allQtyInputs[currentIndex + 1]
        if (nextInput) {
          nextInput.focus()
          nextInput.select?.()
          return
        }
      }

      // If this is the LAST product line in the cart, advance focus to Charge.
      document.querySelector('[data-testid="pos-charge-button"]')?.focus()
      return
    }
  }

  return (
    <div
      id={`cart-item-${item.product_id}`}
      data-cart-item
      className={`relative isolate overflow-hidden rounded-2xl border p-3 transition-all duration-200 ${
        isEditingQuantity || isEditingOurPrice
          ? 'border-4 border-emerald-800 bg-gradient-to-br from-[#132a22] via-[#10221d] to-[#0d1916] shadow-[0_0_18px_2px_rgba(16,185,129,0.28),inset_0_0_0_1px_rgba(110,231,183,0.72),inset_0_0_18px_rgba(16,185,129,0.14)]'
          : isLastAdded
          ? 'border-blue-400/90 bg-gradient-to-br from-[#082f75] via-[#071f50] to-[#041638] shadow-[0_0_20px_-5px_rgba(0,132,255,0.42),inset_0_1px_0_rgba(255,255,255,0.12)] ring-1 ring-blue-400/40'
          : isSelected
          ? 'border-blue-400/75 bg-gradient-to-br from-[#082b6d] via-[#061e4b] to-[#041535] shadow-[0_0_16px_-6px_rgba(0,132,255,0.35),inset_0_1px_0_rgba(255,255,255,0.1)] ring-1 ring-blue-400/30'
          : 'border-blue-500/45 bg-gradient-to-br from-[#08265d] via-[#061a40] to-[#04132e] shadow-[0_8px_20px_-12px_rgba(0,32,92,0.8),inset_0_1px_0_rgba(255,255,255,0.08)] hover:border-blue-400/75 hover:shadow-[0_0_18px_-5px_rgba(0,132,255,0.3),inset_0_1px_0_rgba(255,255,255,0.1)]'
      }`}
    >
      <div aria-hidden="true" className="pointer-events-none absolute -right-8 -top-12 z-0 h-28 w-3/4 rotate-[-12deg] rounded-full bg-gradient-to-r from-transparent via-blue-500/10 to-sky-400/25 blur-2xl" />
      <div className="relative z-10 flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="min-w-0">
            <p className="min-w-0 truncate text-base font-extrabold tracking-tight text-white">{item.name}</p>
            <div className="mt-0.5 flex min-w-0 items-baseline justify-between gap-2">
              <CostPrice value={item.cost_price} />
              <span className="shrink-0 whitespace-nowrap text-[12px] font-bold leading-4 text-cyan-300">
                සා.මිල: {formatAmount(item.usual_price != null ? item.usual_price : item.price)}
                {item.pricing_unit && item.pricing_unit !== 'pcs' ? ` / ${item.pricing_unit}` : ''}
              </span>
            </div>
          </div>

          <div className="relative mt-1.5 flex max-sm:flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-400/35 bg-[#061d49]/90 px-2.5 py-2 text-xs shadow-[inset_0_1px_0_rgba(147,197,253,0.12)] backdrop-blur-sm">
            {/* Left: Discount Checkbox */}
            <div className="flex items-center gap-1.5 min-w-0">
              {hasPredefinedDiscount ? (
                <>
                  <label className={`flex items-center gap-1.5 select-none text-white font-bold ${item.is_wholesale ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      data-testid={`predefined-discount-toggle-${item.product_id}`}
                      checked={!item.is_wholesale && isPredefinedApplied}
                      disabled={Boolean(item.is_wholesale)}
                      onChange={(e) => onToggleDiscount?.(item.product_id, e.target.checked)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          if (isPredefinedApplied) {
                            onToggleDiscount?.(item.product_id, false)
                          }
                          qtyInputRef.current?.focus()
                          qtyInputRef.current?.select?.()
                        }
                      }}
                      className="h-4 w-4 rounded accent-sky-300 text-sky-300 focus:ring-sky-300/40 border-blue-200/60 bg-transparent"
                    />
                    <span>Discount</span>
                  </label>
                  {!item.is_wholesale && (
                    <span className="font-extrabold text-emerald-200 ml-1 text-3xs">
                      {isPredefinedApplied ? `-${formatCurrency(predefinedDiscountAmount)}` : 'Off'}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-400 font-medium">Standard</span>
              )}
            </div>

            <span className="hidden h-7 w-px flex-shrink-0 bg-blue-300/35 sm:block" />

            {/* Right: Wholesale Checkbox */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <label className="flex items-center gap-1.5 cursor-pointer select-none text-white font-bold">
                <input
                  type="checkbox"
                  data-testid={`wholesale-toggle-${item.product_id}`}
                  checked={Boolean(item.is_wholesale)}
                  onChange={(e) => onToggleWholesale?.(item.product_id, e.target.checked)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (!item.is_wholesale) {
                        onToggleWholesale?.(item.product_id, true)
                      }
                      qtyInputRef.current?.focus()
                      qtyInputRef.current?.select?.()
                    }
                  }}
                  className="h-4 w-4 rounded accent-sky-400 text-sky-400 focus:ring-sky-400/40 border-blue-200/60 bg-transparent"
                />
                <span>Wholesale</span>
              </label>
              {item.is_wholesale && (
                <span className="font-bold text-blue-200 text-3xs bg-blue-500/20 border border-blue-400/30 px-1.5 py-0.5 rounded-full">
                  Active
                </span>
              )}
            </div>
          </div>
        </div>
        <button
          onClick={() => onRemove(item.product_id)}
          className="flex-shrink-0 rounded-lg border border-transparent p-1 text-slate-400 transition hover:border-rose-500/30 hover:bg-rose-500/15 hover:text-rose-300"
          title="Remove item"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2 border-t border-blue-300/35 pt-2.5">
        {/* Quantity control with - / + buttons and Our Price editing box */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 flex-wrap">
          <div className="flex items-center overflow-hidden rounded-xl border-2 border-sky-400/80 bg-[#041a42] shadow-[0_0_12px_-4px_rgba(0,174,255,0.55),inset_0_1px_0_rgba(147,197,253,0.14)] focus-within:border-cyan-300 focus-within:ring-2 focus-within:ring-cyan-400/25">
            <button
              type="button"
              id={`cart-qty-dec-${index}`}
              data-testid={`qty-dec-${item.product_id}`}
              onClick={handleDecrement}
              className="flex h-7 w-6 select-none items-center justify-center border-r border-blue-300/30 text-sm font-bold text-white transition hover:bg-blue-400/20 active:bg-blue-400/30"
              title="Decrease quantity (−)"
              aria-label="Decrease quantity"
            >
              −
            </button>
            <input
              ref={qtyInputRef}
              id={`cart-qty-${index}`}
              data-testid={`cart-qty-${item.product_id}`}
              data-cart-index={index}
              data-field="qty"
              type="text"
              inputMode="decimal"
              value={item.quantity}
              onChange={(e) => handleQuantityChange(e.target.value)}
              onKeyDown={handleQtyKeyDown}
              onFocus={() => setIsEditingQuantity(true)}
              onBlur={handleQuantityBlur}
              placeholder="0"
              aria-label={`Quantity for ${item.name}`}
              className="h-8 w-11 border-x border-blue-300/30 bg-transparent px-1 text-center text-xs font-bold text-white placeholder:text-blue-100 focus:outline-none"
            />
            <button
              type="button"
              id={`cart-qty-inc-${index}`}
              data-testid={`cart-qty-inc-${item.product_id}`}
              onClick={handleIncrement}
              disabled={isAtStockLimit}
              className={`flex h-7 w-6 select-none items-center justify-center text-sm font-bold transition ${
                isAtStockLimit
                  ? 'cursor-not-allowed border-l border-blue-300/30 bg-white/5 text-slate-600'
                  : 'border-l border-blue-300/30 text-white hover:bg-blue-400/20 active:bg-blue-400/30'
              }`}
              title={isAtStockLimit ? 'Stock limit reached' : 'Increase quantity (+)'}
              aria-label="Increase quantity"
            >
              +
            </button>
          </div>

          {/* Unit pill switchers for Weight / Volume */}
          {item.unit_category === 'WEIGHT' && (
            <div className="flex overflow-hidden rounded-xl border border-blue-400/45 text-xs shadow-[inset_0_1px_0_rgba(147,197,253,0.12)]">
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'g')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'g' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : 'bg-[#071b42] text-blue-100 hover:bg-blue-400/20'}`}
              >
                g
              </button>
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'kg')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'kg' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : 'bg-[#071b42] text-blue-100 hover:bg-blue-400/20'}`}
              >
                kg
              </button>
            </div>
          )}

          {item.unit_category === 'VOLUME' && (
            <div className="flex overflow-hidden rounded-xl border border-blue-400/45 text-xs shadow-[inset_0_1px_0_rgba(147,197,253,0.12)]">
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'ml')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'ml' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : 'bg-[#071b42] text-blue-100 hover:bg-blue-400/20'}`}
              >
                ml
              </button>
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'L')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'L' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : 'bg-[#071b42] text-blue-100 hover:bg-blue-400/20'}`}
              >
                L
              </button>
            </div>
          )}

          {item.unit_category === 'LENGTH' && (
            <div className="flex overflow-hidden rounded-xl border border-blue-400/45 text-xs shadow-[inset_0_1px_0_rgba(147,197,253,0.12)]">
              {['m', 'cm', 'yd'].map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => onUnitChange(item.product_id, u)}
                className={`px-1.5 py-1 font-bold transition ${item.unit === u ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : 'bg-[#071b42] text-blue-100 hover:bg-blue-400/20'}`}
                >
                  {u}
                </button>
              ))}
            </div>
          )}

          {item.unit_category === 'COUNT' && (
            <span className="px-1.5 text-xs font-bold text-blue-100">{item.unit || item.base_unit || 'pcs'}</span>
          )}
          {item.unit_category === 'COUNT' && <span className="h-8 w-px flex-shrink-0 bg-blue-300/35" />}

          {/* Our Price editing box directly next to the product count box */}
          <div className="flex items-center gap-1 rounded-xl border border-cyan-400/65 bg-[#061a40] px-2 py-1 shadow-[0_0_12px_-5px_rgba(34,211,238,0.55),inset_0_1px_0_rgba(147,197,253,0.12)] focus-within:border-cyan-300 focus-within:ring-2 focus-within:ring-cyan-400/25">
            <svg className="h-3.5 w-3.5 flex-shrink-0 text-cyan-300" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2a2 2 0 0 1 0-2.8l7.2-7.2a2 2 0 0 1 1.4-.6H20a2 2 0 0 1 2 2v8.1a2 2 0 0 1-1.4 1.5Z" transform="translate(-1 -1)" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              <circle cx="16.5" cy="7.5" r="1.4" fill="currentColor" />
            </svg>
            <input
              ref={ourPriceInputRef}
              data-testid={`cart-our-price-${item.product_id}`}
              data-field="our-price"
              type="text"
              inputMode="decimal"
              aria-label={`Our price for ${item.name}`}
              value={ourPriceDraft}
              onFocus={() => setIsEditingOurPrice(true)}
              onChange={(e) => handleOurPriceChange(e.target.value)}
              onBlur={() => {
                setIsEditingOurPrice(false)
                commitOurPrice(ourPriceDraft)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  commitOurPrice(ourPriceDraft)
                  const allPriceInputs = Array.from(document.querySelectorAll('input[data-field="our-price"]'))
                  const currentIndex = allPriceInputs.indexOf(e.target)
                  if (currentIndex > 0) {
                    const prevInput = allPriceInputs[currentIndex - 1]
                    prevInput?.focus()
                    prevInput?.select?.()
                    if (currentIndex === 1) scrollCartItemToTop(prevInput)
                  } else {
                    ourPriceInputRef.current?.focus()
                    ourPriceInputRef.current?.select?.()
                    scrollCartItemToTop(ourPriceInputRef.current)
                  }
                  return
                }
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  commitOurPrice(ourPriceDraft)
                  const allPriceInputs = Array.from(document.querySelectorAll('input[data-field="our-price"]'))
                  const currentIndex = allPriceInputs.indexOf(e.target)
                  if (currentIndex >= 0 && currentIndex < allPriceInputs.length - 1) {
                    const nextInput = allPriceInputs[currentIndex + 1]
                    nextInput?.focus()
                    nextInput?.select?.()
                  } else {
                    ourPriceInputRef.current?.focus()
                    ourPriceInputRef.current?.select?.()
                  }
                  return
                }
                if (e.key === 'ArrowLeft') {
                  e.preventDefault()
                  commitOurPrice(ourPriceDraft)
                  qtyInputRef.current?.focus()
                  qtyInputRef.current?.select?.()
                  return
                }
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitOurPrice(e.target.value)
                  qtyInputRef.current?.focus()
                  qtyInputRef.current?.select?.()
                }
              }}
              className="w-12 bg-transparent text-right text-xs font-extrabold text-white focus:outline-none"
            />
            <span className="text-xs font-semibold text-blue-200">/{item.pricing_unit || 'pcs'}</span>
          </div>

          {/* Red Out of stock indicator beside the + button when stock limit is reached */}
          {isAtStockLimit && (
            <span
              data-testid={`out-of-stock-badge-${item.product_id}`}
              className="text-3xs font-bold text-rose-200 bg-rose-500/20 border border-rose-400/40 px-2 py-0.5 rounded-full whitespace-nowrap"
            >
              Out of stock
            </span>
          )}
        </div>

        {/* Line total */}
        <div className="flex flex-shrink-0 items-center gap-2.5">
          <p className="min-w-[70px] whitespace-nowrap text-right text-base font-extrabold tracking-tight text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.28)]">
            {formatCurrency(fromPesewas(lineTotalPesewas(item)))}
          </p>
        </div>
      </div>

      {/* Red validation message for manual quantity entry exceeding stock */}
      {stockError && (
        <p
          data-testid={`stock-error-${item.product_id}`}
          className="text-xs font-medium text-rose-400 mt-1.5"
        >
          {stockError}
        </p>
      )}
    </div>
  )
})

const ProductCard = memo(function ProductCard({
  product,
  isSelected,
  unifiedProductImageUrl,
  onAddProduct,
}) {
  const isOut = Number(product.quantity) <= 0
  return (
    <button
      id={`product-card-${product.id}`}
      data-testid={`product-card-${product.id}`}
      onClick={() => onAddProduct(product)}
      disabled={isOut}
      className={`pos-product-card group relative bg-gradient-to-br from-white/95 via-white/84 to-blue-50/55 backdrop-blur-md rounded-2xl p-3.5 text-left shadow-glass-sm border transition-all duration-200 hover:shadow-glass hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 ${
        isSelected
          ? 'border-primary-500 ring-2 ring-primary-500/30 ring-offset-2 ring-offset-slate-50'
          : isOut
          ? 'border-slate-200/60'
          : 'border-white/90 hover:border-primary-200/80'
      }`}
    >
      <div className="pos-product-image relative w-full h-24 sm:h-28 overflow-hidden rounded-xl mb-3 border border-white shadow-inner">
        {unifiedProductImageUrl || product.image_url ? (
          <img src={unifiedProductImageUrl || product.image_url} alt={unifiedProductImageUrl ? '' : product.name} className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-blue-50 via-slate-50 to-indigo-100/80 flex items-center justify-center">
            <div className="w-12 h-12 rounded-2xl border border-white/90 bg-white/70 shadow-sm flex items-center justify-center">
              <svg className="w-7 h-7 text-blue-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.25}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            </div>
          </div>
        )}
      </div>
      <div className="min-h-[38px]">
        <p className="text-[13px] leading-4 font-bold tracking-tight text-slate-900 line-clamp-2">{product.name}</p>
        <p className="mt-1 text-[10px] font-mono font-medium tracking-wide text-slate-400 truncate">{product.sku}</p>
      </div>
      <p className="mt-2 min-h-[15px] text-[10px] leading-4 text-slate-500 font-medium truncate">
        cost price: {product.cost_price != null && product.cost_price !== '' ? formatCurrency(product.cost_price) : '—'}
      </p>
      <div className="mt-2.5 pt-2 border-t border-blue-100/70">
        <div className="flex min-h-4 items-center gap-1.5">
          {Number(product.usual_price) > Number(product.our_price || product.price) && (
            <span className="text-[10px] text-slate-400 line-through font-medium">
              {formatCurrency(product.usual_price)}
            </span>
          )}
        </div>
        <span className="mt-0.5 text-[15px] leading-5 font-extrabold text-blue-700 block tracking-tight truncate">
            {formatCurrency(product.our_price || product.price)}
            {product.pricing_unit && product.pricing_unit !== 'pcs' ? ` / ${product.pricing_unit}` : ''}
        </span>

        {/* Existing Quantity below the price */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/90 bg-white/55 px-2 py-1.5 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
          <div className="flex items-center gap-1 text-slate-500">
            <span className="font-normal text-slate-400 text-3xs">Qty:</span>
            <span className={`font-bold text-xs ${isOut ? 'text-danger-600' : Number(product.quantity) <= Number(product.low_stock_threshold) ? 'text-amber-600' : 'text-slate-800'}`}>
              {formatQuantityWithUnit(product.quantity, product.base_unit)}
            </span>
          </div>
          <Badge variant={isOut ? 'danger' : Number(product.quantity) <= Number(product.low_stock_threshold) ? 'warning' : 'success'}>
            {isOut ? 'Out' : Number(product.quantity) <= Number(product.low_stock_threshold) ? 'Low' : 'In Stock'}
          </Badge>
        </div>
      </div>
    </button>
  )
})

const POSProductGrid = memo(function POSProductGrid({
  products,
  selectedProductIndex,
  unifiedProductImageUrl,
  onAddProduct,
}) {
  return (
    <div className="pos-product-grid grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {products.map((product, idx) => (
        <ProductCard
          key={product.id}
          product={product}
          isSelected={selectedProductIndex === idx}
          unifiedProductImageUrl={unifiedProductImageUrl}
          onAddProduct={onAddProduct}
        />
      ))}
    </div>
  )
})

// ─── Main POSPage ──────────────────────────────────────────────────────────────
export default function POSPage() {
  const { user, logout } = useAuth()
  const { currency_symbol: currencySymbol = 'LKR', logo_url: logoUrl, store_name: storeName, store_name_color: storeNameColor, unified_product_image_url: unifiedProductImageUrl } = useSettings()
  const navigate = useNavigate()
  const [showLogoutModal, setShowLogoutModal] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  async function handleConfirmLogout() {
    setLogoutError('')
    setIsLoggingOut(true)
    try {
      await logout()
      setShowLogoutModal(false)
      navigate('/login')
      toast.success('Logged out successfully')
    } catch {
      setLogoutError('Sign-out could not be confirmed. Stay at this till and try signing out again.')
    } finally {
      setIsLoggingOut(false)
    }
  }
  const {
    items,
    customer,
    predefined_discounts,
    tax,
    total,
    additional_charge,
    updateAdditionalCharge,
    distinct_items,
    total_quantity,
    addItem,
    incrementItem,
    removeItem,
    updateQuantity,
    togglePredefinedDiscount,
    toggleWholesale,
    updateUnit,
    updateOurPrice,
    setCustomer,
    clearCart,
    getCartSnapshot,
  } = useCart()
  const cartStockIndex = useMemo(() => getCartStockIndex(items), [items])
  const { play: playSuccessBell, prime: primeSuccessBell } = useSuccessBell()

  const [searchQuery, setSearchQuery] = useState('')
  const [showProductDropdown, setShowProductDropdown] = useState(false)
  const [dropdownSelectedIndex, setDropdownSelectedIndex] = useState(0)
  const searchDropdownContainerRef = useRef(null)
  const [allProducts, setAllProducts] = useState([])
  const [catalogTotal, setCatalogTotal] = useState(0)
  const [allCustomers, setAllCustomers] = useState([])
  const [categories, setCategories] = useState([])
  const [selectedCategory, setSelectedCategory] = useState('ALL')
  const [isLoadingProducts, setIsLoadingProducts] = useState(true)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [showReceiptModal, setShowReceiptModal] = useState(false)
  const [showQuickCustomerModal, setShowQuickCustomerModal] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [completedSale, setCompletedSale] = useState(null)
  const paymentPending = useRef(false)
  const [paymentError, setPaymentError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const isAnyModalOpen = showPaymentModal || showReceiptModal || showClearConfirm || showQuickCustomerModal
  const scannerModalRef = useRef(false)
  scannerModalRef.current = isAnyModalOpen || isSubmitting

  const searchRef = useRef(null)
  const cartContainerRef = useRef(null)
  const cartEndRef = useRef(null)
  const lastAddedProductIdRef = useRef(null)
  const [lastAddedId, setLastAddedId] = useState(null)
  const pendingCartScrollRef = useRef(null)
  const [quantityFocusRequest, setQuantityFocusRequest] = useState({ productId: null, revision: 0 })
  const barcodeIndexRef = useRef(new Map())
  const barcodeFrameEndIndexRef = useRef(new Set())
  const productIdIndexRef = useRef(new Map())
  const barcodeLookupCacheRef = useRef(new Map())
  const barcodeRequestsRef = useRef(new Map())
  const scanQueueRef = useRef([])
  const scanSessionRef = useRef(0)
  const scanProcessingRef = useRef(false)
  const scanProcessingPromiseRef = useRef(null)
  const scanProcessorRef = useRef(null)
  const scannerPausedRef = useRef(false)
  const scannerFramePendingRef = useRef(false)
  const scannerFrameIdleResolverRef = useRef(null)
  const checkoutPreparingRef = useRef(false)

  const [catalogError, setCatalogError] = useState(false)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  // Load all products, categories, and customers on mount
  useEffect(() => {
    searchRef.current?.focus()

    async function loadInitialData() {
      setCatalogError(false)
      setIsLoadingProducts(true)
      try {
        const [productsRes, categoriesRes, customersRes] = await Promise.all([
          productsService.list({ per_page: 100, is_active: true }),
          productsService.categories(),
          customersService.list({ per_page: 100 }).catch(() => ({ data: { data: [] } })),
        ])
        const loadedProducts = productsRes.data?.data || []
        setAllProducts(loadedProducts)
        barcodeIndexRef.current = createBarcodeIndex(loadedProducts)
        barcodeFrameEndIndexRef.current = createBarcodeFrameEndIndex(loadedProducts)
        productIdIndexRef.current = new Map(loadedProducts.map((product) => [product.id, product]))
        setCatalogTotal(productsRes.data?.meta?.total || 0)
        setCategories(categoriesRes.data?.data || [])
        setAllCustomers(customersRes.data?.data || [])
      } catch {
        setCatalogError(true)
      } finally {
        setIsLoadingProducts(false)
      }
    }

    loadInitialData()
  }, [catalogAttempt])

  const searchPending = useProductSearch(searchQuery, setAllProducts)
  const awaitingCatalog = searchPending && allProducts.length < catalogTotal
  const barcodeIndex = useMemo(() => createBarcodeIndex(allProducts), [allProducts])
  const barcodeFrameEndIndex = useMemo(() => createBarcodeFrameEndIndex(allProducts), [allProducts])
  const productIdIndex = useMemo(() => new Map(allProducts.map((product) => [product.id, product])), [allProducts])
  barcodeIndexRef.current = barcodeIndex
  barcodeFrameEndIndexRef.current = barcodeFrameEndIndex
  productIdIndexRef.current = productIdIndex

  const { rankedProducts, exactCodeMatch, hasCodePrefixCollision } = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) {
      return { rankedProducts: allProducts, exactCodeMatch: null, exactSkuMatch: null, hasCodePrefixCollision: false }
    }
    const matches = []
    let exactSkuMatch = null
    let exactBarcodeMatch = null
    let prefixCollision = false

    for (const product of allProducts) {
      if (product.is_active === false) continue
      const sku = (product.sku || '').trim().toLowerCase()
      const barcode = (product.barcode || '').trim().toLowerCase()

      if (sku && sku === query && !exactSkuMatch) {
        exactSkuMatch = product
      } else if (barcode && barcode === query && !exactBarcodeMatch) {
        exactBarcodeMatch = product
      }
      if (
        (sku.length > query.length && sku.startsWith(query)) ||
        (barcode.length > query.length && barcode.startsWith(query))
      ) {
        prefixCollision = true
      }

      const skuRank = skuMatchRank(product.sku, query)
      if (awaitingCatalog && skuRank !== 2) continue
      const name = (product.name || '').toLowerCase()
      let score = 0
      if (name === query || barcode === query) score = 4
      else if (name.startsWith(query)) score = 3
      else if (name.includes(query)) score = 2
      else if (barcode.includes(query)) score = 1
      if (skuRank || score) matches.push({ product, skuRank, score })
    }
    const sorted = matches.sort((a, b) =>
      b.skuRank - a.skuRank || b.score - a.score ||
      Number(b.product.category_id === selectedCategory) - Number(a.product.category_id === selectedCategory) ||
      a.product.name.localeCompare(b.product.name)
    ).map(({ product }) => product)

    return {
      rankedProducts: sorted,
      exactCodeMatch: exactSkuMatch || exactBarcodeMatch,
      exactSkuMatch,
      hasCodePrefixCollision: prefixCollision,
    }
  }, [allProducts, searchQuery, selectedCategory, awaitingCatalog])

  const products = useMemo(() => selectedCategory === 'ALL' ? rankedProducts
    : rankedProducts.filter(p => p.category_id === selectedCategory), [rankedProducts, selectedCategory])
  const searchDropdownResults = searchQuery.trim() ? rankedProducts.slice(0, 8) : []

  async function resolveBarcodeProduct(code) {
    const localProduct = barcodeIndexRef.current.get(code)
    if (localProduct) return localProduct

    const cached = barcodeLookupCacheRef.current.get(code)
    if (cached && cached.expiresAt > Date.now()) return cached.product

    const pending = barcodeRequestsRef.current.get(code)
    if (pending) return pending

    const request = productsService.byBarcode(code)
      .then((response) => {
        const product = response.data?.data
        const exactBarcode = String(product?.barcode || '').trim()
        const activeProduct = product && product.is_active !== false && exactBarcode === code ? product : null
        barcodeLookupCacheRef.current.set(code, { product: activeProduct, expiresAt: Date.now() + (activeProduct ? 60000 : 5000) })
        if (activeProduct) {
          barcodeIndexRef.current.set(code, activeProduct)
          barcodeFrameEndIndexRef.current = createBarcodeFrameEndIndex([
            ...productIdIndexRef.current.values(),
            activeProduct,
          ])
          productIdIndexRef.current.set(activeProduct.id, activeProduct)
          setAllProducts((previous) => previous.some((row) => row.id === activeProduct.id) ? previous : [...previous, activeProduct])
        }
        return activeProduct
      })
      .finally(() => barcodeRequestsRef.current.delete(code))
    barcodeRequestsRef.current.set(code, request)
    return request
  }

  function processBarcodeQueue() {
    if (scanProcessingRef.current) return scanProcessingPromiseRef.current
    scanProcessingRef.current = true
    const processing = (async () => {
      while (scanQueueRef.current.length > 0) {
        const scan = scanQueueRef.current.shift()
        if (scan.session !== scanSessionRef.current) continue
        try {
          const product = await resolveBarcodeProduct(scan.code)
          if (scan.session !== scanSessionRef.current) continue
          if (!product) {
            toast.error('No item uses this barcode. Search by item name.')
            continue
          }
          const added = handleAddProductRef.current?.(product, { focusQuantity: false })
          if (added) {
            setSearchQuery('')
            setShowProductDropdown(false)
            setDropdownSelectedIndex(0)
            setActiveZone('SEARCH')
            searchRef.current?.focus()
            searchRef.current?.select?.()
          }
        } catch (error) {
          if (scan.session !== scanSessionRef.current) continue
          toast.error(error.response?.status === 404
            ? 'No item uses this barcode. Search by item name.'
            : 'Couldn’t check this barcode. Check the connection and scan again.')
        }
      }
    })().finally(() => {
      scanProcessingRef.current = false
      scanProcessingPromiseRef.current = null
      if (scanQueueRef.current.length > 0 && !scannerModalRef.current) {
        scanProcessingPromiseRef.current = scanProcessorRef.current?.()
      }
    })
    scanProcessingPromiseRef.current = processing
    return processing
  }
  scanProcessorRef.current = processBarcodeQueue

  const enqueueBarcodeScan = useCallback((barcode, frameSession = scanSessionRef.current) => {
    const code = String(barcode || '').trim()
    if (!code || frameSession !== scanSessionRef.current || scannerPausedRef.current || scannerModalRef.current) return
    scanQueueRef.current.push({ code, session: frameSession })
    scanProcessorRef.current?.()
  }, [])

  function invalidateBarcodeScans() {
    scanSessionRef.current += 1
    scanQueueRef.current.length = 0
  }

  useEffect(() => {
    const sessionRef = scanSessionRef
    const queueRef = scanQueueRef
    return () => {
      sessionRef.current += 1
      queueRef.current.length = 0
    }
  }, [])

  const handleScannerFramePending = useCallback((pending) => {
    scannerFramePendingRef.current = pending
    if (!pending) {
      scannerFrameIdleResolverRef.current?.()
      scannerFrameIdleResolverRef.current = null
    }
  }, [])
  const isKnownBarcodeFrameEnd = useCallback((code) => barcodeFrameEndIndexRef.current.has(code), [])
  const isKnownBarcode = useCallback((code) => barcodeIndexRef.current.has(code), [])

  useBarcodeScanner(enqueueBarcodeScan, {
    enabled: true,
    minLength: showPaymentModal ? 8 : 4,
    editableQuantityIdleDelay: 350,
    sessionKey: scanSessionRef.current,
    onInputStart: primeSuccessBell,
    onFramePending: handleScannerFramePending,
    isKnownFrameEnd: isKnownBarcodeFrameEnd,
    isKnownBarcode,
  })

  const itemsRef = useRef(items)
  itemsRef.current = items

  const handleAddProduct = useCallback((product, { focusQuantity = true } = {}) => {
    if (!product) return false
    const result = addItem(product, 1)
    if (!result.added) {
      if (result.reason === 'stock' && result.available <= 0) {
        toast.error(`${product.name} is out of stock`)
      } else if (result.reason === 'stock') {
        const unitLabel = result.unit || product.pricing_unit || product.base_unit || 'units'
        toast.error(`Cannot add more. Only ${result.available} ${unitLabel} available in stock.`)
      }
      return false
    }
    const productId = product.id || product.product_id
    lastAddedProductIdRef.current = productId
    setLastAddedId(productId)
    pendingCartScrollRef.current = productId
    setQuantityFocusRequest((current) => {
      if (!focusQuantity) return current.productId === null ? current : { ...current, productId: null }
      return { productId, revision: current.revision + 1 }
    })
    playSuccessBell()
    toast.success(`${product.name} added to cart`, { id: 'pos-cart-added', duration: 1500 })
    return true
  }, [addItem, playSuccessBell])

  const handleCartIncrement = useCallback((productId, amount = 1) => {
    const result = incrementItem(productId, amount, productIdIndexRef.current.get(productId))
    if (!result.updated) {
      if (result.reason === 'stock') {
        toast.error(`Cannot add more. Only ${result.available} ${result.unit || 'units'} available in stock.`)
      }
      return false
    }
    playSuccessBell()
    return true
  }, [incrementItem, playSuccessBell])

  const handleCartQuantityUpdate = useCallback((productId, quantity) => {
    const result = updateQuantity(productId, quantity)
    if (!result.updated && result.reason === 'stock') {
      toast.error(`That quantity exceeds the available stock of ${result.available} ${result.unit || 'units'}.`)
    }
    return result
  }, [updateQuantity])

  const handleCartRemove = useCallback((productId) => {
    if (lastAddedProductIdRef.current === productId) {
      lastAddedProductIdRef.current = [...itemsRef.current].reverse().find((item) => item.product_id !== productId)?.product_id || null
    }
    setLastAddedId((current) => (current === productId ? null : current))
    removeItem(productId)
  }, [removeItem])

  function openClearConfirm() {
    scannerPausedRef.current = true
    scannerModalRef.current = true
    setShowClearConfirm(true)
  }

  function closeClearConfirm() {
    setShowClearConfirm(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }

  function openQuickCustomerModal() {
    invalidateBarcodeScans()
    scannerPausedRef.current = true
    scannerModalRef.current = true
    setShowQuickCustomerModal(true)
  }

  function closeQuickCustomerModal() {
    setShowQuickCustomerModal(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }

  function handleClosePayment() {
    setShowPaymentModal(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }

  function closeReceipt() {
    setShowReceiptModal(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }

  function handleCustomerChange(nextCustomer) {
    invalidateBarcodeScans()
    setCustomer(nextCustomer)
  }
  // Consume the latest addition after React commits; scroll only outside the viewport.
  // No timer backlog or smooth-scroll animations during scanner bursts.
  useLayoutEffect(() => {
    const productId = pendingCartScrollRef.current
    if (!productId) return
    pendingCartScrollRef.current = null
    const container = cartContainerRef.current
    const row = document.getElementById(`cart-item-${productId}`)
    if (!container || !row) return
    const bounds = container.getBoundingClientRect()
    const itemBounds = row.getBoundingClientRect()
    if (itemBounds.top < bounds.top) container.scrollTop += itemBounds.top - bounds.top
    else if (itemBounds.bottom > bounds.bottom) container.scrollTop += itemBounds.bottom - bounds.bottom
  })

  const {
    selectedProductIndex,
    setSelectedProductIndex,
    selectedCartIndex,
    setSelectedCartIndex,
    activeZone,
    setActiveZone,
    productColumnCount,
  } = usePOSKeyboard({
    products,
    cartItems: items,
    onAddProduct: handleAddProduct,
    onIncrementCartItem: handleCartIncrement,
    onUpdateCartQuantity: handleCartQuantityUpdate,
    onRemoveCartItem: handleCartRemove,
    onToggleCartUnit: (productId) => {
      const item = items.find((i) => i.product_id === productId)
      if (!item) return
      if (item.unit_category === 'WEIGHT') {
        updateUnit(productId, item.unit === 'g' ? 'kg' : 'g')
      } else if (item.unit_category === 'VOLUME') {
        updateUnit(productId, item.unit === 'ml' ? 'L' : 'ml')
      } else if (item.unit_category === 'LENGTH') {
        const lengthUnits = ['m', 'cm', 'yd']
        const nextIdx = (lengthUnits.indexOf(item.unit) + 1) % lengthUnits.length
        updateUnit(productId, lengthUnits[nextIdx])
      }
    },
    onOpenPayment: () => handleOpenPayment(),
    onOpenClearConfirm: () => openClearConfirm(),
    onOpenCustomerModal: () => {
      const input = document.querySelector('[data-testid="customer-search-inline-input"]')
      if (input) {
        input.focus()
      }
    },
    isModalOpen: isAnyModalOpen,
    searchRef,
  })

  const handleAddProductRef = useRef(handleAddProduct)
  handleAddProductRef.current = handleAddProduct
  const lastAutoCodeQueryRef = useRef('')

  // Auto-add product directly when an exact product code (SKU or barcode) is typed in the search bar
  useEffect(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase()
    if (!normalizedQuery) {
      lastAutoCodeQueryRef.current = ''
      return
    }
    if (isAnyModalOpen || awaitingCatalog || !exactCodeMatch) return
    if (lastAutoCodeQueryRef.current === normalizedQuery) return

    const delay = hasCodePrefixCollision ? 400 : 120
    const timer = setTimeout(() => {
      lastAutoCodeQueryRef.current = normalizedQuery
      const added = handleAddProductRef.current(exactCodeMatch, {
        focusQuantity: false,
      })
      if (added) {
        setSearchQuery('')
        setShowProductDropdown(false)
        setDropdownSelectedIndex(0)
        setSelectedProductIndex(0)
        setActiveZone('SEARCH')
        searchRef.current?.focus()
        searchRef.current?.select?.()
      }
    }, delay)

    return () => clearTimeout(timer)
  }, [searchQuery, exactCodeMatch, hasCodePrefixCollision, awaitingCatalog, isAnyModalOpen, setSelectedProductIndex, setActiveZone])

  // Reset selected product highlight when search query or filtered list changes
  useEffect(() => {
    if (typeof setSelectedProductIndex === 'function') {
      setSelectedProductIndex(0)
    }
  }, [searchQuery, setSelectedProductIndex])

  // Scroll highlighted product card into view during keyboard navigation
  useEffect(() => {
    if (products.length > 0 && selectedProductIndex >= 0 && selectedProductIndex < products.length) {
      const targetProd = products[selectedProductIndex]
      if (targetProd) {
        const el = document.getElementById(`product-card-${targetProd.id}`)
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        }
      }
    }
  }, [selectedProductIndex, products])

  // Close search dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (searchDropdownContainerRef.current && !searchDropdownContainerRef.current.contains(e.target)) {
        setShowProductDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Auto-scroll highlighted dropdown item into view
  useEffect(() => {
    if (showProductDropdown && searchDropdownResults.length > 0) {
      const el = document.getElementById(`search-dropdown-item-${dropdownSelectedIndex}`)
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [dropdownSelectedIndex, showProductDropdown, searchDropdownResults.length])

  // Centralized keyboard & barcode search submission
  async function handleSearchSubmit() {
    const q = searchQuery.trim()
    if (!q) {
      if (products.length > 0) {
        const target = products[selectedProductIndex] || products[0]
        if (target) {
          handleAddProduct(target)
        }
      }
      return
    }

    const target = rankedProducts[0]
    if (target) {
      if (handleAddProduct(target)) {
        setSearchQuery('')
        setSelectedProductIndex(0)
      }
      return
    }

    // Fallback: Query backend by search term (name/SKU/barcode) or barcode for uncached database products
    try {
      const searchRes = await productsService.list({ search: q, per_page: 10, is_active: true })
      if (searchRef.current?.value.trim() !== q) return
      const found = searchRes.data?.data || []
      if (found.length > 0) {
        setAllProducts((prev) => {
          const existingIds = new Set(prev.map((p) => p.id))
          const newOnes = found.filter((p) => !existingIds.has(p.id))
          return newOnes.length > 0 ? [...prev, ...newOnes] : prev
        })
        if (handleAddProduct(found[0])) {
          setSearchQuery('')
          setSelectedProductIndex(0)
        }
        return
      }
    } catch {
      // fallback to barcode query
    }

    // Direct barcode scanner endpoint fallback
    enqueueBarcodeScan(q)
  }

  async function handleOpenPayment() {
    if (scannerPausedRef.current || checkoutPreparingRef.current || paymentPending.current) return
    checkoutPreparingRef.current = true
    let paymentOpened = false
    try {
      // Include a legacy scanner frame that is still waiting for its idle boundary.
      while (true) {
        if (scannerFramePendingRef.current) {
          await new Promise((resolve) => { scannerFrameIdleResolverRef.current = resolve })
        }
        const pendingScans = scanProcessingPromiseRef.current
        if (pendingScans) await pendingScans
        if (!scannerFramePendingRef.current && !scanProcessingRef.current && scanQueueRef.current.length === 0) break
      }

      scannerPausedRef.current = true
      const cart = getCartSnapshot()
      const cartItems = cart.items
      if (cartItems.length === 0) return
      const unentered = cartItems.find(
        (i) => i.quantity === '' || isNaN(parseFloat(i.quantity)) || parseFloat(i.quantity) <= 0
      )
      if (unentered) {
        toast.error(`Please enter a quantity for ${unentered.name}`)
        return
      }
      const badPrice = cartItems.find((i) => {
        const p = parseFloat(i.our_price)
        return i.our_price === '' || isNaN(p) || p < 0
      })
      if (badPrice) {
        toast.error(`Enter the selling price for ${badPrice.name}`)
        return
      }

      // Verify all cart items against one indexed snapshot before opening payment.
      const checkoutStockIndex = getCartStockIndex(cartItems)
      for (const item of cartItems) {
        const product = productIdIndexRef.current.get(item.product_id)
        const maxStock = getAvailableStockForItem(item, checkoutStockIndex, product)
        const requested = parseFloat(item.quantity) || 0
        if (requested > maxStock) {
          const unitLabel = item.unit || item.base_unit || 'units'
          toast.error(`Cannot checkout. Only ${maxStock} ${unitLabel} of ${item.name} available in stock.`)
          return
        }
      }

      invalidateBarcodeScans()
      scannerModalRef.current = true
      setShowPaymentModal(true)
      paymentOpened = true
    } finally {
      checkoutPreparingRef.current = false
      if (!paymentOpened) scannerPausedRef.current = false
    }
  }

  async function handlePaymentConfirm({ amount_paid, payment_method = 'CASH' }) {
    if (paymentPending.current) return
    paymentPending.current = true
    scannerPausedRef.current = true
    scannerModalRef.current = true
    setPaymentError('')
    setIsSubmitting(true)
    try {
      const checkoutCart = getCartSnapshot()
      const payload = {
        items: checkoutCart.items.map((i) => ({
          product_id: i.product_id,
          quantity: parseFloat(i.quantity) || 0,
          unit: i.unit,
          predefined_discount_applied: i.apply_predefined_discount !== false,
          is_wholesale: Boolean(i.is_wholesale),
          wholesale_price: parseFloat(i.wholesale_price) || 0,
          our_price: parseFloat(i.our_price),
          discount: parseFloat(i.discount) || 0,
        })),
        customer_id: checkoutCart.customer?.id || null,
        payment_method,
        amount_paid,
        additional_charge: Number(checkoutCart.additional_charge) || 0,
      }
      const res = await salesService.create(payload)
      const sale = res.data?.data
      setCompletedSale(sale)
      setShowPaymentModal(false)
      setShowReceiptModal(true)
      invalidateBarcodeScans()
      clearCart()
      toast.success('Sale completed successfully!')
      broadcastRealtimeEvent('sale:created', sale)
      try {
        const productsRes = await productsService.list({ per_page: 100, is_active: true })
        const refreshedProducts = productsRes.data?.data || []
        setAllProducts(refreshedProducts)
        barcodeIndexRef.current = createBarcodeIndex(refreshedProducts)
        barcodeFrameEndIndexRef.current = createBarcodeFrameEndIndex(refreshedProducts)
        productIdIndexRef.current = new Map(refreshedProducts.map((product) => [product.id, product]))
        setCatalogTotal(productsRes.data?.meta?.total || 0)
      } catch (e) {
        console.warn('Failed to refresh products:', e)
      }
    } catch (err) {
      setPaymentError(!err.response || err.response.status >= 500
        ? 'We couldn’t confirm whether this bill was saved. Ask a manager to check Sales before taking payment again.'
        : err.response.data?.error?.message || 'Check the items and payment amount before confirming.')
      try {
        const productsRes = await productsService.list({ per_page: 100, is_active: true })
        const refreshedProducts = productsRes.data?.data || []
        setAllProducts(refreshedProducts)
        barcodeIndexRef.current = createBarcodeIndex(refreshedProducts)
        barcodeFrameEndIndexRef.current = createBarcodeFrameEndIndex(refreshedProducts)
        productIdIndexRef.current = new Map(refreshedProducts.map((product) => [product.id, product]))
        setCatalogTotal(productsRes.data?.meta?.total || 0)
      } catch (e) {
        console.warn('Failed to refresh products:', e)
      }
    } finally {
      paymentPending.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <div className="pos-workspace flex h-screen bg-slate-100/60 overflow-hidden relative selection:bg-primary-500 selection:text-white">
      {/* Subtle ambient light gradient background */}
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(59,130,246,0.08),rgba(255,255,255,0))]" />

      {/* ── LEFT PANEL: Product Search ── */}
      <div className="pos-catalog flex flex-col flex-1 min-w-0 p-4 gap-3 relative z-10">
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={logoUrl || '/logo.png'}
              alt="Store Logo"
              className="h-9 w-auto object-contain hidden sm:block drop-shadow-xs"
            />
            <div className="min-w-0">
              <h1 className="max-w-[260px] truncate text-lg font-extrabold leading-tight tracking-tight" style={{ color: storeNameColor || '#1e40af' }} title={storeName || 'Store'}>
                {storeName || 'Store'}
              </h1>
            </div>
           
          </div>
          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 sm:gap-3">
            <RefreshPageButton size="sm" />
            {['ADMIN', 'MANAGER', 'SUPERADMIN'].includes(user?.role) && (
              <button
                onClick={() => navigate('/dashboard')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/90 bg-white/80 backdrop-blur-md hover:border-primary-200 hover:bg-white text-slate-700 hover:text-primary-700 transition-all text-xs font-bold shadow-glass-sm hover:shadow-glass"
              >
                <svg className="w-4 h-4 text-slate-500 group-hover:text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                </svg>
                <span>Dashboard</span>
              </button>
            )}

            <button
              onClick={() => { setLogoutError(''); setShowLogoutModal(true) }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/90 bg-white/80 backdrop-blur-md hover:border-danger-200 hover:bg-danger-50/60 text-slate-600 hover:text-danger-600 transition-all text-xs font-bold shadow-glass-sm hover:shadow-glass"
              title="Sign out of POS"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              <span>Sign Out</span>
            </button>
             <div className="text-right">
              <p className="text-sm font-bold uppercase tracking-wider text-primary-600 leading-tight">{user?.role === 'CASHIER' ? 'Cashier' : user?.role}</p>
              
            </div>
          </div>
        </div>

        {/* Search bar */}
        <div ref={searchDropdownContainerRef} className="relative">
          <div className="absolute inset-y-0 left-3.5 flex items-center pointer-events-none">
            <svg className="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <input
            id="pos-product-search"
            ref={searchRef}
            type="text"
            value={searchQuery}
            onFocus={() => {
              primeSuccessBell()
              if (searchQuery.trim().length > 0) {
                setShowProductDropdown(true)
              }
            }}
            onChange={(e) => {
              const val = e.target.value
              setSearchQuery(val)
              setShowProductDropdown(val.trim().length > 0)
              setDropdownSelectedIndex(0)
            }}
            onKeyDown={(e) => {
              const hasDropdown = showProductDropdown && searchDropdownResults.length > 0
              const cols = productColumnCount || 2

              if (e.key === 'ArrowDown') {
                e.preventDefault()
                if (hasDropdown) {
                  const nextIdx = (dropdownSelectedIndex + 1) % searchDropdownResults.length
                  setDropdownSelectedIndex(nextIdx)
                  const target = searchDropdownResults[nextIdx]
                  if (target) {
                    const gridIdx = products.findIndex((p) => p.id === target.id)
                    if (gridIdx >= 0) setSelectedProductIndex(gridIdx)
                  }
                } else if (products.length > 0) {
                  setActiveZone('PRODUCTS')
                  setSelectedProductIndex((i) => Math.min(products.length - 1, i + cols))
                }
                return
              }

              if (e.key === 'ArrowUp') {
                e.preventDefault()
                if (hasDropdown) {
                  const prevIdx = (dropdownSelectedIndex - 1 + searchDropdownResults.length) % searchDropdownResults.length
                  setDropdownSelectedIndex(prevIdx)
                  const target = searchDropdownResults[prevIdx]
                  if (target) {
                    const gridIdx = products.findIndex((p) => p.id === target.id)
                    if (gridIdx >= 0) setSelectedProductIndex(gridIdx)
                  }
                } else if (products.length > 0) {
                  setSelectedProductIndex((i) => Math.max(0, i - cols))
                }
                return
              }

              if (e.key === 'ArrowRight') {
                if (e.currentTarget.value.length > 0) {
                  return
                }
                e.preventDefault()
                if (products.length > 0) {
                  setActiveZone('PRODUCTS')
                  setSelectedProductIndex((i) => Math.min(products.length - 1, i + 1))
                }
                return
              }

              if (e.key === 'ArrowLeft') {
                if (e.currentTarget.value.length > 0) {
                  return
                }
                e.preventDefault()
                if (products.length > 0) {
                  setActiveZone('PRODUCTS')
                  setSelectedProductIndex((i) => Math.max(0, i - 1))
                }
                return
              }

              if (e.key === 'Escape') {
                setShowProductDropdown(false)
                return
              }

              if (e.key === 'Enter') {
                if (!e.currentTarget.value.trim()) {
                  let lastProductId = lastAddedProductIdRef.current
                  let lastItemIndex = items.findIndex((item) => item.product_id === lastProductId)
                  if (lastItemIndex < 0 && items.length > 0) {
                    lastItemIndex = items.length - 1
                    lastProductId = items[lastItemIndex].product_id
                    lastAddedProductIdRef.current = lastProductId
                  }
                  if (lastItemIndex >= 0) {
                    e.preventDefault()
                    e.stopPropagation()
                    setActiveZone('CART')
                    setSelectedCartIndex(lastItemIndex)
                    setQuantityFocusRequest((current) => ({
                      productId: lastProductId,
                      revision: current.revision + 1,
                    }))
                    return
                  }
                }
                e.preventDefault()
                e.stopPropagation()
                if (hasDropdown) {
                  const target = searchDropdownResults[dropdownSelectedIndex] || searchDropdownResults[0]
                  if (target) {
                    if (handleAddProduct(target)) {
                      setSearchQuery('')
                      setShowProductDropdown(false)
                      setDropdownSelectedIndex(0)
                      searchRef.current?.focus()
                    }
                    return
                  }
                }
                handleSearchSubmit()
                setShowProductDropdown(false)
                searchRef.current?.focus()
                return
              }
            }}
            placeholder="Search by SKU, name, or scan barcode… (S / F1)"
            className="w-full pl-10 pr-9 py-2.5 rounded-2xl border border-white/90 bg-white/90 backdrop-blur-md shadow-glass-sm text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('')
                setShowProductDropdown(false)
                setDropdownSelectedIndex(0)
                searchRef.current?.focus()
              }}
              className="absolute inset-y-0 right-3.5 flex items-center text-slate-400 hover:text-slate-600"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}

          {/* Autocomplete Dropdown Menu */}
          {showProductDropdown && searchDropdownResults.length > 0 && (
            <div
              data-testid="product-search-dropdown"
              className="absolute left-0 right-0 top-full mt-2 z-50 max-h-80 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl"
            >
              {searchDropdownResults.map((product, idx) => {
                const isSelected = idx === dropdownSelectedIndex
                const isOut = Number(product.quantity) <= 0
                const lowStock = !isOut && Number(product.quantity) <= Number(product.low_stock_threshold || 5)
                const currentPrice = product.our_price || product.price

                return (
                  <div
                    key={product.id}
                    id={`search-dropdown-item-${idx}`}
                    data-testid={`search-dropdown-item-${product.id}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setDropdownSelectedIndex(idx)}
                    onClick={() => {
                      if (handleAddProduct(product)) {
                        setSearchQuery('')
                        setShowProductDropdown(false)
                        setDropdownSelectedIndex(0)
                        searchRef.current?.focus()
                      }
                    }}
                    className={`pos-search-suggestion relative flex items-center gap-3 rounded-xl border px-3 py-2.5 cursor-pointer transition-all duration-150 select-none ${
                      isSelected
                        ? 'border-blue-700/80 bg-gradient-to-r from-slate-950 via-blue-950 to-indigo-950 text-white shadow-[0_10px_24px_-12px_rgba(15,23,42,0.75)] ring-1 ring-blue-400/35'
                        : 'border-transparent text-slate-800 hover:border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {/* Left: Thumbnail/Icon + Product Info */}
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {unifiedProductImageUrl || product.image_url ? (
                        <img
                          src={unifiedProductImageUrl || product.image_url}
                          alt=""
                          className={`h-11 w-11 flex-shrink-0 rounded-xl border object-cover shadow-sm ${
                            isSelected ? 'border-white/20' : 'border-slate-200'
                          }`}
                        />
                      ) : (
                        <div className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl border shadow-sm ${
                          isSelected
                            ? 'border-white/15 bg-white/10 text-blue-200'
                            : 'border-blue-100 bg-blue-50 text-blue-500'
                        }`}>
                          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                          </svg>
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className={`truncate text-[13px] font-bold leading-5 ${isSelected ? 'text-white' : 'text-slate-900'}`}>
                              {product.name}
                            </span>
                            {product.unit_category && (
                              <span className={`flex-shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.12em] ${
                                isSelected
                                  ? 'border-white/20 bg-white/15 text-blue-100'
                                  : 'border-slate-200 bg-white text-slate-500 shadow-[0_1px_3px_rgba(15,23,42,0.05)]'
                              }`}>
                                {product.base_unit || product.unit_category}
                              </span>
                            )}
                          </div>
                          <span className={`text-sm font-extrabold tracking-tight ${isSelected ? 'text-sky-300' : 'text-blue-700'}`}>
                            {formatCurrency(currentPrice)}
                          </span>
                        </div>
                        <div className={`mt-0.5 flex min-w-0 items-center gap-2 truncate text-[10px] font-medium ${isSelected ? 'text-slate-300' : 'text-slate-400'}`}>
                          <span className="truncate font-mono tracking-wide">({product.sku || 'Product'})</span>
                          {product.barcode && <span className={`truncate border-l pl-2 ${isSelected ? 'border-white/20' : 'border-slate-200'}`}>Barcode: {product.barcode}</span>}
                        </div>
                      </div>
                    </div>

                    {/* Right: Stock Quantity & Cost Price */}
                    <div className="flex flex-shrink-0 items-center gap-3 sm:gap-24">
                      <div className="flex min-w-0 justify-start sm:w-[104px] sm:flex-shrink-0">
                        {isOut ? (
                          <span className={`inline-flex h-7 items-center justify-start whitespace-nowrap rounded-lg border px-2.5 text-left text-[11px] font-bold leading-none sm:w-full ${
                            isSelected
                              ? 'border-rose-400/50 bg-rose-500/25 text-rose-200'
                              : 'border-rose-300/85 bg-rose-100/80 text-rose-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]'
                          }`}>
                            Out of Stock
                          </span>
                        ) : (
                          <span
                            className={`inline-flex h-7 items-center justify-start whitespace-nowrap rounded-lg border px-2.5 text-left text-[12px] font-bold leading-none tabular-nums sm:w-full ${
                              isSelected
                                ? lowStock
                                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                                  : 'border-blue-400/40 bg-blue-500/20 text-blue-100'
                                : lowStock
                                  ? 'border-amber-300/90 bg-amber-100/80 text-amber-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]'
                                  : 'border-blue-200/90 bg-blue-100/80 text-blue-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]'
                            }`}
                          >
                            {formatQuantityWithUnit(product.quantity, product.base_unit)}
                          </span>
                        )}
                      </div>
                      <div className="flex min-w-0 justify-end sm:min-w-[148px] sm:flex-shrink-0">
                        {product.cost_price != null && product.cost_price !== '' && (
                          <div
                            className={`inline-flex h-7 items-center justify-between gap-2 whitespace-nowrap rounded-lg border px-2.5 sm:w-full ${
                              isSelected
                                ? 'border-white/20 bg-white/10'
                                : 'border-slate-300/80 bg-slate-50/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]'
                            }`}
                          >
                            <span className={`text-[12px] font-bold uppercase leading-none tracking-wider ${isSelected ? 'text-blue-200' : 'text-blue-900'}`}>
                              Cost
                            </span>
                            <span className={`font-mono text-[15px] font-extrabold leading-none tabular-nums ${isSelected ? 'text-white' : 'text-blue-950'}`}>
                              {formatAmount(product.cost_price)}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Category filter tabs */}
        {!isLoadingProducts && categories.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
            <button
              onClick={() => setSelectedCategory('ALL')}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all shadow-2xs ${
                selectedCategory === 'ALL'
                  ? 'bg-gradient-to-r from-primary-600 to-indigo-600 text-white shadow-primary-glow border border-transparent'
                  : 'bg-white/80 backdrop-blur-md text-slate-600 border border-slate-200/80 hover:bg-white hover:text-slate-900'
              }`}
            >
              All
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all shadow-2xs ${
                  selectedCategory === cat.id
                    ? 'bg-gradient-to-r from-primary-600 to-indigo-600 text-white shadow-primary-glow border border-transparent'
                    : 'bg-white/80 backdrop-blur-md text-slate-600 border border-slate-200/80 hover:bg-white hover:text-slate-900'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        )}

        {/* Product grid */}
        <div className="flex-1 overflow-y-auto">
          {isLoadingProducts && (
            <div className="pos-product-grid grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="bg-white/80 backdrop-blur-md rounded-2xl p-3 border border-white/90 shadow-glass-sm animate-pulse">
                  <div className="w-full h-24 bg-slate-200/80 rounded-xl mb-2.5" />
                  <div className="h-4 bg-slate-200/80 rounded mb-1.5" />
                  <div className="h-3 bg-slate-100 rounded w-2/3" />
                </div>
              ))}
            </div>
          )}

          {catalogError && <section role="alert" className="rounded-xl bg-amber-50 p-4">Couldn’t load the product list. <button type="button" className="underline" onClick={() => setCatalogAttempt(n => n + 1)}>Try again</button></section>}
          {!catalogError && !isLoadingProducts && products.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400">
              <svg className="w-12 h-12 mb-2 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-sm font-semibold">{awaitingCatalog ? 'Searching…' : searchQuery ? `No products found for "${searchQuery}"` : 'No products in this category'}</p>
            </div>
          )}

          {!isLoadingProducts && products.length > 0 && (
            <POSProductGrid
              products={products}
              selectedProductIndex={selectedProductIndex}
              unifiedProductImageUrl={unifiedProductImageUrl}
              onAddProduct={handleAddProduct}
            />
          )}
        </div>
      </div>

      {/* ── RIGHT PANEL: Cart + Payment ── */}
      <div className="pos-cart relative z-20 flex w-[clamp(460px,32.4vw,622px)] flex-shrink-0 flex-col border-l border-white/90 bg-white/90 shadow-glass-xl backdrop-blur-xl">
        {/* Cart header */}
        <div className="flex items-center justify-between border-b border-slate-100 bg-white/90 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary-50 text-primary-600 flex items-center justify-center">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
              </svg>
            </div>
            <h2 className="font-extrabold text-slate-900 tracking-tight">Cart</h2>
            {items.length > 0 && (
              <Badge variant="primary">
                {distinct_items || items.length} distinct item{(distinct_items || items.length) !== 1 ? 's' : ''} ({total_quantity || items.reduce((s, i) => s + Number(i.quantity || 0), 0)} units)
              </Badge>
            )}
          </div>
          {items.length > 0 && (
            <button
              onClick={openClearConfirm}
              className="text-xs font-bold text-danger-500 hover:text-danger-700 hover:bg-danger-50 px-2.5 py-1 rounded-lg transition"
              title="Clear cart (F4)"
            >
              Clear
            </button>
          )}
        </div>

        {/* Inline customer selector with Quick Register button */}
        <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-2.5">
          <InlineCustomerSelector
            customer={customer}
            customersList={allCustomers}
            onSelect={handleCustomerChange}
            onOpenQuickCustomer={openQuickCustomerModal}
          />
          <button
            type="button"
            onClick={openQuickCustomerModal}
            className="px-3 py-1.5 bg-primary-50/80 hover:bg-primary-100 text-primary-700 border border-primary-200/80 rounded-xl flex items-center gap-1 text-xs font-bold transition shadow-2xs flex-shrink-0"
            title="Quick Register Customer (+)"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
            <span>New</span>
          </button>
        </div>

        {/* Cart items */}
        <div ref={cartContainerRef} data-cart-scroll-container className="flex-1 space-y-2 overflow-y-auto bg-gradient-to-b from-slate-50/75 via-white/80 to-primary-50/25 px-4 py-2.5">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-300 py-12">
              <div className="w-16 h-16 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-center mb-3">
                <svg className="w-8 h-8 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                </svg>
              </div>
              <p className="text-sm font-bold text-slate-600">Cart is empty</p>
              <p className="text-xs text-slate-400 mt-0.5">Search for products to add</p>
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((item, idx) => (
                <CartItem
                  key={item.product_id}
                  item={item}
                  index={idx}
                  maxStock={getAvailableStockForItem(item, cartStockIndex, productIdIndexRef.current.get(item.product_id))}
                  isSelected={activeZone === 'CART' && selectedCartIndex === idx}
                  isLastAdded={lastAddedId === item.product_id}
                  focusSignal={quantityFocusRequest.productId === item.product_id ? quantityFocusRequest.revision : 0}
                  onUpdate={handleCartQuantityUpdate}
                  onIncrement={handleCartIncrement}
                  onRemove={handleCartRemove}
                  onToggleDiscount={togglePredefinedDiscount}
                  onToggleWholesale={toggleWholesale}
                  onOurPriceChange={updateOurPrice}
                  onUnitChange={updateUnit}
                />
              ))}
              <div ref={cartEndRef} />
            </div>
          )}
        </div>

        {/* Totals + actions */}
        <div className="space-y-3 border-t border-white/90 bg-gradient-to-br from-white/90 via-white/80 to-blue-50/55 px-5 py-3.5 shadow-[0_-8px_20px_-20px_rgba(37,99,235,0.32)] backdrop-blur-xl">
          {/* Breakdown summary */}
          <div className="space-y-1 border-y border-slate-100 py-2 text-xs font-semibold text-slate-600">
            {Number(predefined_discounts || 0) > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span className="font-bold">-{formatCurrency(predefined_discounts)}</span>
              </div>
            )}
            {tax > 0 && (
              <div className="flex justify-between text-slate-500">
                <span>Tax</span>
                <span className="font-bold">{formatCurrency(tax)}</span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white/85 px-3 py-2 text-sm shadow-2xs">
            <label htmlFor="pos-additional-charge" className="font-semibold text-slate-700">Additional Charge</label>
            <div className="flex w-36 items-center rounded-lg border border-slate-200 bg-white px-2 focus-within:border-primary-400 focus-within:ring-2 focus-within:ring-primary-500/20">
              <span className="mr-1 text-xs font-semibold text-slate-500">{currencySymbol}</span>
              <input
                id="pos-additional-charge"
                data-testid="pos-additional-charge"
                type="text"
                inputMode="decimal"
                value={additional_charge}
                disabled={items.length === 0}
                onChange={(event) => {
                  let value = event.target.value.replace(/[^\d.]/g, '')
                  const parts = value.split('.')
                  if (parts.length > 2) value = `${parts[0]}.${parts.slice(1).join('')}`
                  const decimalParts = value.split('.')
                  if (decimalParts.length === 2) value = `${decimalParts[0]}.${decimalParts[1].slice(0, 2)}`
                  updateAdditionalCharge(value)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    document.querySelector('[data-testid="pos-charge-button"]')?.click()
                  }
                }}
                onBlur={() => {
                  if (additional_charge !== '' && Number.isFinite(Number(additional_charge))) {
                    updateAdditionalCharge(Number(additional_charge).toFixed(2))
                  }
                }}
                placeholder="0.00"
                aria-label="Additional charge"
                className="min-w-0 flex-1 bg-transparent py-1 text-right font-mono font-bold text-slate-900 outline-none disabled:text-slate-400"
              />
            </div>
          </div>

          {/* Total */}
          <div className="flex max-sm:flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/90 bg-gradient-to-r from-white/85 via-blue-50/60 to-indigo-50/55 px-3 py-2 shadow-[0_7px_18px_-16px_rgba(37,99,235,0.5),inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-md">
            <div>
              <span className="block text-base font-extrabold leading-tight tracking-tight text-slate-900">Grand Total</span>
              <span className="text-xs font-medium text-slate-500">
                {distinct_items || items.length} distinct item{(distinct_items || items.length) !== 1 ? 's' : ''} ({total_quantity || items.reduce((s, i) => s + Number(i.quantity || 0), 0)} units)
              </span>
            </div>
            <span className="whitespace-nowrap text-2xl font-extrabold tracking-tight text-primary-700 sm:text-3xl">{formatCurrency(total)}</span>
          </div>

          {/* Charge button */}
          <Button
            variant="primary"
            size="lg"
            data-testid="pos-charge-button"
            className="w-full border border-white/15 !bg-gradient-to-r !from-slate-950 !via-blue-950 !to-indigo-950 py-4 text-lg font-bold !text-white !shadow-[0_14px_30px_-12px_rgba(15,23,42,0.62),inset_0_1px_0_rgba(255,255,255,0.2)] !ring-1 !ring-white/15 backdrop-blur-xl transition hover:-translate-y-0.5 hover:!from-slate-900 hover:!via-blue-900 hover:!to-indigo-900 active:translate-y-0 focus:!ring-blue-300"
            disabled={items.length === 0}
            onClick={handleOpenPayment}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
            </svg>
            Charge {items.length > 0 && formatCurrency(total)} <span className="ml-1 text-xs opacity-80 font-normal">(F2)</span>
          </Button>
        </div>
      </div>

      {/* ── Modals ── */}
      {showPaymentModal && (
        <PaymentModal
          isOpen
          onClose={handleClosePayment}
          total={total}
          customer={customer}
          onConfirm={handlePaymentConfirm}
          paymentError={paymentError}
          onOpenQuickCustomer={openQuickCustomerModal}
          isLoading={isSubmitting}
        />
      )}

      {showQuickCustomerModal && (
        <QuickCustomerModal
          isOpen
          onClose={closeQuickCustomerModal}
          onCustomerCreated={(newCust) => {
            handleCustomerChange(newCust)
            setAllCustomers((prev) => [newCust, ...prev.filter((c) => c.id !== newCust.id)])
          }}
        />
      )}

      <Modal
        isOpen={showReceiptModal}
        onClose={closeReceipt}
        title="Sale Complete — Receipt"
        size="md"
      >
        <Receipt sale={completedSale} onClose={closeReceipt} />
      </Modal>

      {/* Clear cart confirmation */}
      <Modal
        isOpen={showClearConfirm}
        onClose={closeClearConfirm}
        title="Clear this bill?"
        size="sm"
      >
        <p className="text-sm text-slate-600 mb-4 font-medium">This removes every item from the current bill.</p>
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={closeClearConfirm}>Keep bill</Button>
          <Button
            variant="danger"
            className="flex-1"
            onClick={() => { invalidateBarcodeScans(); clearCart(); setPaymentError(''); closeClearConfirm(); toast.success('Cart cleared') }}
          >
            Clear bill
          </Button>
        </div>
      </Modal>

      {/* Glassmorphic Logout Confirmation Modal */}
      <LogoutModal
        isOpen={showLogoutModal}
        error={logoutError}
        onClose={() => setShowLogoutModal(false)}
        onConfirm={handleConfirmLogout}
        isLoading={isLoggingOut}
      />
    </div>
  )
}
