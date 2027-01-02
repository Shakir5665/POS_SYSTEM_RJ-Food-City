import { arrowStep, nextIndex } from '../utils/arrowNavigation'
import { SEARCH_DELAY_MS } from '../hooks/useSearchTerm'
import { useProductSearch } from '../hooks/useProductSearch'
import { PosCatalog } from '../utils/posCatalog'
import { compareProductMatches, scoreProductMatch } from '../utils/productSearch'
import { staffMessage } from '../utils/staffMessage'
import { useState, useEffect, useEffectEvent, useLayoutEffect, useImperativeHandle, useRef, useCallback, useMemo, memo } from 'react'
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
import { broadcastRealtimeEvent, subscribeRealtimeEvents } from '../utils/realtime'
import { useAuth } from '../hooks/useAuth'
import { useSettings } from '../hooks/useSettings'
import { useBarcodeScanner } from '../hooks/useBarcodeScanner'
import { useSuccessBell } from '../hooks/useSuccessBell'
import { usePOSKeyboard } from '../hooks/usePOSKeyboard'
import './POSHeader.css'
import './POSCustomerSelector.css'

function CostPrice({ value, className = 'text-slate-200' }) {
  if (value == null || value === '') return null

  return (
    <span className={`shrink-0 whitespace-nowrap text-[11px] font-bold leading-3.5 ${className}`}>
      Cost: {formatAmount(value)}
    </span>
  )
}

function createCheckoutIdempotencyKey() {
  const cryptoApi = window.crypto
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID()
  if (!cryptoApi?.getRandomValues) {
    const error = new Error('A secure checkout identifier could not be generated.')
    error.code = 'CHECKOUT_IDEMPOTENCY_PERSISTENCE_FAILED'
    throw error
  }
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function checkoutBasketSignature(payload) {
  const items = (payload?.items || []).map((item) => ({
    product_id: item.product_id,
    quantity: Number(item.quantity) || 0,
    unit: item.unit || '',
    predefined_discount_applied: item.predefined_discount_applied !== false,
    is_wholesale: Boolean(item.is_wholesale),
    wholesale_price: Number(item.wholesale_price) || 0,
    our_price: Number(item.our_price),
    discount: Number(item.discount) || 0,
  }))
  return JSON.stringify({
    items,
    customer_id: payload?.customer_id || null,
    additional_charge: Number(payload?.additional_charge) || 0,
  })
}

// ─── Payment Modal (Cash, Credit & Partial Payments) ──────────────────────────
const paymentAmountCard = 'rounded-2xl border border-white/90 bg-gradient-to-br from-white/90 via-primary-50/85 to-indigo-100/70 p-4 shadow-[0_14px_32px_-22px_rgba(37,99,235,0.5),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-primary-100/70 backdrop-blur-md'
const paymentAmountLabel = 'text-3xs font-bold uppercase tracking-[0.16em] text-primary-700'

function groupCashAmount(raw) {
  const [whole, fraction] = raw.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

function PaymentAmountField({ id, label, value, onChange, onEnter, placeholder, error, inputRef, autoFocus, compact = false }) {
  const localRef = useRef(null)
  const fieldRef = inputRef || localRef
  const caretRef = useRef(null)

  useLayoutEffect(() => {
    if (caretRef.current === null) return
    fieldRef.current?.setSelectionRange(caretRef.current, caretRef.current)
    caretRef.current = null
  })

  function editCashAmount(event) {
    const { value, selectionStart } = event.target
    const raw = value.replaceAll(',', '')
    if (!/^-?\d*(?:\.\d*)?$/.test(raw)) return
    const formatted = groupCashAmount(raw)
    let remaining = value.slice(0, selectionStart).replaceAll(',', '').length
    let caret = 0
    while (remaining && caret < formatted.length) {
      if (formatted[caret++] !== ',') remaining--
    }
    caretRef.current = caret
    onChange(raw)
  }

  return (
    <div className={`${paymentAmountCard} ${compact ? '!px-2.5 !py-1.5' : '!px-3 !py-2'}`}>
      <label htmlFor={id} className={`mb-1 block ${paymentAmountLabel}`}>
        {label}
      </label>
      <Input
        ref={fieldRef}
        id={id}
        data-testid={id}
        className={`!py-1 font-extrabold tracking-tight ${compact ? '!text-lg' : '!text-xl'} ${error ? '' : '!text-primary-950'}`}
        type="text"
        inputMode="decimal"
        autoFocus={autoFocus}
        value={groupCashAmount(value)}
        onChange={editCashAmount}
        onKeyDown={(e) => {
          const field = e.currentTarget
          const pos = field.selectionStart
          if (pos === field.selectionEnd && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (e.key === 'Delete' && field.value[pos] === ',') field.setSelectionRange(pos + 1, pos + 1)
            if (e.key === 'Backspace' && field.value[pos - 1] === ',') field.setSelectionRange(pos - 1, pos - 1)
          }
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault()
            e.stopPropagation()
            if (!e.repeat && !e.nativeEvent.isComposing) onEnter()
          }
        }}
        placeholder={placeholder}
        error={error}
      />
    </div>
  )
}

function PaymentModal({ isOpen, onClose, total, additionalCharge = 0, customer, customersList = [], onSelectCustomer, onConfirm, onOpenQuickCustomer, isLoading, paymentError, isRetrying }) {
  const { currency_symbol: currencySymbol = 'LKR', card_payment_fee_percent: cardPaymentFeePercent = 0 } = useSettings()
  const [paymentMethod, setPaymentMethod] = useState('CASH')
  const [cashDraft, setCashDraft] = useState('')
  const amountPaid = Number.isFinite(Number(cashDraft)) ? cashDraft : ''
  const [deposit, setDeposit] = useState('')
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
  const cardFee = fromPesewas(Math.round(toPesewas(total) * (Number(cardPaymentFeePercent) || 0) / 100))
  const cardTotal = fromPesewas(toPesewas(total) + toPesewas(cardFee))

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
    } else if (paymentMethod === 'CARD') {
      onConfirm({
        payment_method: 'CARD',
        amount_paid: cardTotal,
        additional_charge: fromPesewas(toPesewas(additionalCharge) + toPesewas(cardFee)),
      })
    }
  }, [paymentMethod, customer, amountPaid, paidEnough, total, cashVal, onConfirm, depositVal, isLoading, cardTotal, additionalCharge, cardFee])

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
        <div className={`relative flex max-sm:flex-wrap items-center justify-between gap-3 overflow-hidden ${paymentAmountCard}`}>
          <div>
            <p className={paymentAmountLabel}>Amount Due</p>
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
            Cash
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
            Credit
          </button>
          <button
            type="button"
            onClick={() => { setPaymentMethod('CARD'); setErrors({}) }}
            className={`flex-1 rounded-lg px-2 py-2.5 text-sm font-bold transition ${
              paymentMethod === 'CARD'
                ? 'bg-white text-primary-700 shadow-[0_4px_12px_-8px_rgba(30,64,175,0.5),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-primary-100/80'
                : 'text-slate-500 hover:bg-white/50 hover:text-slate-800'
            }`}
          >
            Card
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
            <PaymentAmountField
              id="amount-paid-input"
              inputRef={amountPaidInputRef}
              autoFocus
              label={`Cash Received (${currencySymbol})`}
              value={cashDraft}
              onChange={(raw) => { setCashDraft(raw); setErrors({}) }}
              onEnter={handleConfirm}
              placeholder={groupCashAmount(String(Number(total || 0)))}
              error={errors.amountPaid}
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setCashDraft(String(Number(total))); setErrors({}) }}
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
            <div className="space-y-1.5">
              <label className="text-3xs font-bold uppercase tracking-wider text-slate-500">Select customer account</label>
              <InlineCustomerSelector
                customer={customer}
                customersList={customersList}
                onSelect={onSelectCustomer}
                compact
              />
            </div>
            {!customer ? (
              <div className="bg-amber-50/80 border border-amber-200/80 rounded-2xl p-4 text-center space-y-2 shadow-2xs">
                <p className="text-sm font-bold text-amber-900">
                  Registered Customer Required
                </p>
                <p className="text-xs text-slate-600">
                  Credit sales require an existing registered customer. Search above and select their account to continue.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-3 shadow-2xs">
                  <p className="text-3xs uppercase tracking-wider font-bold text-slate-500">Customer Account</p>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">{customer.name}</p>
                  <p className="text-xs text-slate-500">{customer.phone || customer.email || 'No phone recorded'}</p>
                </div>

                <PaymentAmountField
                  id="credit-deposit-input"
                  autoFocus
                  onEnter={handleConfirm}
                  compact
                  label={`Amount paid today (${currencySymbol})`}
                  value={deposit}
                  onChange={(raw) => { setDeposit(raw); setErrors({}) }}
                  error={errors.deposit}
                />

                <div className="bg-danger-50/80 border border-danger-200/80 rounded-xl p-3 shadow-2xs">
                  <div className="flex justify-between text-sm font-bold text-danger-800">
                    <span>Customer still owes:</span>
                    <span>{formatCurrency(creditBalanceDue)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {paymentMethod === 'CARD' && (
          <div className="space-y-3 rounded-xl border border-blue-100 bg-blue-50/60 p-4">
            <div className="flex justify-between text-sm text-slate-600">
              <span>Bill amount</span><span>{formatCurrency(total)}</span>
            </div>
            <div className="flex justify-between text-sm text-slate-600">
              <span>Card fee ({Number(cardPaymentFeePercent) || 0}%)</span><span>{formatCurrency(cardFee)}</span>
            </div>
            <div className="flex justify-between border-t border-blue-100 pt-2 font-bold text-slate-900">
              <span>Card amount due</span><span>{formatCurrency(cardTotal)}</span>
            </div>
          </div>
        )}

        {paymentError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{paymentError}</p>}
        {isRetrying && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Retry sends the saved basket and original payment details. Changes to this form will not change that checkout.</p>}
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
            {isRetrying ? 'Retry Same Checkout' : paymentMethod === 'CREDIT' ? 'Confirm Credit Sale' : 'Confirm Payment'}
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
export const InlineCustomerSelector = memo(function InlineCustomerSelector({ customer, customersList = [], onSelect, onOpenQuickCustomer, toggleRef, searchRef, compact = false }) {
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [extraCustomers, setExtraCustomers] = useState([])
  const [resolvedCustomerQuery, setResolvedCustomerQuery] = useState(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const containerRef = useRef(null)
  const inputRef = useRef(null)

  function openSelector() {
    if (!isOpen) setResolvedCustomerQuery(null)
    setIsOpen(true)
  }

  useImperativeHandle(toggleRef, () => () => {
    if (isOpen) {
      setIsOpen(false)
      searchRef.current?.focus()
      searchRef.current?.select()
    } else {
      openSelector()
    }
  })

  useLayoutEffect(() => {
    if (isOpen) inputRef.current?.focus()
  }, [isOpen])

  const localCustomers = useMemo(() => {
    if (isOpen && resolvedCustomerQuery === query.trim()) return extraCustomers
    const map = new Map()
    for (const c of customersList || []) {
      if (c && c.id) map.set(c.id, c)
    }
    for (const c of extraCustomers) {
      if (c && c.id) map.set(c.id, c)
    }
    return Array.from(map.values())
  }, [customersList, extraCustomers, isOpen, resolvedCustomerQuery, query])

  // Background search to discover uncached customers in database without blocking UI
  useEffect(() => {
    if (!isOpen) return
    const controller = new AbortController()
    const timeout = setTimeout(async () => {
      try {
        const res = await customersService.posSearch(query.trim(), controller.signal)
        const serverResults = res.data?.data || []
        if (!controller.signal.aborted) {
          setExtraCustomers(serverResults)
          setResolvedCustomerQuery(query.trim())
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
    <div ref={containerRef} className={`pos-customer relative min-w-0 flex-1${compact ? ' pos-customer--compact' : ''}`}>
      {customer && !isOpen ? (
        <div className="pos-customer__field">
          <div
            onClick={openSelector}
            className="pos-customer__selected"
          >
            <svg aria-hidden="true" className="pos-customer__icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            </svg>
            <div className="min-w-0 flex-1">
              <p className="pos-customer__name" title={customer.name}>{customer.name}</p>
              {(customer.phone || customer.email) && (
                <p className="pos-customer__contact truncate">{customer.phone || customer.email}</p>
              )}
            </div>
            <span className="pos-customer__chevron" aria-hidden="true" />
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onSelect(null)
            }}
            className="pos-customer__clear"
            title="Remove customer (Walk-in)"
            aria-label="Remove customer"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      ) : (
        <div className="pos-customer__field" data-open={isOpen}>
          <svg aria-hidden="true" className="pos-customer__icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            {isOpen ? (
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            )}
          </svg>
          <input
            ref={inputRef}
            type="text"
            data-testid="customer-search-inline-input"
            value={query}
            onFocus={openSelector}
            onChange={(e) => {
              const val = e.target.value
              setQuery(val)
              openSelector()
              setSelectedIndex(val.trim() ? 1 : 0)
            }}
            onKeyDown={(e) => {
              if (!isOpen) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  openSelector()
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
            aria-label="Search customer by name or phone (F5)"
            title="Search customer by name or phone (F5)"
            placeholder={isOpen ? 'Name or phone (F5)' : 'Walk-in Customer'}
            className="pos-customer__input"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setSelectedIndex(0)
              }}
              className="pos-customer__clear"
              aria-label="Clear customer search"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          ) : (
            <span className="pos-customer__chevron" aria-hidden="true" />
          )}
        </div>
      )}

      {isOpen && (
        <div
          data-testid="customer-search-dropdown"
          className="pos-customer__panel"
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
            className="pos-customer__row pos-customer__walk-in"
            data-highlighted={safeSelectedIndex === 0}
          >
            <span className="pos-customer__avatar" aria-hidden="true">
              <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <p className="pos-customer__name">Walk-in Customer (None)</p>
              <p className="pos-customer__contact">Cash / Immediate payment only</p>
            </div>
            <span className="pos-customer__default">Default</span>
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
                  className="pos-customer__row"
                  data-highlighted={isSelected}
                  data-current={isCurrentCustomer}
                >
                  <span className="pos-customer__avatar" aria-hidden="true">
                    {(c.name || 'C').charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="pos-customer__name" title={c.name}>{c.name}</p>
                    <p className="pos-customer__contact">
                      {c.phone && (
                        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                          <path d="M4 3h4l2 5-3 2a16 16 0 0 0 7 7l2-3 5 2v4a1 1 0 0 1-1 1A18 18 0 0 1 3 4a1 1 0 0 1 1-1Z" />
                        </svg>
                      )}
                      {c.phone || c.email || 'No contact info'}
                    </p>
                  </div>
                  {Number(c.outstanding_debt || 0) > 0 ? (
                    <span className="pos-customer__debt">Debt: {c.outstanding_debt}</span>
                  ) : (
                    <span className="text-[11px] font-semibold text-emerald-700">Clean balance</span>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
})

// ─── Cart Item Row ─────────────────────────────────────────────────────────────
function scrollCartItemToTop(input) {
  const container = document.querySelector('[data-cart-scroll-container]')
  const row = input?.closest('[data-cart-item]')
  if (!container || !row) return

  const rowTop = row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
  container.scrollTo({ top: Math.max(0, rowTop - 8), behavior: 'smooth' })
}

function predefinedDiscountPerUnit(item) {
  const usualPrice = Number(item.usual_price ?? item.price)
  const catalogOurPrice = Number(item.catalog_our_price ?? item.our_price ?? item.price)
  return Math.max(0, usualPrice - catalogOurPrice)
}

const countDraftPattern = /^\d*$/
const fractionalDraftPattern = /^\d*(?:\.\d{0,3})?$/
const priceDraftPattern = /^\d*(?:\.\d{0,2})?$/

function allowsCartInsertion(input, text, pattern) {
  const candidate = input.value.slice(0, input.selectionStart) + text + input.value.slice(input.selectionEnd)
  return pattern.test(candidate)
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
  onFocusItem,
  onExitCart,
  isHighlighted,
  focusSignal = 0,
}) {
  const qtyInputRef = useRef(null)
  const quantityCommitTimerRef = useRef(null)
  const pendingQuantityValueRef = useRef('')
  const [quantityDraft, setQuantityDraft] = useState(() => String(item.quantity ?? ''))
  const [previousQuantityProp, setPreviousQuantityProp] = useState(item.quantity)
  const ourPriceInputRef = useRef(null)
  const pendingDotCursorRef = useRef(false)
  const quantityPattern = item.unit_category === 'COUNT' ? countDraftPattern : fractionalDraftPattern
  const [stockError, setStockError] = useState('')
  const [isEditingOurPrice, setIsEditingOurPrice] = useState(false)
  const [ourPriceDraft, setOurPriceDraft] = useState(() =>
    String(item.our_price != null ? item.our_price : item.price ?? '')
  )
  const [prevPriceProp, setPrevPriceProp] = useState(
    item.our_price != null ? item.our_price : item.price
  )
  const currentPriceProp = item.our_price != null ? item.our_price : item.price

  // Scanner staging consumes native input before React. Guard insertions
  // without intercepting the printable keys used to recognize scanner frames.
  useLayoutEffect(() => {
    const qty = qtyInputRef.current
    const inputs = [qty, ourPriceInputRef.current]
    function guardInsertion(event) {
      const input = event.currentTarget
      const pattern = input === qty ? quantityPattern : priceDraftPattern
      if (event.type === 'drop') {
        // The browser determines the drop position. Also validate the result on change.
        if (!pattern.test(event.dataTransfer.getData('text/plain'))) event.preventDefault()
        return
      }
      const text = event.type === 'paste' ? event.clipboardData.getData('text/plain') : event.data
      if (text != null && !allowsCartInsertion(input, text, pattern)) event.preventDefault()
    }
    for (const input of inputs) {
      input.addEventListener('beforeinput', guardInsertion)
      input.addEventListener('paste', guardInsertion)
      input.addEventListener('drop', guardInsertion)
    }
    return () => {
      for (const input of inputs) {
        input.removeEventListener('beforeinput', guardInsertion)
        input.removeEventListener('paste', guardInsertion)
        input.removeEventListener('drop', guardInsertion)
      }
    }
  }, [quantityPattern])

  if (prevPriceProp !== currentPriceProp) {
    setPrevPriceProp(currentPriceProp)
    if (!isEditingOurPrice) {
      setOurPriceDraft(currentPriceProp == null ? '' : String(currentPriceProp))
    }
  }

  const current = item.quantity === '' ? 0 : parseFloat(item.quantity)
  const currentVal = isNaN(current) ? 0 : current
  const isAtStockLimit = maxStock <= 0 || currentVal >= maxStock

  if (previousQuantityProp !== item.quantity) {
    setPreviousQuantityProp(item.quantity)
    setQuantityDraft(String(item.quantity ?? ''))
  }

  useEffect(() => () => window.clearTimeout(quantityCommitTimerRef.current), [])

  const predefinedDiff = predefinedDiscountPerUnit(item)
  const hasPredefinedDiscount = predefinedDiff > 0
  const isPredefinedApplied = item.apply_predefined_discount !== false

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
    if (!quantityPattern.test(val)) return
    if (val === '') {
      setStockError('')
      onUpdate(item.product_id, '')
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
      setQuantityDraft(String(maxStock))
      onUpdate(item.product_id, String(maxStock))
      return
    }

    setStockError('')
    setQuantityDraft(val)
    onUpdate(item.product_id, val)
  }

  function handleQuantityInput(event) {
    const rawValue = event.target.value
    if (!quantityPattern.test(rawValue)) return
    const value = rawValue === '.' ? '0.' : rawValue
    if (rawValue === '.') pendingDotCursorRef.current = true
    setQuantityDraft(value)
    pendingQuantityValueRef.current = value
    window.clearTimeout(quantityCommitTimerRef.current)
    quantityCommitTimerRef.current = window.setTimeout(() => {
      quantityCommitTimerRef.current = null
      handleQuantityChange(value)
    }, 80)
  }

  function commitQuantityInput() {
    if (quantityCommitTimerRef.current !== null) {
      window.clearTimeout(quantityCommitTimerRef.current)
      quantityCommitTimerRef.current = null
      handleQuantityChange(pendingQuantityValueRef.current)
    }
  }

  const handleScannerFrame = useEffectEvent((event) => {
    if (event.type === 'pos:commit-quantity' || event.detail?.preserveDraft) {
      // The scanner held its own input. Finish any preceding cashier edit
      // before adding so its timer cannot overwrite the new quantity.
      commitQuantityInput()
      return
    }
    if (!event.detail?.accepted) return
    window.clearTimeout(quantityCommitTimerRef.current)
    quantityCommitTimerRef.current = null
    setQuantityDraft(String(item.quantity ?? ''))
  })

  useEffect(() => {
    const input = qtyInputRef.current
    if (!input) return undefined
    input.addEventListener('pos:scanner-frame', handleScannerFrame)
    input.addEventListener('pos:commit-quantity', handleScannerFrame)
    return () => {
      input.removeEventListener('pos:scanner-frame', handleScannerFrame)
      input.removeEventListener('pos:commit-quantity', handleScannerFrame)
    }
  }, [])

  function handleQuantityBlur() {
    if (quantityDraft === '' || isNaN(parseFloat(quantityDraft))) {
      window.clearTimeout(quantityCommitTimerRef.current)
      quantityCommitTimerRef.current = null
      setQuantityDraft('0')
      onUpdate(item.product_id, '0')
      return
    }
    commitQuantityInput()
  }

  function commitOurPrice(raw) {
    const val = String(raw ?? '')
    if (!priceDraftPattern.test(val)) return
    if (val === '' || val === '.') {
      const fallback = item.catalog_our_price != null ? item.catalog_our_price : (item.our_price != null ? item.our_price : item.price)
      setOurPriceDraft(String(fallback ?? ''))
      onOurPriceChange?.(item.product_id, fallback)
      return
    }
    const num = Number(val)
    if (!Number.isFinite(num)) return
    const normalized = Number(num.toFixed(2))
    setOurPriceDraft(String(normalized))
    onOurPriceChange?.(item.product_id, normalized)
  }

  function handleOurPriceChange(val) {
    if (!priceDraftPattern.test(val)) return
    setOurPriceDraft(val)
    if (val === '' || val === '.') return
    const num = parseFloat(val)
    if (Number.isFinite(num)) {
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
      commitQuantityInput()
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
      onExitCart?.()
      document.querySelector('[data-testid="pos-charge-button"]')?.focus()
      return
    }
  }

  return (
    <div
      id={`cart-item-${item.product_id}`}
      data-cart-item
      tabIndex={-1}
      onFocusCapture={() => onFocusItem?.(index)}
      className={`relative rounded-xl p-2 transition-colors ${
        isHighlighted
          ? 'border-2 border-[#5EEAD4] bg-gradient-to-br from-[#118f7a] via-[#106b5d] to-[#08554a] shadow-[0_0_12px_rgba(94,234,212,0.22)]'
          : 'border border-blue-600 bg-[#b2e0ff] hover:border-blue-400'
      }`}
    >
      <div className="relative z-10 flex items-start justify-between gap-1.5">
        <div className="flex-1 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <p className={`min-w-0 truncate text-[13px] leading-4 font-extrabold tracking-tight ${isHighlighted ? 'text-[#FFFFFF]' : 'text-[#0F172A]'}`}>{item.name}</p>
              <div className="flex flex-shrink-0 items-center gap-2">
                {isHighlighted && (
                  <span
                    className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#22c55e] text-white shadow-sm"
                    aria-hidden="true"
                  >
                    <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  </span>
                )}
                <button
                  onClick={() => onRemove(item.product_id)}
                  className={`flex-shrink-0 rounded-md border border-transparent p-0.5 transition ${
                    isHighlighted
                      ? 'text-[#5EEAD4] hover:border-rose-500/30 hover:bg-rose-500/15 hover:text-rose-300'
                      : 'text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600'
                  }`}
                  title="Remove item"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
            <div className="mt-0.5 flex min-w-0 items-baseline justify-between gap-2">
              <CostPrice value={item.cost_price} className={isHighlighted ? 'text-[#F1F5F9]' : 'text-[#0b203d]'} />
              <span className={`shrink-0 whitespace-nowrap text-[11px] font-bold leading-3.5 ${isHighlighted ? 'text-[#FDE047]' : 'text-[#020a0c]'}`}>
                <span className={isHighlighted ? 'text-[#FFFFFF]' : 'text-[#021b3e]'}>සා.මිල: </span>
                {formatAmount(item.usual_price != null ? item.usual_price : item.price)}
                {item.pricing_unit && item.pricing_unit !== 'pcs' ? ` / ${item.pricing_unit}` : ''}
              </span>
            </div>
          </div>

          <div
            className={`relative mt-1 flex max-sm:flex-wrap items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] leading-4 ${
              isHighlighted
                ? 'border-[#5EEAD4]/60 bg-[#042F2E]'
                : 'border-blue-200 bg-white/75'
            }`}
          >
            {/* Left: Discount Checkbox */}
            <div className="flex items-center gap-1.5 min-w-0">
              {hasPredefinedDiscount ? (
                <>
                  <label className={`flex items-center gap-1.5 select-none font-bold ${isHighlighted ? 'text-[#FFFFFF]' : 'text-[#0F172A]'} ${item.is_wholesale ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <span className="relative inline-flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center">
                      <input
                        type="checkbox"
                        data-testid={`predefined-discount-toggle-${item.product_id}`}
                        aria-keyshortcuts="F3"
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
                        className={
                          isHighlighted
                            ? 'peer h-3.5 w-3.5 appearance-none rounded-[4px] border border-[#5EEAD4] bg-[#042F2E] checked:border-[#5EEAD4] checked:bg-[#5EEAD4] focus:outline-none focus:ring-2 focus:ring-[#5EEAD4]/40'
                            : 'h-3.5 w-3.5 rounded accent-blue-600 text-blue-600 focus:ring-blue-500/40 border-blue-300 bg-white'
                        }
                      />
                      {isHighlighted && !item.is_wholesale && isPredefinedApplied && (
                        <svg className="pointer-events-none absolute h-2.5 w-2.5 text-[#042F2E]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                    <span>Discount (F3)</span>
                  </label>
                  {!item.is_wholesale && (
                    <span className={`font-extrabold ml-0.5 ${isHighlighted ? 'text-[11px] text-[#BBF7D0]' : 'text-[10px] text-[#15803D]'}`}>
                      {isPredefinedApplied ? `-${formatCurrency(predefinedDiscountAmount)}` : 'Off'}
                    </span>
                  )}
                </>
              ) : (
                <span className={`font-medium ${isHighlighted ? 'text-[#FFFFFF]' : 'text-[#475569]'}`}>Standard</span>
              )}
            </div>

            <span className={`hidden h-3.5 w-px flex-shrink-0 sm:block ${isHighlighted ? 'bg-[#5EEAD4]/45' : 'bg-blue-200'}`} />

            {/* Right: Wholesale Checkbox */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <label className={`flex items-center gap-1.5 cursor-pointer select-none font-bold ${isHighlighted ? 'text-[#FFFFFF]' : 'text-[#0F172A]'}`}>
                <span className="relative inline-flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center">
                  <input
                    type="checkbox"
                    data-testid={`wholesale-toggle-${item.product_id}`}
                    aria-keyshortcuts="F4"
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
                    className={
                      isHighlighted
                        ? 'peer h-3.5 w-3.5 appearance-none rounded-[4px] border border-[#5EEAD4] bg-[#042F2E] checked:border-[#5EEAD4] checked:bg-[#5EEAD4] focus:outline-none focus:ring-2 focus:ring-[#5EEAD4]/40'
                        : 'h-3.5 w-3.5 rounded accent-blue-600 text-blue-600 focus:ring-blue-500/40 border-blue-300 bg-white'
                    }
                  />
                  {isHighlighted && Boolean(item.is_wholesale) && (
                    <svg className="pointer-events-none absolute h-2.5 w-2.5 text-[#042F2E]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </span>
                <span>Wholesale (F4)</span>
              </label>
              {item.is_wholesale && (
                <span className={`font-bold text-[10px] border px-1.5 py-0 rounded-full ${
                  isHighlighted
                    ? 'text-blue-200 bg-blue-500/20 border-blue-400/30'
                    : 'text-blue-700 bg-blue-100 border-blue-300'
                }`}>
                  Active
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div
        className={`relative z-10 mt-1.5 flex items-center justify-between gap-1.5 border-t pt-1.5 ${
          isHighlighted ? 'border-[#5EEAD4]/45' : 'border-blue-200'
        }`}
      >
        {/* Quantity control with - / + buttons and Our Price editing box */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 flex-wrap">
          <div
            className={`flex items-center overflow-hidden rounded-lg border focus-within:ring-2 ${
              isHighlighted
                ? 'border-[#5EEAD4] bg-[#042F2E] focus-within:border-[#5EEAD4] focus-within:ring-[#5EEAD4]/30'
                : 'border-blue-300 bg-white focus-within:border-blue-500 focus-within:ring-blue-500/20'
            }`}
          >
            <button
              type="button"
              id={`cart-qty-dec-${index}`}
              data-testid={`qty-dec-${item.product_id}`}
              onClick={handleDecrement}
              className={`flex h-6 w-5 select-none items-center justify-center text-xs font-bold transition ${
                isHighlighted
                  ? 'text-[#5EEAD4] hover:bg-[#5EEAD4]/15 active:bg-[#5EEAD4]/25'
                  : 'border-r border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 active:bg-blue-200'
              }`}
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
              value={quantityDraft}
              onChange={handleQuantityInput}
              onKeyDown={handleQtyKeyDown}
              onBlur={handleQuantityBlur}
              placeholder="0"
              aria-label={`Quantity for ${item.name}`}
              className={`h-6 w-9 px-0.5 text-center text-[11px] font-bold focus:outline-none ${
                isHighlighted
                  ? 'bg-[#042F2E] text-[#FFFFFF] placeholder:text-[#CCFBF1]/60'
                  : 'border-x border-blue-200 bg-white text-[#0F172A] placeholder:text-slate-400'
              }`}
            />
            <button
              type="button"
              id={`cart-qty-inc-${index}`}
              data-testid={`cart-qty-inc-${item.product_id}`}
              onClick={handleIncrement}
              disabled={isAtStockLimit}
              className={`flex h-6 w-5 select-none items-center justify-center text-xs font-bold transition ${
                isAtStockLimit
                  ? isHighlighted
                    ? 'cursor-not-allowed bg-[#042F2E]/60 text-[#CCFBF1]/40'
                    : 'cursor-not-allowed border-l border-blue-200 bg-slate-100 text-slate-400'
                  : isHighlighted
                  ? 'text-[#5EEAD4] hover:bg-[#5EEAD4]/15 active:bg-[#5EEAD4]/25'
                  : 'border-l border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 active:bg-blue-200'
              }`}
              title={isAtStockLimit ? 'Stock limit reached' : 'Increase quantity (+)'}
              aria-label="Increase quantity"
            >
              +
            </button>
          </div>

          {/* Unit pill switchers for Weight / Volume */}
          {item.unit_category === 'WEIGHT' && (
            <div className={`flex overflow-hidden rounded-xl border text-xs ${isHighlighted ? 'border-[#5EEAD4]' : 'border-blue-300'}`}>
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'g')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'g' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : isHighlighted ? 'bg-[#042F2E] text-[#FFFFFF] hover:bg-[#5EEAD4]/20' : 'bg-white text-blue-700 hover:bg-blue-50'}`}
              >
                g
              </button>
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'kg')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'kg' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : isHighlighted ? 'bg-[#042F2E] text-[#FFFFFF] hover:bg-[#5EEAD4]/20' : 'bg-white text-blue-700 hover:bg-blue-50'}`}
              >
                kg
              </button>
            </div>
          )}

          {item.unit_category === 'VOLUME' && (
            <div className={`flex overflow-hidden rounded-xl border text-xs ${isHighlighted ? 'border-[#5EEAD4]' : 'border-blue-300'}`}>
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'ml')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'ml' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : isHighlighted ? 'bg-[#042F2E] text-[#FFFFFF] hover:bg-[#5EEAD4]/20' : 'bg-white text-blue-700 hover:bg-blue-50'}`}
              >
                ml
              </button>
              <button
                type="button"
                onClick={() => onUnitChange(item.product_id, 'L')}
                className={`px-1.5 py-1 font-bold transition ${item.unit === 'L' ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : isHighlighted ? 'bg-[#042F2E] text-[#FFFFFF] hover:bg-[#5EEAD4]/20' : 'bg-white text-blue-700 hover:bg-blue-50'}`}
              >
                L
              </button>
            </div>
          )}

          {item.unit_category === 'LENGTH' && (
            <div className={`flex overflow-hidden rounded-xl border text-xs ${isHighlighted ? 'border-[#5EEAD4]' : 'border-blue-300'}`}>
              {['m', 'cm', 'yd'].map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => onUnitChange(item.product_id, u)}
                  className={`px-1.5 py-1 font-bold transition ${item.unit === u ? 'bg-gradient-to-b from-sky-500 to-blue-600 text-white' : isHighlighted ? 'bg-[#042F2E] text-[#FFFFFF] hover:bg-[#5EEAD4]/20' : 'bg-white text-blue-700 hover:bg-blue-50'}`}
                >
                  {u}
                </button>
              ))}
            </div>
          )}

          {item.unit_category === 'COUNT' && (
            <span className={`px-1 text-[11px] font-bold ${isHighlighted ? 'text-[#FFFFFF]' : 'text-[#475569]'}`}>{item.unit || item.base_unit || 'pcs'}</span>
          )}
          {item.unit_category === 'COUNT' && (
            <span className={`h-5 w-px flex-shrink-0 ${isHighlighted ? 'bg-[#5EEAD4]/45' : 'bg-blue-200'}`} />
          )}

          {/* Our Price editing box directly next to the product count box */}
          <div
            className={`flex items-center gap-1 rounded-lg border px-1.5 py-0.5 focus-within:ring-2 ${
              isHighlighted
                ? 'border-[#5EEAD4] bg-[#042F2E] focus-within:border-[#5EEAD4] focus-within:ring-[#5EEAD4]/30'
                : 'border-blue-300 bg-white focus-within:border-blue-500 focus-within:ring-blue-500/20'
            }`}
          >
            <svg className={`h-3 w-3 flex-shrink-0 ${isHighlighted ? 'text-[#5EEAD4]' : 'text-blue-600'}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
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
              className={`w-11 bg-transparent text-right text-[11px] font-extrabold focus:outline-none ${isHighlighted ? 'text-[#FFFFFF]' : 'text-[#0F172A]'}`}
            />
            <span className={`text-[11px] font-semibold ${isHighlighted ? 'text-[#FFFFFF]' : 'text-[#475569]'}`}>/{item.pricing_unit || 'pcs'}</span>
          </div>

          {/* Red Out of stock indicator beside the + button when stock limit is reached */}
          {isAtStockLimit && (
            <span
              data-testid={`out-of-stock-badge-${item.product_id}`}
              className={`text-[10px] font-bold border px-1.5 py-0 rounded-full whitespace-nowrap ${
                isHighlighted
                  ? 'text-rose-200 bg-rose-500/20 border-rose-400/40'
                  : 'text-rose-700 bg-rose-100 border-rose-300'
              }`}
            >
              Out of stock
            </span>
          )}
        </div>

        {/* Line total */}
        <div className="flex flex-shrink-0 items-center gap-2">
          <p className={`min-w-[60px] whitespace-nowrap text-right font-extrabold tracking-tight ${isHighlighted ? 'text-[15px] text-[#FEF08A]' : 'text-sm text-[#0F172A]'}`}>
            {formatCurrency(fromPesewas(lineTotalPesewas(item)))}
          </p>
        </div>
      </div>

      {/* Red validation message for manual quantity entry exceeding stock */}
      {stockError && (
        <p
          data-testid={`stock-error-${item.product_id}`}
          className={`text-xs font-medium mt-1.5 ${isHighlighted ? 'text-rose-400' : 'text-rose-600'}`}
        >
          {stockError}
        </p>
      )}
    </div>
  )
})

const POS_PRODUCT_CARD_HEIGHT = 248
const POS_PRODUCT_ROW_GAP = 10
const POS_PRODUCT_ROW_STRIDE = POS_PRODUCT_CARD_HEIGHT + POS_PRODUCT_ROW_GAP
const POS_PRODUCT_OVERSCAN_ROWS = 2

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
      className={`pos-product-card group relative h-[248px] rounded-xl bg-white p-2.5 text-left border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50 disabled:cursor-not-allowed ${
        isSelected
          ? 'border-primary-600 bg-blue-50 ring-1 ring-primary-500/25'
          : isOut
          ? 'border-slate-200'
          : 'border-slate-200 hover:border-primary-300 hover:bg-blue-50/40'
      }`}
    >
      <div className="pos-product-image relative w-full h-16 sm:h-[72px] overflow-hidden rounded-lg mb-1.5 border border-slate-100">
        {unifiedProductImageUrl || product.thumbnail_url || product.image_url ? (
          <img
            src={unifiedProductImageUrl || product.thumbnail_url || product.image_url}
            alt={unifiedProductImageUrl ? '' : product.name}
            width="256"
            height="144"
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-blue-50 via-slate-50 to-indigo-100/80 flex items-center justify-center">
            <div className="w-9 h-9 rounded-xl border border-white/90 bg-white/70 flex items-center justify-center">
              <svg className="w-5 h-5 text-blue-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.25}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            </div>
          </div>
        )}
      </div>
      <div className="min-h-[32px]">
        <p className="text-[12px] leading-3.5 font-bold tracking-tight text-slate-900 line-clamp-2">{product.name}</p>
        <p className="mt-0.5 text-[9.5px] leading-3 font-mono font-medium tracking-wide text-slate-400 truncate">{product.sku}</p>
      </div>
      <p className="mt-1 min-h-[13px] text-[9.5px] leading-3 text-slate-500 font-medium truncate">
        cost price: {product.cost_price != null && product.cost_price !== '' ? formatCurrency(product.cost_price) : '—'}
      </p>
      <div className="mt-1.5 pt-1.5 border-t border-blue-100/70">
        <div className="flex min-h-[13px] items-center gap-1">
          {Number(product.usual_price) > Number(product.our_price || product.price) && (
            <span className="text-[9.5px] leading-3 text-slate-400 line-through font-medium">
              {formatCurrency(product.usual_price)}
            </span>
          )}
        </div>
        <span className="mt-0.5 text-[13px] leading-4 font-extrabold text-blue-700 block tracking-tight truncate">
            {formatCurrency(product.our_price || product.price)}
            {product.pricing_unit && product.pricing_unit !== 'pcs' ? ` / ${product.pricing_unit}` : ''}
        </span>

        {/* Existing Quantity below the price */}
        <div className="mt-1.5 flex items-center justify-between gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-1 text-[10.5px]">
          <div className="flex min-w-0 items-center gap-1 text-slate-500">
            <span className="shrink-0 font-normal text-slate-400 text-[9.5px]">Qty:</span>
            <span className={`truncate font-bold text-[10.5px] leading-none ${isOut ? 'text-danger-600' : Number(product.quantity) <= Number(product.low_stock_threshold) ? 'text-amber-600' : 'text-slate-800'}`}>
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
  productColumnCount,
  viewportRef,
}) {
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const columnCount = Math.max(1, productColumnCount || 2)
  const totalRows = Math.ceil(products.length / columnCount)

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return undefined

    let frameId = 0
    let sizeFrameId = 0
    const syncScroll = () => {
      if (frameId) return
      frameId = window.requestAnimationFrame(() => {
        frameId = 0
        setScrollTop(viewport.scrollTop)
      })
    }
    const syncSize = () => setViewportHeight(viewport.clientHeight)
    const scheduleSizeSync = () => {
      if (sizeFrameId) return
      sizeFrameId = window.requestAnimationFrame(() => {
        sizeFrameId = 0
        syncSize()
      })
    }
    syncScroll()
    scheduleSizeSync()
    viewport.addEventListener('scroll', syncScroll, { passive: true })

    let observer
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncSize)
      observer.observe(viewport)
    } else {
      window.addEventListener('resize', scheduleSizeSync)
    }

    return () => {
      viewport.removeEventListener('scroll', syncScroll)
      if (frameId) window.cancelAnimationFrame(frameId)
      if (sizeFrameId) window.cancelAnimationFrame(sizeFrameId)
      observer?.disconnect()
      window.removeEventListener('resize', scheduleSizeSync)
    }
  }, [viewportRef])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || products.length === 0) return
    const height = viewport.clientHeight || viewportHeight
    if (!height) return

    const safeIndex = Math.min(Math.max(selectedProductIndex, 0), products.length - 1)
    const rowTop = Math.floor(safeIndex / columnCount) * POS_PRODUCT_ROW_STRIDE
    const rowBottom = rowTop + POS_PRODUCT_CARD_HEIGHT
    let nextScrollTop = viewport.scrollTop
    if (rowTop < nextScrollTop) nextScrollTop = rowTop
    else if (rowBottom > nextScrollTop + height) nextScrollTop = rowBottom - height
    if (nextScrollTop !== viewport.scrollTop) {
      viewport.scrollTop = nextScrollTop
    }
  }, [products, selectedProductIndex, columnCount, viewportHeight, viewportRef])

  const estimatedHeight = viewportHeight || POS_PRODUCT_ROW_STRIDE * 4
  const firstVisibleRow = Math.floor(scrollTop / POS_PRODUCT_ROW_STRIDE)
  const startRow = Math.max(0, firstVisibleRow - POS_PRODUCT_OVERSCAN_ROWS)
  const endRow = Math.min(
    totalRows,
    Math.ceil((scrollTop + estimatedHeight) / POS_PRODUCT_ROW_STRIDE) + POS_PRODUCT_OVERSCAN_ROWS
  )
  const startIndex = startRow * columnCount
  const endIndex = Math.min(products.length, endRow * columnCount)

  return (
    <div
      className="pos-product-grid-virtual relative w-full"
      style={{ height: Math.max(0, totalRows * POS_PRODUCT_ROW_STRIDE - POS_PRODUCT_ROW_GAP) }}
    >
      <div
        className="pos-product-grid absolute left-0 right-0 top-0 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5"
        style={{
          top: startRow * POS_PRODUCT_ROW_STRIDE,
          gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
          gridAutoRows: `${POS_PRODUCT_CARD_HEIGHT}px`,
        }}
      >
        {products.slice(startIndex, endIndex).map((product, offset) => {
          const idx = startIndex + offset
          return (
            <ProductCard
              key={product.id}
              product={product}
              isSelected={selectedProductIndex === idx}
              unifiedProductImageUrl={unifiedProductImageUrl}
              onAddProduct={onAddProduct}
            />
          )
        })}
      </div>
    </div>
  )
})

// ─── Main POSPage ──────────────────────────────────────────────────────────────
export default function POSPage() {
  const { user, logout } = useAuth()
  const pendingCheckoutStorageKey = user?.id ? `nextill:pending-checkout:${user.id}` : null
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
    reconcileProducts,
    setCustomer,
    clearCart,
    getCartSnapshot,
  } = useCart()
  const cartStockIndex = useMemo(() => getCartStockIndex(items), [items])
  const { play: playSuccessBell, prime: primeSuccessBell } = useSuccessBell()

  const [searchQuery, setSearchQuery] = useState('')
  const localSearchCandidatesRef = useRef(null)
  const [showProductDropdown, setShowProductDropdown] = useState(false)
  const [dropdownSelectedIndex, setDropdownSelectedIndex] = useState(0)
  const searchDropdownContainerRef = useRef(null)
  const [allProducts, setProductSnapshot] = useState([])
  const catalogRef = useRef(null)
  if (!catalogRef.current) catalogRef.current = new PosCatalog(setProductSnapshot)
  const catalog = catalogRef.current
  catalog.pinned = useMemo(() => new Set(items.map(item => item.product_id)), [items])
  const [allCustomers, setAllCustomers] = useState([])
  const [categories, setCategories] = useState([])
  const [selectedCategory, setSelectedCategory] = useState('ALL')
  const [browseProductIds, setBrowseProductIds] = useState([])
  const [browsePage, setBrowsePage] = useState(0)
  const [browseHasMore, setBrowseHasMore] = useState(false)
  const [browseLoading, setBrowseLoading] = useState(false)
  const browseRequestSequenceRef = useRef(0)
  const [isLoadingProducts, setIsLoadingProducts] = useState(true)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [showReceiptModal, setShowReceiptModal] = useState(false)
  const [showQuickCustomerModal, setShowQuickCustomerModal] = useState(false)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [completedSale, setCompletedSale] = useState(null)
  const paymentPending = useRef(false)
  const [paymentError, setPaymentError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const pendingCheckoutRef = useRef(null)
  const [pendingCheckout, setPendingCheckout] = useState(null)
  const isAnyModalOpen = showPaymentModal || showReceiptModal || showClearConfirm || showQuickCustomerModal
  const scannerModalRef = useRef(false)
  scannerModalRef.current = isAnyModalOpen || isSubmitting

  const searchRef = useRef(null)
  const toggleCustomerSearchRef = useRef(null)
  const productGridViewportRef = useRef(null)
  const cartContainerRef = useRef(null)
  const cartEndRef = useRef(null)
  const additionOrderRef = useRef(null)
  if (additionOrderRef.current === null) {
    additionOrderRef.current = new Set(items.map((item) => item.product_id))
  }
  const [lastAddedId, setLastAddedId] = useState(items.at(-1)?.product_id ?? null)
  useLayoutEffect(() => {
    if (items.length === 0) additionOrderRef.current.clear()
  }, [items.length])
  const pendingCartScrollRef = useRef(null)
  const [quantityFocusRequest, setQuantityFocusRequest] = useState({ productId: null, revision: 0 })
  const productIdIndexRef = useRef(catalog.byId)
  const scanLookupCountRef = useRef(0)
  const scanPrefetchRef = useRef(null)
  const scanQueueRef = useRef([])
  const scanFailureVersionRef = useRef(0)
  const scanSessionRef = useRef(0)
  const scanProcessingRef = useRef(false)
  const scanProcessingPromiseRef = useRef(null)
  const scanProcessorRef = useRef(null)
  const scannerPausedRef = useRef(false)
  const scannerFramePendingRef = useRef(false)
  const scannerFrameIdleResolverRef = useRef(null)
  const checkoutPreparingRef = useRef(false)
  const pendingProductAddsRef = useRef(new Set())
  const lastDeltaSyncAtRef = useRef(0)
  const deltaSyncPromiseRef = useRef(null)
  const searchBurstRef = useRef({ lastChangeAt: 0, isFastOrPasted: false })
  const setActiveZoneRef = useRef(null)
  const handleAddProductRef = useRef(null)
  const catalogMountActiveRef = useRef(false)
  const catalogDisposeTimerRef = useRef(null)
  const inFlightBrowseRef = useRef(null)

  const [catalogError, setCatalogError] = useState(false)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  // Products become usable independently of secondary picker data.
  useEffect(() => {
    let cancelled = false
    if (catalogDisposeTimerRef.current) {
      window.clearTimeout(catalogDisposeTimerRef.current)
      catalogDisposeTimerRef.current = null
    }
    catalogMountActiveRef.current = true
    catalog.disposed = false
    searchRef.current?.focus()
    setCatalogError(false)
    setIsLoadingProducts(true)
    setBrowseProductIds([])
    setBrowsePage(0)
    setBrowseHasMore(false)
    const categoryKey = selectedCategory === 'ALL' ? null : selectedCategory
    const existingBrowse = inFlightBrowseRef.current
    const requestSequence = ++browseRequestSequenceRef.current
    const browsePromise = (
      existingBrowse &&
      existingBrowse.categoryKey === categoryKey &&
      existingBrowse.attempt === catalogAttempt
    )
      ? existingBrowse.promise
      : (() => {
          const promise = catalog.browse(categoryKey, 0)
            .finally(() => {
              if (inFlightBrowseRef.current?.promise === promise) {
                inFlightBrowseRef.current = null
              }
            })
          inFlightBrowseRef.current = { categoryKey, attempt: catalogAttempt, promise }
          return promise
        })()
    browsePromise
      .then((rows) => {
        if (cancelled || requestSequence !== browseRequestSequenceRef.current) return
        setBrowseProductIds(rows.map((row) => row.id))
        setBrowseHasMore(rows.length === 100)
      })
      .catch(() => { if (!cancelled && requestSequence === browseRequestSequenceRef.current) setCatalogError(true) })
      .finally(() => {
        if (!cancelled && requestSequence === browseRequestSequenceRef.current) setIsLoadingProducts(false)
      })
    return () => { cancelled = true }
  }, [catalog, catalogAttempt, selectedCategory])

  useEffect(() => {
    pendingCheckoutRef.current = null
    setPendingCheckout(null)
    if (!pendingCheckoutStorageKey) return undefined
    try {
      const saved = window.localStorage.getItem(pendingCheckoutStorageKey)
      const parsed = saved ? JSON.parse(saved) : null
      if (parsed?.idempotency_key && parsed?.payload && parsed.user_id === user?.id) {
        pendingCheckoutRef.current = parsed
        setPendingCheckout(parsed)
      }
    } catch {
      try { window.localStorage.removeItem(pendingCheckoutStorageKey) } catch { /* Browser storage may be unavailable. */ }
    }
    return undefined
  }, [pendingCheckoutStorageKey, user?.id])

  useEffect(() => {
    if (!pendingCheckoutStorageKey) return undefined
    const handlePendingCheckoutStorage = (event) => {
      if (event.key !== pendingCheckoutStorageKey) return
      if (!event.newValue) {
        pendingCheckoutRef.current = null
        setPendingCheckout(null)
        return
      }
      try {
        const parsed = JSON.parse(event.newValue)
        if (parsed?.idempotency_key && parsed?.payload && parsed.user_id === user?.id) {
          pendingCheckoutRef.current = parsed
          setPendingCheckout(parsed)
        }
      } catch { /* Ignore invalid records written by another browser context. */ }
    }
    window.addEventListener('storage', handlePendingCheckoutStorage)
    return () => window.removeEventListener('storage', handlePendingCheckoutStorage)
  }, [pendingCheckoutStorageKey, user?.id])

  useEffect(() => {
    const controller = new AbortController()
    productsService.categories({}, controller.signal).then(res => setCategories(res.data?.data || [])).catch(() => {})

    // Defer initial customer directory preload briefly so first-page products load first on slow links.
    let idleId = null
    let timerId = null
    const loadCustomers = () => {
      customersService.posSearch('', controller.signal).then(res => setAllCustomers(res.data?.data || [])).catch(() => {})
    }
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(loadCustomers, { timeout: 1000 })
    } else if (typeof window !== 'undefined') {
      timerId = window.setTimeout(loadCustomers, 250)
    } else {
      loadCustomers()
    }

    return () => {
      if (idleId !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId)
      }
      if (timerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerId)
      }
      controller.abort()
    }
  }, [catalogAttempt])

  const triggerDeltaSync = useCallback((force = false) => {
    if (catalog.disposed || paymentPending.current) return Promise.resolve([])
    const now = Date.now()
    if (!force && now - lastDeltaSyncAtRef.current < 2500) {
      return deltaSyncPromiseRef.current || Promise.resolve([])
    }
    if (deltaSyncPromiseRef.current) return deltaSyncPromiseRef.current
    lastDeltaSyncAtRef.current = now
    const promise = catalog.syncDelta()
      .catch(() => [])
      .finally(() => {
        if (deltaSyncPromiseRef.current === promise) deltaSyncPromiseRef.current = null
      })
    deltaSyncPromiseRef.current = promise
    return promise
  }, [catalog])

  useEffect(() => {
    if (catalogDisposeTimerRef.current) {
      window.clearTimeout(catalogDisposeTimerRef.current)
      catalogDisposeTimerRef.current = null
    }
    catalogMountActiveRef.current = true
    catalog.disposed = false

    const handleCatalogEvent = (payload, eventType) => {
      if (eventType === 'sale:created') {
        catalog.recordSale((payload?.items || payload?.sale_items || []).map(item => item.product_id))
      }
      const stockChanges = payload?.stock_changes || payload?.stockChanges
      if (Array.isArray(stockChanges) && stockChanges.length) {
        catalog.applyStockChanges(stockChanges)
        return
      }
      const ids = new Set([
        ...(Array.isArray(payload?.product_ids) ? payload.product_ids : []),
        ...(payload?.product_id ? [payload.product_id] : []),
        ...(payload?.id && eventType === 'product:updated' ? [payload.id] : []),
        ...(Array.isArray(payload?.items) ? payload.items.map((item) => item.product_id).filter(Boolean) : []),
        ...(Array.isArray(payload?.sale_items) ? payload.sale_items.map((item) => item.product_id).filter(Boolean) : []),
      ])
      if (ids.size) {
        catalog.markStale(ids, { metadata: eventType === 'product:updated', stock: true })
      } else if (eventType === 'inventory:updated' || eventType === 'product:updated') {
        catalog.expireAll({ metadata: eventType === 'product:updated', stock: true })
      }
    }
    const unsubscribe = subscribeRealtimeEvents(
      ['sale:created', 'sale:updated', 'sale:cancelled', 'sale:refunded', 'inventory:updated', 'product:updated'],
      handleCatalogEvent
    )
    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        triggerDeltaSync(false)
      }
    }
    window.addEventListener('focus', handleVisibilityOrFocus)
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    const syncInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !paymentPending.current) {
        triggerDeltaSync(false)
      }
    }, 12000)

    return () => {
      unsubscribe()
      window.removeEventListener('focus', handleVisibilityOrFocus)
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
      window.clearInterval(syncInterval)
      catalogMountActiveRef.current = false
      catalogDisposeTimerRef.current = window.setTimeout(() => {
        catalogDisposeTimerRef.current = null
        if (!catalogMountActiveRef.current) {
          catalog.disposed = true
          catalog.invalidate()
          inFlightBrowseRef.current = null
        }
      }, 0)
    }
  }, [catalog, triggerDeltaSync])

  const hasUncachedCatalog = browsePage > 0 || browseHasMore || catalogError
  const searchPending = useProductSearch(
    searchQuery,
    catalog,
    selectedCategory === 'ALL' ? null : selectedCategory,
    { verifyExactCodeWithServer: hasUncachedCatalog && !searchBurstRef.current.isFastOrPasted }
  )
  const awaitingCatalog = searchPending

  const {
    rankedProductIds,
    exactCodeMatchId,
    exactSkuMatchId,
    exactBarcodeMatchId,
    hasCodePrefixCollision,
    hasAmbiguousNameMatch,
  } = useMemo(() => {
    const rawQuery = searchQuery.trim()
    const query = rawQuery.toLowerCase()
    if (!query) {
      localSearchCandidatesRef.current = null
      return {
        rankedProductIds: [],
        exactCodeMatchId: null,
        exactSkuMatchId: null,
        exactBarcodeMatchId: null,
        hasCodePrefixCollision: false,
        hasAmbiguousNameMatch: false,
      }
    }

    const categoryFilterId = selectedCategory === 'ALL' ? null : selectedCategory
    const candidateSku = catalog.sku.get(query) || null
    const candidateBarcode = catalog.normalizedBarcode.get(query) || null
    const matchedExactSku = candidateSku && (!categoryFilterId || candidateSku.category_id === categoryFilterId) ? candidateSku : null
    const matchedExactBarcode = candidateBarcode && (!categoryFilterId || candidateBarcode.category_id === categoryFilterId) ? candidateBarcode : null
    const prefixCollision = catalog.prefixes.has(query)
    const exactMatchId = (matchedExactSku || matchedExactBarcode)?.id
    let ambiguousNameMatch = false
    const matches = []

    const previousSearch = localSearchCandidatesRef.current
    const canNarrowPrevious = previousSearch &&
      previousSearch.categoryId === categoryFilterId &&
      previousSearch.searchRevision === catalog.searchRevision &&
      query.startsWith(previousSearch.query)
    const searchSourceIds = canNarrowPrevious ? previousSearch.productIds : allProducts.map(({ id }) => id)

    for (const productId of searchSourceIds) {
      const product = catalog.byId.get(productId)
      if (!product) continue
      if (product.is_active === false) continue
      if (categoryFilterId && product.category_id !== categoryFilterId) continue
      const fields = catalog.meta.get(product.id)
      if (!fields) continue
      const match = scoreProductMatch(product, fields, rawQuery, query)
      if (match) {
        matches.push(match)
        if (exactMatchId && product.id !== exactMatchId && fields.name.includes(query)) {
          ambiguousNameMatch = true
        }
      }
    }

    const best = []
    for (const match of matches) {
      let lo = 0, hi = best.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (compareProductMatches(match, best[mid]) < 0) hi = mid
        else lo = mid + 1
      }
      if (lo < 100) {
        best.splice(lo, 0, match)
        if (best.length > 100) best.pop()
      }
    }

    localSearchCandidatesRef.current = {
      query,
      categoryId: categoryFilterId,
      searchRevision: catalog.searchRevision,
      productIds: matches.map(({ product }) => product.id),
    }

    return {
      rankedProductIds: best.map(({ product }) => product.id),
      exactCodeMatchId: (matchedExactSku || matchedExactBarcode)?.id || null,
      exactSkuMatchId: matchedExactSku?.id || null,
      exactBarcodeMatchId: matchedExactBarcode?.id || null,
      hasCodePrefixCollision: prefixCollision,
      hasAmbiguousNameMatch: ambiguousNameMatch,
    }
  }, [searchQuery, selectedCategory, catalog.searchRevision])

  // Ranking depends only on searchable metadata; resolve current objects after
  // every catalog snapshot so stock, prices, and availability never go stale.
  const rankedProducts = useMemo(
    () => rankedProductIds.map((id) => catalog.byId.get(id)).filter(Boolean),
    [rankedProductIds, allProducts, catalog]
  )
  const exactCodeMatch = exactCodeMatchId ? catalog.byId.get(exactCodeMatchId) || null : null
  const exactSkuMatch = exactSkuMatchId ? catalog.byId.get(exactSkuMatchId) || null : null
  const exactBarcodeMatch = exactBarcodeMatchId ? catalog.byId.get(exactBarcodeMatchId) || null : null

  const products = useMemo(() => {
    if (searchQuery.trim()) return rankedProducts
    return allProducts.length >= 0
      ? browseProductIds.map((id) => catalog.byId.get(id)).filter(Boolean)
      : []
  }, [searchQuery, rankedProducts, browseProductIds, allProducts, catalog])
  const searchDropdownResults = useMemo(() => (searchQuery.trim() ? rankedProducts.slice(0, 8) : []), [searchQuery, rankedProducts])

  function prefetchBarcodeScans() {
    for (const scan of scanQueueRef.current) {
      if (scan.started || scan.session !== scanSessionRef.current) continue
      const local = scan.productId ? catalog.byId.get(scan.productId) : catalog.barcode.get(scan.code)
      const localReady = Boolean(local && catalog.canAddFromCache(local.id))
      // Keep enough independent remote lookups in flight that one slow response
      // does not leave later scans waiting for a lookup slot. Cart mutations
      // still drain from the head of the queue, preserving scan order.
      if (scanLookupCountRef.current >= 8 && !localReady) continue
      scan.started = true
      if (localReady) {
        if (!catalog.isStockFresh(local.id)) catalog.revalidateInBackground(local.id)
        scan.resolve({ product: local })
        continue
      }
      scanLookupCountRef.current++
      const lookup = scan.productId
        ? catalog.refreshProduct(scan.productId)
        : catalog.resolveBarcode(scan.code)
      lookup.then(product => scan.resolve({ product }), error => scan.resolve({ error }))
        .finally(() => { scanLookupCountRef.current--; scanPrefetchRef.current?.() })
    }
  }
  scanPrefetchRef.current = prefetchBarcodeScans

  function processBarcodeQueue() {
    if (scanProcessingRef.current) return scanProcessingPromiseRef.current
    scanProcessingRef.current = true
    const processing = (async () => {
      while (scanQueueRef.current.length > 0) {
        const scan = scanQueueRef.current[0]
        if (scan.session !== scanSessionRef.current) { scanQueueRef.current.shift(); continue }
        try {
          const outcome = await scan.result
          if (scanQueueRef.current[0] === scan) scanQueueRef.current.shift()
          if (outcome.cancelled || scan.session !== scanSessionRef.current) continue
          if (outcome.error && !catalog.isLookupInvalidated(outcome.error)) throw outcome.error
          // The catalog can change while an earlier queue entry is resolving.
          // Recheck the scanned code itself before committing in queue order.
          let product = scan.productId ? catalog.byId.get(scan.productId) : catalog.barcode.get(scan.code)
          if ((outcome.product || outcome.error) && (!product || !catalog.canAddFromCache(product.id))) {
            product = scan.productId
              ? await catalog.refreshProduct(scan.productId)
              : await catalog.resolveBarcode(scan.code)
          } else if (!outcome.product && product && !catalog.canAddFromCache(product.id)) {
            product = null
          }
          if (scan.session !== scanSessionRef.current) continue
          if (!product) {
            scanFailureVersionRef.current++
            toast.error(scan.suffix === false
              ? 'Couldn’t confirm the full barcode. Scan again with Enter or Tab.'
              : 'No item uses this barcode. Search by item name.')
            continue
          }
          product = scan.productId ? catalog.byId.get(scan.productId) : catalog.barcode.get(scan.code)
          if (!product || !catalog.canAddFromCache(product.id)) {
            toast.error('Product changed during lookup. Scan again.')
            scanFailureVersionRef.current++
            continue
          }
          const added = handleAddProductRef.current?.(product, {
            focusQuantity: scan.focusQuantity,
            skipFreshCheck: true,
          })
          if (!added) scanFailureVersionRef.current++
          if (added && !scan.physical) {
            setSearchQuery('')
            setShowProductDropdown(false)
            setDropdownSelectedIndex(0)
            if (!scan.focusQuantity) {
              setActiveZoneRef.current?.('SEARCH')
              searchRef.current?.focus()
              searchRef.current?.select?.()
            }
          }
        } catch (error) {
          if (scan.session !== scanSessionRef.current) continue
          scanFailureVersionRef.current++
          if (catalog.isCancelledOrSupersededError(error) || catalog.isLookupInvalidated(error)) {
            toast.error('Product lookup was interrupted. Scan again.')
          } else if (error.timedOut || ['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)) {
            toast.error('Barcode lookup timed out. Scan again.')
          } else if (error.code === 'ERR_NETWORK') {
            toast.error('Couldn’t check this barcode. Check the connection and scan again.')
          } else {
            toast.error('Product lookup failed. Scan the item again.')
          }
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

  const enqueueBarcodeScan = useCallback((barcode, frameSession = scanSessionRef.current, lookup = null) => {
    const code = String(barcode || '').trim()
    if ((!code && !lookup?.productId) || frameSession !== scanSessionRef.current || scannerPausedRef.current || scannerModalRef.current) return

    // Synchronous fast-path when queue is idle and cached product is ready.
    if (scanQueueRef.current.length === 0 && !scanProcessingRef.current) {
      const local = lookup?.productId ? catalog.byId.get(lookup.productId) : catalog.barcode.get(code)
      if (local && catalog.canAddFromCache(local.id)) {
        if (!catalog.isStockFresh(local.id)) catalog.revalidateInBackground(local.id)
        const focusQuantity = lookup?.focusQuantity || false
        const added = handleAddProductRef.current?.(local, { focusQuantity, skipFreshCheck: true })
        if (!added) scanFailureVersionRef.current++
        if (added && !lookup?.physical) {
          setSearchQuery('')
          setShowProductDropdown(false)
          setDropdownSelectedIndex(0)
          if (!focusQuantity) {
            setActiveZoneRef.current?.('SEARCH')
            searchRef.current?.focus()
            searchRef.current?.select?.()
          }
        }
        return
      }
    }

    const scan = { code, focusQuantity: false, ...lookup, session: frameSession, started: false }
    scan.result = new Promise(resolve => { scan.resolve = resolve })
    scanQueueRef.current.push(scan)
    scanPrefetchRef.current?.()
    scanProcessorRef.current?.()
  }, [catalog])

  function invalidateBarcodeScans() {
    scanSessionRef.current += 1
    scanQueueRef.current.forEach(scan => scan.resolve({ cancelled: true }))
    scanQueueRef.current.length = 0
  }

  useEffect(() => {
    const sessionRef = scanSessionRef
    const queueRef = scanQueueRef
    return () => {
      sessionRef.current += 1
      queueRef.current.forEach(scan => scan.resolve({ cancelled: true }))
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
  const isKnownBarcode = useCallback((code) => catalog.barcode.has(code), [catalog])
  const isKnownBarcodePrefix = useCallback((code) => catalog.barcodePrefixes.has(code), [catalog])
  const isManualSearchCode = useCallback((code) => catalog.sku.has(code.toLowerCase()), [catalog])
  const handleIncompleteScan = useCallback(() => {
    if (scannerModalRef.current || scannerPausedRef.current) return
    scanFailureVersionRef.current++
    toast.error('Incomplete barcode. Scan the item again with Enter or Tab.')
  }, [])
  const handleAwaitingSuffix = useCallback((code) => {
    if (scannerModalRef.current || scannerPausedRef.current || checkoutPreparingRef.current || showLogoutModal) return
    const id = toast(`Check barcode ${code}. Press Enter to add it or Esc to cancel.`, {
      id: 'pos-confirm-barcode',
      duration: Infinity,
    })
    return () => toast.dismiss(id)
  }, [showLogoutModal])

  const itemsRef = useRef(items)
  itemsRef.current = items

  const handleAddProduct = useCallback((product, { focusQuantity = true, skipFreshCheck = false } = {}) => {
    if (!product) return false
    const productId = product.id || product.product_id
    product = catalog.byId.get(productId) || product
    if (!skipFreshCheck && !catalog.canAddFromCache(productId)) {
      // Include deferred clicks/Enter additions in the same queue that checkout drains.
      enqueueBarcodeScan('', scanSessionRef.current, { productId, focusQuantity })
      return false
    }
    if (!catalog.isStockFresh(productId)) {
      catalog.revalidateInBackground(productId)
    }
    const result = addItem(product, 1)
    if (!result.added) {
      if (result.reason === 'stock' && !skipFreshCheck && !catalog.isStockFresh(productId)) {
        enqueueBarcodeScan('', scanSessionRef.current, { productId, focusQuantity })
        return false
      }
      if (result.reason === 'stock' && result.available <= 0) {
        toast.error(`${product.name} is out of stock`)
      } else if (result.reason === 'stock') {
        const unitLabel = result.unit || product.pricing_unit || product.base_unit || 'units'
        toast.error(`Cannot add more. Only ${result.available} ${unitLabel} available in stock.`)
      }
      return false
    }
    catalog.pinned.add(productId)
    // Rescanning an existing row moves it to the end of the addition order.
    additionOrderRef.current.delete(productId)
    additionOrderRef.current.add(productId)
    setLastAddedId(productId)
    setActiveZoneRef.current?.('SEARCH')
    pendingCartScrollRef.current = productId
    setQuantityFocusRequest((current) => {
      if (!focusQuantity) return current.productId === null ? current : { ...current, productId: null }
      return { productId, revision: current.revision + 1 }
    })
    playSuccessBell()
    toast.success(`${product.name} added to cart`, { id: 'pos-cart-added', duration: 1500 })
    return true
  }, [addItem, playSuccessBell, catalog, enqueueBarcodeScan])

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
    additionOrderRef.current.delete(productId)
    setLastAddedId([...additionOrderRef.current].at(-1) ?? null)
    removeItem(productId)
  }, [removeItem])

  const openClearConfirm = useCallback(() => {
    scannerPausedRef.current = true
    scannerModalRef.current = true
    setShowClearConfirm(true)
  }, [])

  const closeClearConfirm = useCallback(() => {
    setShowClearConfirm(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }, [])

  const openQuickCustomerModal = useCallback(() => {
    invalidateBarcodeScans()
    scannerPausedRef.current = true
    scannerModalRef.current = true
    setShowQuickCustomerModal(true)
  }, [])

  const closeQuickCustomerModal = useCallback(() => {
    setShowQuickCustomerModal(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }, [])

  const handleClosePayment = useCallback(() => {
    setShowPaymentModal(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }, [])

  const closeReceipt = useCallback(() => {
    setShowReceiptModal(false)
    scannerPausedRef.current = false
    scannerModalRef.current = false
  }, [])

  const handleCustomerChange = useCallback((nextCustomer) => {
    invalidateBarcodeScans()
    setCustomer(nextCustomer)
  }, [setCustomer])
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
    activeCartItem,
    setSelectedCartIndex,
    activeZone,
    setActiveZone,
    productColumnCount,
  } = usePOSKeyboard({
    products,
    cartItems: items,
    lastAddedId,
    onAddProduct: handleAddProduct,
    onIncrementCartItem: handleCartIncrement,
    onUpdateCartQuantity: handleCartQuantityUpdate,
    onRemoveCartItem: handleCartRemove,
    onOpenClearConfirm: openClearConfirm,
    onSetCartWholesale: toggleWholesale,
    onToggleCartDiscount: (item) => {
      if (!item.is_wholesale && predefinedDiscountPerUnit(item) > 0) {
        togglePredefinedDiscount(item.product_id, item.apply_predefined_discount === false)
      }
    },
    onToggleCartUnit: (productId) => {
      const item = itemsRef.current.find((i) => i.product_id === productId)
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
    onToggleCustomerSearch: () => toggleCustomerSearchRef.current?.(),
    isModalOpen: isAnyModalOpen || showLogoutModal || isSubmitting,
    searchRef,
    productGridRef: productGridViewportRef,
  })

  // Keep keyboard-selected cart rows centered without scrolling on unrelated cart updates.
  useLayoutEffect(() => {
    if (activeZone !== 'CART' || !activeCartItem) return
    const container = cartContainerRef.current
    const row = document.getElementById(`cart-item-${activeCartItem.product_id}`)
    if (!container || !row) return

    const containerBounds = container.getBoundingClientRect()
    const rowBounds = row.getBoundingClientRect()
    const containerCenter = containerBounds.top + container.clientTop + container.clientHeight / 2
    const rowCenter = rowBounds.top + rowBounds.height / 2
    container.scrollTop += rowCenter - containerCenter
  }, [activeZone, activeCartItem?.product_id])

  useBarcodeScanner(enqueueBarcodeScan, {
    minLength: showPaymentModal ? 8 : 4,
    suffixFreeLength: Number(import.meta.env.VITE_POS_SUFFIX_FREE_BARCODE_LENGTH) || 0,
    cartShortcutsActive: activeZone === 'CART' && !isAnyModalOpen && !showLogoutModal && !isSubmitting,
    sessionKey: scanSessionRef.current,
    onInputStart: primeSuccessBell,
    onFramePending: handleScannerFramePending,
    onIncomplete: handleIncompleteScan,
    onAwaitingSuffix: handleAwaitingSuffix,
    isManualSearchCode,
    isKnownBarcode,
    isKnownBarcodePrefix,
  })

  useLayoutEffect(() => {
    setActiveZoneRef.current = setActiveZone
    handleAddProductRef.current = handleAddProduct
  }, [setActiveZone, handleAddProduct])

  useEffect(() => {
    if (!itemsRef.current.length) return
    reconcileProducts(catalog.byId, {
      isMetadataFresh: (id) => catalog.isMetadataFresh(id),
    })
  }, [allProducts, catalog, reconcileProducts])

  async function changeBrowsePage(nextPage) {
    if (searchQuery.trim() || browseLoading || nextPage < 0 || (nextPage > browsePage && !browseHasMore)) return
    const requestSequence = ++browseRequestSequenceRef.current
    setBrowseLoading(true)
    setCatalogError(false)
    try {
      const rows = await catalog.browse(selectedCategory === 'ALL' ? null : selectedCategory, nextPage)
      if (requestSequence !== browseRequestSequenceRef.current) return
      setBrowseProductIds(rows.map((row) => row.id))
      setBrowsePage(nextPage)
      setBrowseHasMore(rows.length === 100)
      setSelectedProductIndex(0)
      if (productGridViewportRef.current) productGridViewportRef.current.scrollTop = 0
    } catch {
      if (requestSequence === browseRequestSequenceRef.current) setCatalogError(true)
    } finally {
      if (requestSequence === browseRequestSequenceRef.current) setBrowseLoading(false)
    }
  }

  const lastAutoCodeQueryRef = useRef('')

  // Auto-add product directly when an exact product code (SKU or barcode) is typed in the search bar
  useEffect(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase()
    if (!normalizedQuery) {
      lastAutoCodeQueryRef.current = ''
      searchBurstRef.current.isFastOrPasted = false
      return
    }
    if (isAnyModalOpen || awaitingCatalog || !exactCodeMatch || !catalog.canAddFromCache(exactCodeMatch.id)) return
    if (lastAutoCodeQueryRef.current === normalizedQuery) return

    const categoryId = selectedCategory === 'ALL' ? null : selectedCategory
    const exactRawBarcode = String(exactBarcodeMatch?.barcode || '').trim()
    const barcodeOnlyPrefixCollision = Boolean(exactRawBarcode && catalog.barcodePrefixes.has(exactRawBarcode))
    const isReliableBurst = searchBurstRef.current.isFastOrPasted
    const serverPrefixVerified = !hasUncachedCatalog || isReliableBurst || catalog.hasFreshQuery(normalizedQuery, categoryId)
    if (!serverPrefixVerified && awaitingCatalog) return

    let delay
    if (hasCodePrefixCollision) {
      delay = (exactBarcodeMatch && !barcodeOnlyPrefixCollision && isReliableBurst) ? 0 : 300
    } else if (!serverPrefixVerified) {
      delay = 300
    } else if (
      exactBarcodeMatch ||
      isReliableBurst ||
      (exactSkuMatch && normalizedQuery.length >= 3 && !hasAmbiguousNameMatch)
    ) {
      delay = 0
    } else {
      delay = 120
    }

    const commitAutoAdd = () => {
      if (scannerModalRef.current || scannerPausedRef.current) return
      lastAutoCodeQueryRef.current = normalizedQuery
      searchBurstRef.current.isFastOrPasted = false
      const added = handleAddProductRef.current?.(exactCodeMatch, {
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
    }

    if (delay === 0) {
      const frame = setTimeout(commitAutoAdd, 0)
      return () => clearTimeout(frame)
    }

    const timer = setTimeout(commitAutoAdd, delay)
    return () => clearTimeout(timer)
  }, [
    searchQuery,
    selectedCategory,
    exactCodeMatch,
    exactSkuMatch,
    exactBarcodeMatch,
    hasCodePrefixCollision,
    hasAmbiguousNameMatch,
    hasUncachedCatalog,
    awaitingCatalog,
    isAnyModalOpen,
    catalog,
    setSelectedProductIndex,
    setActiveZone,
  ])

  // Reset selected product highlight when search query or filtered list changes
  useEffect(() => {
    if (typeof setSelectedProductIndex === 'function') {
      setSelectedProductIndex(0)
    }
  }, [searchQuery, setSelectedProductIndex])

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

    if (exactCodeMatch && catalog.canAddFromCache(exactCodeMatch.id)) {
      if (handleAddProduct(exactCodeMatch)) {
        setSearchQuery('')
        setSelectedProductIndex(0)
      }
      return
    }

    const target = products[0]
    if (target && catalog.canAddFromCache(target.id) && !searchPending) {
      if (handleAddProduct(target)) {
        setSearchQuery('')
        setSelectedProductIndex(0)
      }
      return
    }

    const categoryId = selectedCategory === 'ALL' ? null : selectedCategory
    const expectedKey = `search:${categoryId || 'all'}:${q.toLowerCase()}`
    const session = scanSessionRef.current
    const submitTask = (async () => {
      try {
        const found = await catalog.search(q, {
          category_id: categoryId,
          priority: 'manual',
        })
        if (
          scanSessionRef.current !== session ||
          (searchRef.current?.value.trim() || '') !== q ||
          catalog.latestManualSearchKey !== expectedKey ||
          scannerModalRef.current ||
          scannerPausedRef.current
        ) {
          return
        }
        if (found.length > 0) {
          if (handleAddProduct(found[0])) {
            setSearchQuery('')
            setSelectedProductIndex(0)
          }
          return
        }
        // Only fall back to global barcode lookup when search genuinely completed with 0 results.
        enqueueBarcodeScan(q, session)
      } catch (error) {
        if (
          catalog.isCancelledOrSupersededError(error) || scanSessionRef.current !== session ||
          (searchRef.current?.value.trim() || '') !== q ||
          catalog.latestManualSearchKey !== expectedKey ||
          scannerModalRef.current ||
          scannerPausedRef.current
        ) {
          return
        }
        // Non-cancellation error for still-active query: allow barcode endpoint fallback.
        enqueueBarcodeScan(q, session)
      }
    })()

    pendingProductAddsRef.current.add(submitTask)
    try {
      await submitTask
    } finally {
      pendingProductAddsRef.current.delete(submitTask)
    }
  }

  async function handleOpenPayment() {
    if (scannerPausedRef.current || checkoutPreparingRef.current || paymentPending.current) return
    if (pendingCheckoutRef.current) {
      toast.error('Resolve the pending checkout with “Retry Same Checkout” before starting another bill.')
      return
    }
    checkoutPreparingRef.current = true
    let paymentOpened = false
    const scanFailureVersion = scanFailureVersionRef.current
    try {
      // Drain active scanner frames, queued barcode/deferred additions, and pending search submits.
      while (true) {
        if (scannerFramePendingRef.current) {
          await new Promise((resolve) => { scannerFrameIdleResolverRef.current = resolve })
        }
        const pendingScans = scanProcessingPromiseRef.current
        if (pendingScans) await pendingScans
        if (pendingProductAddsRef.current.size > 0) {
          await Promise.allSettled(Array.from(pendingProductAddsRef.current))
        }
        if (
          !scannerFramePendingRef.current &&
          !scanProcessingRef.current &&
          scanQueueRef.current.length === 0 &&
          pendingProductAddsRef.current.size === 0
        ) {
          break
        }
      }

      if (scanFailureVersionRef.current !== scanFailureVersion) {
        toast.error('A product lookup failed. Check the cart and scan that item again before billing.')
        return
      }

      scannerPausedRef.current = true
      if (document.activeElement?.matches('input[data-field="qty"]')) {
        document.activeElement.dispatchEvent(new Event('pos:commit-quantity'))
      }
      const initialCart = getCartSnapshot()
      if (initialCart.items.length === 0) return

      // Validate stale stock or metadata for cart items in one bulk request before opening payment.
      const staleCartIds = [...new Set(
        initialCart.items
          .map((item) => item.product_id)
          .filter((id) => id && !catalog.fresh(id))
      )]
      let bulkValidated = false
      if (staleCartIds.length > 0 && (typeof productsService.posBulk === 'function' || typeof productsService.posGet === 'function')) {
        try {
          await catalog.refreshProductsBulk(staleCartIds)
          bulkValidated = true
        } catch {
          const blockedByMetadataOrInvalidation = staleCartIds.some((id) => {
            const meta = catalog.meta.get(id)
            return !catalog.isMetadataFresh(id) || Boolean(meta?.stockInvalidated)
          })
          if (blockedByMetadataOrInvalidation) {
            toast.error('Could not verify latest stock and prices for cart items. Check connection and try again.')
            return
          }
        }
      }

      const { priceChangedIds } = reconcileProducts(catalog.byId, {
        isMetadataFresh: (id) => catalog.isMetadataFresh(id),
      })

      const cart = getCartSnapshot()
      const cartItems = cart.items
      if (cartItems.length === 0) return

      if (bulkValidated) {
        const unavailableItem = cartItems.find((item) => {
          const product = catalog.byId.get(item.product_id)
          return !product || product.is_active === false
        })
        if (unavailableItem) {
          toast.error(`${unavailableItem.name} is inactive or no longer available. Remove it from the cart before billing.`)
          return
        }
      }

      if (priceChangedIds.length > 0) {
        toast('Updated cart prices from the latest store catalog. Review the total before confirming.')
      }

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

  async function persistPendingCheckout(record) {
    const saved = { ...record, user_id: user?.id }
    const alreadyPersisted = pendingCheckoutRef.current?.idempotency_key === saved.idempotency_key
    const persist = () => {
      if (!alreadyPersisted) {
        if (!pendingCheckoutStorageKey) {
          const error = new Error('A persistent checkout retry key is unavailable for this cashier.')
          error.code = 'CHECKOUT_IDEMPOTENCY_PERSISTENCE_FAILED'
          throw error
        }
        try {
          const existingRaw = window.localStorage.getItem(pendingCheckoutStorageKey)
          const existing = existingRaw ? JSON.parse(existingRaw) : null
          if (existing?.idempotency_key && existing.idempotency_key !== saved.idempotency_key) {
            const error = new Error('Another checkout for this cashier has an unresolved outcome.')
            error.code = 'CHECKOUT_IDEMPOTENCY_PENDING_EXISTS'
            throw error
          }
          window.localStorage.setItem(pendingCheckoutStorageKey, JSON.stringify(saved))
        } catch (error) {
          if (error.code) throw error
          const storageError = new Error('Browser storage could not save the checkout retry key.')
          storageError.code = 'CHECKOUT_IDEMPOTENCY_PERSISTENCE_FAILED'
          throw storageError
        }
      }
      pendingCheckoutRef.current = saved
      setPendingCheckout(saved)
      return saved
    }
    if (typeof navigator !== 'undefined' && navigator.locks?.request && pendingCheckoutStorageKey) {
      return navigator.locks.request(`nextill:checkout:${pendingCheckoutStorageKey}`, persist)
    }
    return persist()
  }

  function clearPendingCheckout() {
    pendingCheckoutRef.current = null
    setPendingCheckout(null)
    if (pendingCheckoutStorageKey) {
      try { window.localStorage.removeItem(pendingCheckoutStorageKey) }
      catch { /* The server has confirmed this checkout outcome. */ }
    }
  }

  async function handlePaymentConfirm({ amount_paid, payment_method = 'CASH', additional_charge: paymentAdditionalCharge }) {
    if (paymentPending.current) return
    paymentPending.current = true
    scannerPausedRef.current = true
    scannerModalRef.current = true
    setPaymentError('')
    setIsSubmitting(true)
    let checkoutCart = null
    try {
      checkoutCart = getCartSnapshot()
      const existingPendingCheckout = pendingCheckoutRef.current
      const payload = pendingCheckoutRef.current?.payload || {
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
        additional_charge: paymentAdditionalCharge ?? (Number(checkoutCart.additional_charge) || 0),
      }
      const pending = await persistPendingCheckout(pendingCheckoutRef.current || {
        idempotency_key: createCheckoutIdempotencyKey(),
        payload,
      })
      const res = await salesService.create({ ...pending.payload, idempotency_key: pending.idempotency_key })
      const sale = res.data?.data
      clearPendingCheckout()
      setCompletedSale(sale)
      setShowPaymentModal(false)
      setShowReceiptModal(true)
      invalidateBarcodeScans()
      if (!existingPendingCheckout || checkoutBasketSignature(pending.payload) === checkoutBasketSignature({
        items: checkoutCart.items.map((item) => ({
          product_id: item.product_id,
          quantity: parseFloat(item.quantity) || 0,
          unit: item.unit,
          predefined_discount_applied: item.apply_predefined_discount !== false,
          is_wholesale: Boolean(item.is_wholesale),
          wholesale_price: parseFloat(item.wholesale_price) || 0,
          our_price: parseFloat(item.our_price),
          discount: parseFloat(item.discount) || 0,
        })),
        customer_id: checkoutCart.customer?.id || null,
        additional_charge: Number(checkoutCart.additional_charge) || 0,
      })) clearCart()
      toast.success('Sale completed successfully!')
      broadcastRealtimeEvent('sale:created', sale)
    } catch (err) {
      const errorCode = err.response?.data?.error?.code
      const persistenceFailed = err.code === 'CHECKOUT_IDEMPOTENCY_PERSISTENCE_FAILED'
      const pendingExists = err.code === 'CHECKOUT_IDEMPOTENCY_PENDING_EXISTS'
      const safePersistenceError = persistenceFailed || pendingExists
      const ambiguous = !safePersistenceError && (!err.response || err.response.status >= 500 || err.response.status === 408 || err.code === 'ECONNABORTED')
      if (!ambiguous && !safePersistenceError && errorCode !== 'CHECKOUT_IDEMPOTENCY_CONFLICT') clearPendingCheckout()
      setPaymentError(pendingExists
        ? 'Another checkout for this cashier is unresolved. Retry that saved checkout before billing here.'
        : persistenceFailed
        ? 'This browser could not save the safe checkout retry key. Enable browser storage and try again.'
        : !err.response || err.response.status >= 500 || err.response.status === 408
        ? 'We couldn’t confirm whether this bill was saved. Ask a manager to check Sales before taking payment again.'
        : err.response.data?.error?.message || 'Check the items and payment amount before confirming.')
      if (ambiguous) catalog.markStale(checkoutCart.items.map((item) => item.product_id))
      else if (err.response?.status === 400 || err.response?.status === 409) {
        catalog.markStale(checkoutCart.items.map((item) => item.product_id))
        triggerDeltaSync(true)
      }
    } finally {
      paymentPending.current = false
      setIsSubmitting(false)
    }
  }

  function handleRetryPendingCheckout() {
    const pending = pendingCheckoutRef.current
    if (!pending) return
    return handlePaymentConfirm({
      amount_paid: pending.payload.amount_paid,
      payment_method: pending.payload.payment_method,
    })
  }

  return (
    <div className="pos-workspace flex h-screen bg-slate-100/60 overflow-hidden relative selection:bg-primary-500 selection:text-white">
      {/* Subtle ambient light gradient background */}
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(59,130,246,0.08),rgba(255,255,255,0))]" />

      {/* ── LEFT PANEL: Product Search ── */}
      <div className="pos-catalog flex flex-col flex-1 min-w-0 p-4 gap-3 relative z-10">
        <header className="pos-header">
          <svg className="pos-header__waves" viewBox="0 0 1440 80" preserveAspectRatio="none" aria-hidden="true">
            <path fill="#bfdbfe" opacity=".46" d="M0 68C204 113 336 12 535 44S783 92 957 38 1252 12 1440 55V80H0Z" />
            <path fill="#c4b5fd" opacity=".25" d="M252 80C403 76 541 24 711 46S935 98 1121 52 1320 18 1440 35V80Z" />
            <path fill="#fff" opacity=".58" d="M0 74C192 107 305 30 527 60S826 74 967 51 1230 98 1440 38V80H0Z" />
          </svg>
          <div className="pos-header__brand">
            <img
              src={logoUrl || '/logo.png'}
              alt="Store Logo"
              width="48"
              height="48"
              decoding="async"
            />
            <div>
              <h1 style={{ color: storeNameColor || '#dc2626' }} title={storeName || 'Store'}>
                {storeName || 'Store'}
              </h1>
              
            </div>
          </div>
          <div className="pos-header__actions">
            <RefreshPageButton size="sm" />
            {['ADMIN', 'MANAGER', 'SUPERADMIN'].includes(user?.role) && (
              <button
                onClick={() => navigate('/dashboard')}
                className="pos-header__dashboard"
              >
                <svg aria-hidden="true" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                </svg>
                <span>Dashboard</span>
              </button>
            )}

            <button
              onClick={() => { setLogoutError(''); setShowLogoutModal(true) }}
              title="Sign out of POS"
            >
              <svg aria-hidden="true" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              <span>Sign Out</span>
            </button>
            <span className="pos-header__role">
              <svg aria-hidden="true" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="9" cy="7" r="4" />
                <path d="M2 20v-1a6 6 0 0 1 6-6h2m7-3 5 2v3c0 3-2 5.5-5 7-3-1.5-5-4-5-7v-3z" />
              </svg>
              {user?.role === 'CASHIER' ? 'Cashier' : user?.role}
            </span>
          </div>
        </header>

        {pendingCheckout && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <div>
              <p className="font-bold">A checkout outcome is still pending.</p>
              <p className="text-xs">Retry the saved checkout to receive the original receipt or safely complete it.</p>
            </div>
            <button
              type="button"
              onClick={handleRetryPendingCheckout}
              disabled={isSubmitting}
              className="rounded-lg bg-amber-800 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              Retry Same Checkout
            </button>
          </div>
        )}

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
              setActiveZone('SEARCH')
              setSelectedCartIndex(-1)
              primeSuccessBell()
              if (searchQuery.trim().length > 0) {
                setShowProductDropdown(true)
              }
            }}
            onPaste={() => {
              searchBurstRef.current.lastChangeAt = performance.now()
              searchBurstRef.current.isFastOrPasted = true
            }}
            onChange={(e) => {
              const val = e.target.value
              const now = performance.now()
              const gap = searchBurstRef.current.lastChangeAt ? now - searchBurstRef.current.lastChangeAt : 999
              searchBurstRef.current.lastChangeAt = now
              if (val.trim().length >= 3 && gap <= 45) {
                searchBurstRef.current.isFastOrPasted = true
              } else if (!val.trim() || gap > 120) {
                searchBurstRef.current.isFastOrPasted = false
              }
              setSearchQuery(val)
              setShowProductDropdown(val.trim().length > 0)
              setDropdownSelectedIndex(0)
            }}
            onKeyDown={(e) => {
              const hasDropdown = showProductDropdown && searchDropdownResults.length > 0
              const cols = productColumnCount || 2

              const step = arrowStep(e)
              if (hasDropdown && step) {
                e.preventDefault()
                const index = nextIndex(dropdownSelectedIndex, step, searchDropdownResults.length)
                setDropdownSelectedIndex(index)
                const gridIndex = products.findIndex(p => p.id === searchDropdownResults[index].id)
                if (gridIndex >= 0) setSelectedProductIndex(gridIndex)
                return
              }

              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (products.length && !hasDropdown) {
                  if (e.key === 'ArrowDown') {
                    setActiveZone('PRODUCTS')
                    setSelectedProductIndex(i => Math.min(products.length - 1, i + cols))
                  } else {
                    setSelectedProductIndex(i => Math.max(0, i - cols))
                  }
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
                  let lastProductId = lastAddedId
                  let lastItemIndex = items.findIndex((item) => item.product_id === lastProductId)
                  if (lastItemIndex < 0 && items.length > 0) {
                    lastItemIndex = items.length - 1
                    lastProductId = items[lastItemIndex].product_id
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
                      {unifiedProductImageUrl || product.thumbnail_url || product.image_url ? (
                        <img
                          src={unifiedProductImageUrl || product.thumbnail_url || product.image_url}
                          alt=""
                          width="44"
                          height="44"
                          loading="lazy"
                          decoding="async"
                          className={`h-11 w-11 flex-shrink-0 rounded-xl border object-cover ${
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
              onClick={() => {
                setSelectedProductIndex(0)
                setSelectedCategory('ALL')
                if (productGridViewportRef.current) productGridViewportRef.current.scrollTop = 0
              }}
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
                onClick={() => {
                  setSelectedProductIndex(0)
                  setSelectedCategory(cat.id)
                  if (productGridViewportRef.current) productGridViewportRef.current.scrollTop = 0
                }}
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
        <div ref={productGridViewportRef} className="min-h-0 flex-1 overflow-y-auto">
          {isLoadingProducts && (
            <div className="pos-product-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="h-[248px] rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className="w-full h-16 sm:h-[72px] bg-slate-200 rounded-lg mb-2" />
                  <div className="h-3.5 bg-slate-200/80 rounded mb-1" />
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
              productColumnCount={productColumnCount}
              viewportRef={productGridViewportRef}
            />
          )}
          {!isLoadingProducts && !searchQuery.trim() && browseProductIds.length > 0 && (
            <div className="flex items-center justify-between gap-3 px-1 py-3">
              <button
                type="button"
                onClick={() => changeBrowsePage(browsePage - 1)}
                disabled={browsePage === 0 || browseLoading}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Previous products
              </button>
              <span className="text-xs font-semibold text-slate-500">
                {browseLoading ? 'Loading products…' : `Category page ${browsePage + 1}`}
              </span>
              <button
                type="button"
                onClick={() => changeBrowsePage(browsePage + 1)}
                disabled={!browseHasMore || browseLoading}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next products
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── RIGHT PANEL: Cart + Payment ── */}
      <div className="pos-cart relative z-20 flex w-[clamp(460px,32.4vw,622px)] flex-shrink-0 flex-col border-l border-slate-200 bg-white">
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
              title="Clear cart"
            >
              Clear
            </button>
          )}
        </div>

        {/* Inline customer selector with Quick Register button */}
        <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-2.5">
          <InlineCustomerSelector
            toggleRef={toggleCustomerSearchRef}
            searchRef={searchRef}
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
        <div
          ref={cartContainerRef}
          data-cart-scroll-container
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget) && activeZone === 'CART') {
              setActiveZone('SEARCH')
              setSelectedCartIndex(-1)
            }
          }}
          className="flex-1 space-y-1.5 overflow-y-auto bg-gradient-to-b from-slate-50/75 via-white/80 to-primary-50/25 px-3 py-2"
        >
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
            <div className="space-y-1.5">
              {items.map((item, idx) => (
                <CartItem
                  key={item.product_id}
                  item={item}
                  index={idx}
                  maxStock={getAvailableStockForItem(item, cartStockIndex, productIdIndexRef.current.get(item.product_id))}
                  isHighlighted={item === activeCartItem}
                  focusSignal={quantityFocusRequest.productId === item.product_id ? quantityFocusRequest.revision : 0}
                  onUpdate={handleCartQuantityUpdate}
                  onIncrement={handleCartIncrement}
                  onRemove={handleCartRemove}
                  onToggleDiscount={togglePredefinedDiscount}
                  onToggleWholesale={toggleWholesale}
                  onOurPriceChange={updateOurPrice}
                  onUnitChange={updateUnit}
                  onFocusItem={(cartIdx) => {
                    setActiveZone('CART')
                    setSelectedCartIndex(cartIdx)
                  }}
                  onExitCart={() => {
                    setActiveZone('SEARCH')
                    setSelectedCartIndex(-1)
                  }}
                />
              ))}
              <div ref={cartEndRef} />
            </div>
          )}
        </div>

        {/* Totals + actions */}
        <div className="space-y-3 border-t border-slate-200 bg-white px-5 py-3.5">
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

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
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
          <div className="flex max-sm:flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-gradient-to-r from-white via-blue-50/60 to-indigo-50/55 px-3 py-2">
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
            className="w-full border border-white/15 !bg-gradient-to-r !from-slate-950 !via-blue-950 !to-indigo-950 py-4 text-lg font-bold !text-white !shadow-md !ring-1 !ring-white/15 hover:!from-slate-900 hover:!via-blue-900 hover:!to-indigo-900 focus:!ring-blue-300"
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
          additionalCharge={Number(additional_charge) || 0}
          customer={customer}
          customersList={allCustomers}
          onSelectCustomer={handleCustomerChange}
          onConfirm={handlePaymentConfirm}
          paymentError={paymentError}
          isRetrying={Boolean(pendingCheckout)}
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
            setAllCustomers((prev) => [newCust, ...prev.filter((c) => c.id !== newCust.id)].slice(0, 100))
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
