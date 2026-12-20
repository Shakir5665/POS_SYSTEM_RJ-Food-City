import { useSearchTerm } from '../hooks/useSearchTerm'
import { useSearchRequest } from '../hooks/useSearchRequest'
import { staffMessage } from '../utils/staffMessage'
import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { DashboardLayout } from '../layouts/DashboardLayout'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Table } from '../components/Table'
import { Pagination } from '../components/Pagination'
import { Badge } from '../components/Badge'
import { Modal } from '../components/Modal'
import { PageHeader } from '../components/PageHeader'
import { MetricCard } from '../components/MetricCard'
import { GlassCard } from '../components/GlassCard'
import { inventoryService } from '../services/inventory'
import { productsService } from '../services/products'
import { stockAdjustmentService } from '../services/stockAdjustment'
import { formatCurrency } from '../utils/formatCurrency'
import { formatQuantityWithUnit, getUnitCategory } from '../utils/uom'
import { broadcastRealtimeEvent } from '../utils/realtime'

const TABS = [
  { key: 'all', label: 'All Products' },
  { key: 'low', label: 'Low Stock' },
  { key: 'out', label: 'Out of Stock' },
]

function StockStatusBadge({ quantity, threshold }) {
  const q = Number(quantity || 0)
  const t = Number(threshold || 0)
  if (q === 0) return <Badge variant="danger">Out of Stock</Badge>
  if (q <= t) return <Badge variant="warning">Low Stock</Badge>
  return <Badge variant="success">Active</Badge>
}

export default function InventoryPage() {
  // Top-level mode: 'balances' | 'adjustments'
  const [viewMode, setViewMode] = useState('balances')

  // Product balances state
  const [products, setProducts] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [meta, setMeta] = useState({ page: 1, total_pages: 1, total: 0 })
  const [searchParams, setSearchParams] = useSearchParams()
  const tabFromUrl = searchParams.get('tab')
  const productId = searchParams.get('productId')
  const [productError, setProductError] = useState('')
  const [page, setPage] = useState(1)
  const [activeTab, setActiveTab] = useState(
    tabFromUrl && ['all', 'low', 'out'].includes(tabFromUrl) ? tabFromUrl : 'all'
  )

  const [stats, setStats] = useState({ total: 0, low: 0, out: 0 })
  const [searchQuery, setSearchQuery] = useState('')
  const debouncedSearch = useSearchTerm(searchQuery)

  // Quick Adjust/Restock single-product modal state
  const [adjustTarget, setAdjustTarget] = useState(null)
  const [adjustForm, setAdjustForm] = useState({ type: 'RESTOCK', quantity: '', notes: '', unit: 'pcs' })
  const [adjustErrors, setAdjustErrors] = useState({})
  const [isAdjusting, setIsAdjusting] = useState(false)

  const [adjustments, setAdjustments] = useState([])
  const [loadingAdjustments, setLoadingAdjustments] = useState(false)
  const [adjMeta, setAdjMeta] = useState({ page: 1, total_pages: 1, total: 0 })
  const [adjPage, setAdjPage] = useState(1)
  const [adjSearchInput, setAdjSearch] = useState('')
  const adjSearch = useSearchTerm(adjSearchInput)
  const [adjLegacyFilter, setAdjLegacyFilter] = useState('all')
  const [adjStartDate, setAdjStartDate] = useState('')
  const [adjEndDate, setAdjEndDate] = useState('')

  // Adjustment Details Modal
  const [selectedAdjustment, setSelectedAdjustment] = useState(null)
  const [isDetailOpen, setIsDetailOpen] = useState(false)

  useEffect(() => {
    const t = searchParams.get('tab')
    const nextTab = ['all', 'low', 'out'].includes(t) ? t : 'all'
    if (nextTab !== activeTab) {
      setActiveTab(nextTab)
      setPage(1)
    }
  }, [searchParams, activeTab])

  // Fetch products
  const [productsError, setProductsError] = useState('')
  const startProductsRequest = useSearchRequest()
  const fetchProducts = useCallback(async () => {
    const signal = startProductsRequest()
    setProductsError('')
    setIsLoading(true)
    try {
      let res
      const cleanSearch = debouncedSearch.trim() || undefined
      const params = { page, per_page: 20, search: cleanSearch }

      if (activeTab === 'low') {
        res = await inventoryService.lowStock(params, signal)
        if (signal.aborted) return
        setProducts(res.data?.data || [])
        setMeta(res.data?.meta || { page: 1, total_pages: 1, total: 0 })
      } else if (activeTab === 'out') {
        res = await inventoryService.list({ ...params, status: 'out' }, signal)
        if (signal.aborted) return
        setProducts(res.data?.data || [])
        setMeta(res.data?.meta || { page: 1, total_pages: 1, total: 0 })
      } else {
        res = await inventoryService.list(params, signal)
        if (signal.aborted) return
        setProducts(res.data?.data || [])
        setMeta(res.data?.meta || { page: 1, total_pages: 1, total: 0 })
      }
    } catch {
      if (signal.aborted) return
      setProductsError('Couldn’t load inventory. Check the connection and try again.')
    } finally {
      if (!signal.aborted) setIsLoading(false)
    }
  }, [startProductsRequest, page, activeTab, debouncedSearch])

  useEffect(() => {
    fetchProducts()
  }, [fetchProducts])

  // Load stats (total, low, out)
  const fetchStats = useCallback(async () => {
    const [allRes, lowRes, outRes] = await Promise.allSettled([
      inventoryService.list({ per_page: 1 }),
      inventoryService.lowStock({ per_page: 1 }),
      inventoryService.list({ per_page: 1, status: 'out' }),
    ])
    const total = allRes.status === 'fulfilled' ? allRes.value?.data?.meta?.total ?? 0 : '—'
    const low = lowRes.status === 'fulfilled' ? lowRes.value?.data?.meta?.total ?? 0 : '—'
    const out = outRes.status === 'fulfilled' ? outRes.value?.data?.meta?.total ?? 0 : '—'
    setStats({ total, low, out })
  }, [])

  useEffect(() => {
    fetchStats()
  }, [fetchStats])

  // Fetch Adjustments History
  const [adjustmentError, setAdjustmentError] = useState('')
  const startAdjustmentsRequest = useSearchRequest()
  const fetchAdjustments = useCallback(async () => {
    const signal = startAdjustmentsRequest()
    setAdjustmentError('')
    setLoadingAdjustments(true)
    try {
      const params = {
        page: adjPage,
        per_page: 15,
      }
      if (adjSearch.trim()) params.search = adjSearch.trim()
      if (adjLegacyFilter === 'live') params.is_legacy_import = false
      if (adjLegacyFilter === 'legacy') params.is_legacy_import = true
      if (adjStartDate) params.start_date = adjStartDate
      if (adjEndDate) params.end_date = adjEndDate

      const res = await stockAdjustmentService.list(params, signal)
      if (signal.aborted) return
      setAdjustments(res.data?.data || [])
      setAdjMeta(res.data?.meta || { page: 1, total_pages: 1, total: 0 })
    } catch (err) {
      if (signal.aborted) return
      setAdjustmentError(staffMessage(err, 'Couldn’t load stock changes.'))
    } finally {
      if (!signal.aborted) setLoadingAdjustments(false)
    }
  }, [startAdjustmentsRequest, adjPage, adjSearch, adjLegacyFilter, adjStartDate, adjEndDate])

  useEffect(() => {
    if (viewMode === 'adjustments') {
      fetchAdjustments()
    }
  }, [viewMode, fetchAdjustments])

  const openAdjustModal = useCallback((product) => {
    setAdjustTarget(product)
    setAdjustForm({
      type: 'RESTOCK',
      quantity: '',
      unit: product.base_unit || 'pcs',
      notes: '',
    })
    setAdjustErrors({})
  }, [])

  useEffect(() => {
    if (!productId) return
    const controller = new AbortController()
    const { signal } = controller
    productsService.get(productId, signal).then(({ data }) => {
      if (signal.aborted) return
      const product = data?.data
      if (product?.id !== productId || product.is_active === false) {
        setProductError('This product is no longer available.')
        return
      }
      openAdjustModal(product)
    }).catch(error => {
      if (!signal.aborted) setProductError(staffMessage(error, 'Could not load this product. Please try again.'))
    })
    return () => {
      controller.abort()
      setAdjustTarget(null)
      setProductError('')
    }
  }, [productId, openAdjustModal])

  function closeAdjustModal() {
    setAdjustTarget(null)
    if (productId) {
      const next = new URLSearchParams(searchParams)
      next.delete('productId')
      setSearchParams(next, { replace: true })
    }
  }

  function validateAdjustForm() {
    const errs = {}
    const qty = parseFloat(adjustForm.quantity)
    if (adjustForm.quantity === '' || isNaN(qty)) {
      errs.quantity = 'Quantity is required'
    } else if (adjustForm.type === 'RESTOCK' && qty <= 0) {
      errs.quantity = 'Restock quantity must be positive'
    } else if (adjustForm.type === 'ADJUSTMENT' && qty === 0) {
      errs.quantity = 'Adjustment cannot be zero'
    } else if (getUnitCategory(adjustForm.unit) === 'COUNT' && !Number.isInteger(Number(adjustForm.quantity))) {
      errs.quantity = 'Count units must have integer quantities'
    }
    setAdjustErrors(errs)
    return Object.keys(errs).length === 0
  }

  async function handleAdjustSubmit() {
    if (!validateAdjustForm()) return
    setIsAdjusting(true)
    try {
      const qty = parseFloat(adjustForm.quantity)

      if (adjustForm.type === 'RESTOCK') {
        const res = await inventoryService.restock({
          product_id: adjustTarget.id,
          quantity: qty,
          unit: adjustForm.unit,
          notes: adjustForm.notes || undefined,
        })
        const updatedProduct = res?.data?.data?.product
        broadcastRealtimeEvent('inventory:updated', updatedProduct ? {
          product_id: adjustTarget.id,
          stock_changes: [{
            product_id: updatedProduct.id || adjustTarget.id,
            quantity: updatedProduct.quantity,
            updated_at: updatedProduct.updated_at,
          }],
        } : { product_id: adjustTarget.id })
        toast.success(`Restocked ${adjustTarget.name} by ${qty} ${adjustForm.unit}`)
      } else {
        const res = await inventoryService.adjust({
          product_id: adjustTarget.id,
          quantity_change: qty,
          unit: adjustForm.unit,
          notes: adjustForm.notes || undefined,
        })
        const updatedProduct = res?.data?.data?.product
        broadcastRealtimeEvent('inventory:updated', updatedProduct ? {
          product_id: adjustTarget.id,
          stock_changes: [{
            product_id: updatedProduct.id || adjustTarget.id,
            quantity: updatedProduct.quantity,
            updated_at: updatedProduct.updated_at,
          }],
        } : { product_id: adjustTarget.id })
        toast.success(`Stock adjusted for ${adjustTarget.name}`)
      }

      closeAdjustModal()
      fetchProducts()
      fetchStats()
    } catch (err) {
      const msg = staffMessage(err, 'Could not adjust stock')
      toast.error(msg)
    } finally {
      setIsAdjusting(false)
    }
  }

  const columns = [
    {
      key: 'name',
      label: 'Product',
      render: (val, row) => (
        <div>
          <p className="font-bold text-slate-900">{val}</p>
          <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
            <span className="font-mono">SKU: {row.sku || '—'}</span>
            {row.barcode && (
              <>
                <span>•</span>
                <span className="font-mono text-slate-500">Barcode: {row.barcode}</span>
              </>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Category',
      render: (val) => (val?.name ? <Badge variant="default">{val.name}</Badge> : <span className="text-slate-400">—</span>),
    },
    {
      key: 'quantity',
      label: 'Current Stock',
      render: (val, row) => (
        <span
          className={`text-base font-bold tracking-tight ${
            Number(val) === 0
              ? 'text-rose-600'
              : Number(val) <= Number(row.low_stock_threshold)
              ? 'text-amber-600'
              : 'text-slate-900'
          }`}
        >
          {formatQuantityWithUnit(val, row.base_unit)}
        </span>
      ),
    },
    {
      key: 'low_stock_threshold',
      label: 'Threshold',
      render: (val, row) => <span className="text-xs text-slate-500">{formatQuantityWithUnit(val, row.base_unit)}</span>,
    },
    {
      key: 'price',
      label: 'Unit Price',
      render: (val, row) =>
        `${formatCurrency(val)}${row.pricing_unit && row.pricing_unit !== 'pcs' ? ` / ${row.pricing_unit}` : ''}`,
    },
    {
      key: 'status',
      label: 'Status',
      render: (_, row) => <StockStatusBadge quantity={row.quantity} threshold={row.low_stock_threshold} />,
    },
    {
      key: 'id',
      label: 'Actions',
      render: (_, row) => (
        <Button size="sm" variant="secondary" onClick={(event) => { event.stopPropagation(); openAdjustModal(row) }}>
          Adjust Stock
        </Button>
      ),
    },
  ]

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Page Header & View Toggle */}
        <PageHeader
          title="Inventory Management"
          subtitle="Track inventory levels and record stock adjustments."
          actions={
            <div className="flex w-fit max-w-full overflow-x-auto gap-1.5 rounded-2xl border border-white/80 bg-white/70 p-1 shadow-glass-sm backdrop-blur-md">
              <button
                type="button"
                onClick={() => setViewMode('balances')}
                className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition-all duration-150 ${
                  viewMode === 'balances'
                    ? 'bg-gradient-to-r from-primary-600 to-indigo-600 text-white shadow-primary-glow font-bold'
                    : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
                }`}
              >
                Stock Balances
              </button>
              <button
                type="button"
                onClick={() => setViewMode('adjustments')}
                className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition-all duration-150 ${
                  viewMode === 'adjustments'
                    ? 'bg-gradient-to-r from-primary-600 to-indigo-600 text-white shadow-primary-glow font-bold'
                    : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
                }`}
              >
                Stock Adjustments
              </button>
            </div>
          }
        />

        {/* ======================================================== */}
        {/* MODE 1: STOCK BALANCES VIEW */}
        {/* ======================================================== */}
        {viewMode === 'balances' && (
          <div className="space-y-6">
            {/* Stat Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <MetricCard
                size="compact"
                title="Total Products"
                value={stats.total}
                subtitle="Catalog items tracked"
                color="blue"
                icon={<svg className="h-4 w-4 sm:h-4.5 sm:w-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M20 7.5v9a2 2 0 01-1 1.73l-6 3.46a2 2 0 01-2 0l-6-3.46A2 2 0 014 16.5v-9a2 2 0 011-1.73l6-3.46a2 2 0 012 0l6 3.46a2 2 0 011 1.73zM4.3 6.9L12 11.4l7.7-4.5M12 20.8v-9.4" /></svg>}
              />
              <MetricCard
                size="compact"
                title="Low Stock"
                value={stats.low}
                subtitle="Products at or below threshold"
                color="amber"
                icon={<svg className="h-4 w-4 sm:h-4.5 sm:w-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3m0 4h.01M10.3 3.9L1.8 18.6A1.6 1.6 0 003.2 21h17.6a1.6 1.6 0 001.4-2.4L13.7 3.9a1.9 1.9 0 00-3.4 0z" /></svg>}
              />
              <MetricCard
                size="compact"
                title="Out of Stock"
                value={stats.out}
                subtitle="Products with zero quantity"
                color="red"
                icon={<svg className="h-4 w-4 sm:h-4.5 sm:w-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3m0 4h.01M12 3a9 9 0 100 18 9 9 0 000-18z" /></svg>}
              />
            </div>

            {/* Controls: Tabs & Live Search */}
            <GlassCard className="p-4">
            <div className="flex flex-col items-stretch justify-between gap-3 lg:flex-row lg:items-center">
              <div className="flex w-fit max-w-full overflow-x-auto gap-1.5 rounded-2xl border border-white/80 bg-white/70 p-1 shadow-glass-sm backdrop-blur-md">
                {TABS.map((tab) => (
                  <button
                    key={tab.key}
                    onClick={() => {
                      setActiveTab(tab.key)
                      setPage(1)
                      setSearchParams((current) => {
                        const next = new URLSearchParams(current)
                        if (tab.key === 'all') next.delete('tab')
                        else next.set('tab', tab.key)
                        return next
                      })
                    }}
                    className={`rounded-xl px-3.5 py-2 text-sm font-semibold transition-all duration-150 ${
                      activeTab === tab.key
                        ? 'bg-gradient-to-r from-primary-600 to-indigo-600 text-white shadow-primary-glow font-bold'
                        : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                    {tab.key === 'low' && stats.low > 0 && (
                      <span className="ml-1.5 bg-amber-500 text-white text-[10px] rounded-full px-1.5 py-0.2">
                        {stats.low}
                      </span>
                    )}
                    {tab.key === 'out' && stats.out > 0 && (
                      <span className="ml-1.5 bg-rose-500 text-white text-[10px] rounded-full px-1.5 py-0.2">
                        {stats.out}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Search Bar */}
              <div className="relative w-full lg:w-80">
                <Input
                  type="search"
                  placeholder="Search by SKU, name, or barcode..."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setPage(1) }}
                  className="pl-9"
                />
                <svg
                  className="w-4 h-4 text-slate-400 absolute left-3 top-2.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              </div>
            </div>
            </GlassCard>

            {/* Balances Table */}
            <Table
              error={productsError} onRetry={fetchProducts}
              columns={columns}
              data={products}
              isLoading={isLoading}
              onRowClick={openAdjustModal}
              emptyMessage={
                activeTab === 'low'
                  ? 'No low-stock products. All products are well stocked!'
                  : activeTab === 'out'
                  ? 'No out-of-stock products.'
                  : 'No products found.'
              }
            />

            {/* Pagination */}
            {meta.total_pages > 1 && (
              <div className="flex max-sm:flex-col max-sm:items-start max-sm:gap-2 items-center justify-between pt-1">
                <p className="text-xs font-medium text-slate-500">
                  Page {meta.page} of {meta.total_pages} &mdash; {meta.total} results
                </p>
                <Pagination page={meta.page} total_pages={meta.total_pages} onPageChange={setPage} />
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* MODE 2: STOCK ADJUSTMENTS MANAGEMENT VIEW */}
        {/* ======================================================== */}
        {viewMode === 'adjustments' && (
          <div className="space-y-5">
            {/* Filter Bar */}
            <GlassCard className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 2xl:grid-cols-4">
              <Input
                  label="Search"
                  type="search"
                  placeholder="Adjustment # or reason..."
                  value={adjSearchInput}
                  onChange={(e) => {
                    setAdjSearch(e.target.value)
                    setAdjPage(1)
                  }}
              />

              <div>
                <label htmlFor="adjustment-source" className="mb-1.5 block text-xs font-semibold tracking-wide text-slate-700">Source</label>
                <select
                  id="adjustment-source"
                  value={adjLegacyFilter}
                  onChange={(e) => {
                    setAdjLegacyFilter(e.target.value)
                    setAdjPage(1)
                  }}
                  className="block w-full rounded-xl border border-slate-200/90 bg-white/90 px-3.5 py-2 text-sm text-slate-900 transition-all focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
                >
                  <option value="all">All Adjustments</option>
                  <option value="live">Live Adjustments Only</option>
                  <option value="legacy">Legacy Imported Only</option>
                </select>
              </div>

              <div>
                <Input
                  label="Start Date"
                  type="date"
                  value={adjStartDate}
                  onChange={(e) => {
                    setAdjStartDate(e.target.value)
                    setAdjPage(1)
                  }}
                />
              </div>

              <div>
                <Input
                  label="End Date"
                  type="date"
                  value={adjEndDate}
                  onChange={(e) => {
                    setAdjEndDate(e.target.value)
                    setAdjPage(1)
                  }}
                />
              </div>
            </GlassCard>

            {/* Adjustments Table */}
            <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white/85 shadow-glass-sm backdrop-blur-xl">
              {adjustmentError ? <p role="alert">{adjustmentError} <button className="underline" onClick={fetchAdjustments}>Try again</button></p> : loadingAdjustments ? (
                <div className="p-12 text-center text-slate-500">
                  <svg className="animate-spin h-8 w-8 text-primary-600 mx-auto mb-3" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Loading adjustments...</span>
                </div>
              ) : adjustments.length === 0 ? (
                <div className="p-12 text-center text-slate-500">
                  <p className="font-bold text-slate-700 text-sm">No stock adjustments found</p>
                  <p className="text-xs text-slate-400 mt-1">Adjust stock using the &quot;Adjust Stock&quot; button on the Stock Balances tab</p>
                </div>
              ) : (
                <table className="min-w-full divide-y divide-slate-100/90 text-sm">
                  <thead className="bg-gradient-to-r from-slate-50/95 to-indigo-50/40">
                    <tr>
                      <th className="whitespace-nowrap px-5 py-4 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Adjustment #</th>
                      <th className="whitespace-nowrap px-5 py-4 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Date</th>
                      <th className="whitespace-nowrap px-5 py-4 text-left text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Reason</th>
                      <th className="whitespace-nowrap px-5 py-4 text-center text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Items</th>
                      <th className="whitespace-nowrap px-5 py-4 text-center text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Type</th>
                      <th className="whitespace-nowrap px-5 py-4 text-right text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100/80 bg-white/60">
                    {adjustments.map((adj) => (
                      <tr key={adj.id} className="hover:bg-indigo-50/30 transition-colors">
                        <td className="whitespace-nowrap px-5 py-4 font-mono text-sm font-bold text-primary-600">
                          {adj.adjustment_number || 'N/A'}
                        </td>
                        <td className="whitespace-nowrap px-5 py-4 text-sm font-medium text-slate-600">
                          {new Date(adj.adjustment_date).toLocaleDateString()}
                        </td>
                        <td className="px-5 py-4 text-sm font-semibold text-slate-900">
                          {adj.reason || 'General Adjustment'}
                        </td>
                        <td className="whitespace-nowrap px-5 py-4 text-center text-sm font-bold text-slate-700">
                          {adj.items?.length || 0}
                        </td>
                        <td className="whitespace-nowrap px-5 py-4 text-center">
                          {adj.is_legacy_import ? (
                            <Badge variant="warning">Legacy Import</Badge>
                          ) : (
                            <Badge variant="success">Live Adjustment</Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-5 py-4 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setSelectedAdjustment(adj)
                              setIsDetailOpen(true)
                            }}
                          >
                            View Details
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Adjustments Pagination */}
            {adjMeta.total_pages > 1 && (
              <div className="flex max-sm:flex-col max-sm:items-start max-sm:gap-2 items-center justify-between pt-1">
                <p className="text-xs font-medium text-slate-500">
                  Page {adjMeta.page} of {adjMeta.total_pages} &mdash; {adjMeta.total} adjustments
                </p>
                <Pagination page={adjMeta.page} total_pages={adjMeta.total_pages} onPageChange={setAdjPage} />
              </div>
            )}
          </div>
        )}

        {/* Modal: Adjustment Details */}
        <Modal
          isOpen={isDetailOpen}
          onClose={() => setIsDetailOpen(false)}
          title={`Stock Adjustment: ${selectedAdjustment?.adjustment_number || ''}`}
          size="lg"
        >
          {selectedAdjustment && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 bg-slate-50/80 p-4 rounded-xl border border-slate-200/80">
                <div>
                  <p className="text-xs text-slate-400 font-semibold uppercase">Adjustment #</p>
                  <p className="font-mono font-bold text-slate-900 mt-1">{selectedAdjustment.adjustment_number || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400 font-semibold uppercase">Date</p>
                  <p className="text-xs font-bold text-slate-800 mt-1">{new Date(selectedAdjustment.adjustment_date).toLocaleDateString()}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400 font-semibold uppercase">Reason</p>
                  <p className="text-xs font-bold text-slate-900 mt-1">{selectedAdjustment.reason}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400 font-semibold uppercase">Type</p>
                  <p className="mt-1">
                    {selectedAdjustment.is_legacy_import ? (
                      <Badge variant="warning">Legacy Import</Badge>
                    ) : (
                      <Badge variant="success">Live Adjustment</Badge>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-400 font-semibold uppercase">Created By</p>
                  <p className="text-xs font-bold text-slate-800 mt-1">{selectedAdjustment.user?.full_name || 'System'}</p>
                </div>
                {selectedAdjustment.notes && (
                  <div className="col-span-2 sm:col-span-3">
                    <p className="text-xs text-slate-400 font-semibold uppercase">Notes</p>
                    <p className="text-xs text-slate-700 mt-1">{selectedAdjustment.notes}</p>
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Adjusted Items</h4>
                <div className="overflow-x-auto rounded-xl border border-slate-200/80">
                  <table className="min-w-full divide-y divide-slate-100 text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">Product</th>
                        <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">SKU</th>
                        <th className="px-3.5 py-2.5 text-right font-semibold text-slate-600">Qty Change</th>
                        <th className="px-3.5 py-2.5 text-left font-semibold text-slate-600">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {(selectedAdjustment.items || []).map((it, idx) => {
                        const change = Number(it.quantity_change || 0)
                        return (
                          <tr key={idx}>
                            <td className="px-3.5 py-2 font-medium text-slate-900">{it.product?.name || '—'}</td>
                            <td className="px-3.5 py-2 font-mono text-slate-400">{it.product?.sku || '—'}</td>
                            <td className="px-3.5 py-2 text-right font-bold">
                              <span className={change > 0 ? 'text-emerald-600' : 'text-rose-600'}>
                                {change > 0 ? `+${change}` : change} {it.unit}
                              </span>
                            </td>
                            <td className="px-3.5 py-2 text-slate-500">{it.notes || '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex max-sm:flex-wrap justify-end pt-2">
                <Button variant="secondary" onClick={() => setIsDetailOpen(false)}>
                  Close
                </Button>
              </div>
            </div>
          )}
        </Modal>

        {/* Modal: Single Product Quick Adjust / Restock Modal */}
        <Modal
          isOpen={!!adjustTarget || !!productId}
          onClose={closeAdjustModal}
          title="Adjust Stock"
          size="sm"
        >
          {!adjustTarget && (productError
            ? <p role="alert">{productError}</p>
            : <p role="status">Loading product…</p>)}
          {adjustTarget && (
            <div className="space-y-4">
              <div className="bg-slate-50/80 rounded-xl border border-slate-200/80 px-4 py-3">
                <p className="text-xs font-bold text-slate-900">{adjustTarget.name}</p>
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">{adjustTarget.sku}</p>
                <p className="text-xs mt-1.5 text-slate-600">
                  Current stock:{' '}
                  <span className="font-bold text-slate-900">
                    {formatQuantityWithUnit(adjustTarget.quantity, adjustTarget.base_unit)}
                  </span>
                </p>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-700 mb-1.5">Adjustment Type</p>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: 'RESTOCK', label: 'Restock (+)', desc: 'Add stock' },
                    { value: 'ADJUSTMENT', label: 'Adjustment', desc: 'Add or remove' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setAdjustForm((f) => ({ ...f, type: opt.value }))
                        setAdjustErrors({})
                      }}
                      className={`py-2 px-3 rounded-xl border text-left transition-all ${
                        adjustForm.type === opt.value
                          ? 'border-primary-500 bg-blue-50/80 shadow-2xs'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <p
                        className={`text-xs font-bold ${
                          adjustForm.type === opt.value ? 'text-primary-700' : 'text-slate-700'
                        }`}
                      >
                        {opt.label}
                      </p>
                      <p className="text-[10px] text-slate-400 mt-0.5">{opt.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Input
                  label={
                    adjustForm.type === 'RESTOCK'
                      ? `Quantity to Add (${adjustForm.unit})`
                      : `Quantity Change (${adjustForm.unit})`
                  }
                  type="number"
                  step="any"
                  value={adjustForm.quantity}
                  autoFocus={!!productId}
                  onChange={(e) => {
                    setAdjustForm((f) => ({ ...f, quantity: e.target.value }))
                    setAdjustErrors({})
                  }}
                  placeholder={adjustForm.type === 'RESTOCK' ? 'e.g. 50' : 'e.g. 10 or -5'}
                  error={adjustErrors.quantity}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-xs font-semibold text-slate-700">Notes (optional)</label>
                <textarea
                  value={adjustForm.notes}
                  onChange={(e) => setAdjustForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Reason for adjustment…"
                  rows={2}
                  className="block w-full rounded-xl border border-slate-200/90 bg-white/90 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-600 resize-none"
                />
              </div>

              <div className="flex gap-2.5 pt-1">
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={closeAdjustModal}
                  disabled={isAdjusting}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  className="flex-1"
                  isLoading={isAdjusting}
                  onClick={handleAdjustSubmit}
                >
                  {adjustForm.type === 'RESTOCK' ? 'Restock' : 'Adjust'}
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </DashboardLayout>
  )
}
