import { useSearchTerm } from '../hooks/useSearchTerm'
import { useSearchRequest } from '../hooks/useSearchRequest'
import { fieldErrors, staffMessage } from '../utils/staffMessage'
import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { DashboardLayout } from '../layouts/DashboardLayout'
import { RefreshPageButton } from '../components/RefreshPageButton'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Modal } from '../components/Modal'
import { Table } from '../components/Table'
import { Pagination } from '../components/Pagination'
import { customersService } from '../services/customers'
import { formatCurrency } from '../utils/formatCurrency'
import { Badge } from '../components/Badge'
import { useAuth } from '../hooks/useAuth'

const EMPTY_FORM = { name: '', phone: '', email: '', address: '' }

function validate(form) {
  const errors = {}
  if (!form.name.trim()) errors.name = 'Name is required'
  return errors
}

export default function CustomersPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const canManageCustomers = ['ADMIN', 'MANAGER', 'SUPERADMIN'].includes(user?.role)
  const canPermanentlyDelete = ['ADMIN', 'SUPERADMIN'].includes(user?.role)

  const [customers, setCustomers] = useState([])
  const [meta, setMeta] = useState({ page: 1, total_pages: 1 })
  const [searchInput, setSearch] = useState('')
  const search = useSearchTerm(searchInput)
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState('debt')
  const [showArchived, setShowArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState('')
  const [archiveTarget, setArchiveTarget] = useState(null)
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [editTarget, setEditTarget] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)

  const [customersError, setCustomersError] = useState('')
  const startCustomersRequest = useSearchRequest()
  const fetchCustomers = useCallback(async () => {
    const signal = startCustomersRequest()
    setCustomersError('')
    setLoading(true)
    try {
      const res = await customersService.list({ page, sort, search: search || undefined, per_page: 20, archived: showArchived }, signal)
      if (signal.aborted) return
      setCustomers(res.data?.data ?? res.data ?? [])
      setMeta(res.data?.meta ?? { page: 1, total_pages: 1 })
    } catch {
      if (signal.aborted) return
      setCustomersError('Couldn’t load customers. Check the connection and try again.')
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [startCustomersRequest, page, sort, search, showArchived])

  useEffect(() => {
    fetchCustomers()
  }, [fetchCustomers])

  // Reset page on search change
  useEffect(() => {
    setPage(1)
  }, [search])

  function openAdd() {
    setEditTarget(null)
    setForm(EMPTY_FORM)
    setErrors({})
    setModalOpen(true)
  }

  function openEdit(customer) {
    setEditTarget(customer)
    setForm({
      name: customer.name ?? '',
      phone: customer.phone ?? '',
      email: customer.email ?? '',
      address: customer.address ?? '',
    })
    setErrors({})
    setModalOpen(true)
  }

  function closeModal() {
    setModalOpen(false)
    setEditTarget(null)
  }

  function handleChange(e) {
    const { name, value } = e.target
    setForm((f) => ({ ...f, [name]: value }))
    if (errors[name])
      setErrors((e) => {
        const n = { ...e }
        delete n[name]
        return n
      })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const errs = validate(form)
    if (Object.keys(errs).length) {
      setErrors(errs)
      return
    }
    setSaving(true)
    try {
      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
      }
      if (editTarget) {
        await customersService.update(editTarget.id, payload)
        toast.success('Customer updated successfully')
      } else {
        await customersService.create(payload)
        toast.success('Customer created successfully')
      }
      closeModal()
      fetchCustomers()
    } catch (err) {
      setErrors(previous => ({ ...previous, ...fieldErrors(err) }))
      toast.error(staffMessage(err, 'Could not save customer'))
    } finally {
      setSaving(false)
    }
  }

  async function handleArchive() {
    if (!archiveTarget) return
    setActionLoading(`archive:${archiveTarget.id}`)
    try {
      await customersService.archive(archiveTarget.id)
      toast.success(`${archiveTarget.name} archived. Their sales history remains available.`)
      setArchiveTarget(null)
      fetchCustomers()
    } catch (err) {
      toast.error(staffMessage(err, 'Could not archive customer'))
    } finally {
      setActionLoading('')
    }
  }

  async function handleRestore(customer) {
    setActionLoading(`restore:${customer.id}`)
    try {
      await customersService.restore(customer.id)
      toast.success(`${customer.name} restored to active customers`)
      fetchCustomers()
    } catch (err) {
      toast.error(staffMessage(err, 'Could not restore customer'))
    } finally {
      setActionLoading('')
    }
  }

  async function handlePermanentDelete() {
    if (!permanentDeleteTarget) return
    setActionLoading(`permanent:${permanentDeleteTarget.id}`)
    try {
      await customersService.permanentlyDelete(permanentDeleteTarget.id)
      toast.success(`${permanentDeleteTarget.name} permanently deleted`)
      setPermanentDeleteTarget(null)
      fetchCustomers()
    } catch (err) {
      toast.error(staffMessage(err, 'Could not permanently delete customer'))
    } finally {
      setActionLoading('')
    }
  }

  const columns = [
    {
      key: 'name',
      label: 'Customer Name',
      render: (val, row) => (
        <div className="flex items-center gap-2">
          <span
            onClick={() => navigate(`/customers/${row.id}`)}
            className="font-bold text-slate-900 hover:text-primary-600 hover:underline cursor-pointer transition-colors"
          >
            {val}
          </span>
          {showArchived && <Badge variant="default">Archived</Badge>}
        </div>
      ),
    },
    { key: 'phone', label: 'Phone', render: (v) => v || <span className="text-slate-400">—</span> },
    { key: 'email', label: 'Email', render: (v) => v || <span className="text-slate-400">—</span> },
    {
      key: 'outstanding_debt',
      label: 'Outstanding Debt',
      render: (val) => {
        const debt = Number(val || 0)
        return (
          <span className={`font-bold ${debt > 0 ? 'text-rose-600 font-mono' : 'text-slate-400'}`}>
            {debt > 0 ? formatCurrency(debt) : '—'}
          </span>
        )
      },
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (_, row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <details className="relative inline-block">
            <summary
              aria-label={`Actions for ${row.name}`}
              title="Actions"
              className="grid h-9 w-9 cursor-pointer list-none place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-2xs transition hover:border-primary-200 hover:bg-primary-50 hover:text-primary-700 [&::-webkit-details-marker]:hidden"
            >
              <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="12" cy="5" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="12" cy="19" r="1.8" />
              </svg>
            </summary>
            <div className="absolute right-0 z-30 mt-1.5 min-w-40 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
              <button type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); navigate(`/customers/${row.id}`) }}>View</button>
              {!showArchived && <button type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); openEdit(row) }}>Edit</button>}
              {showArchived ? (
                <>
                  {canManageCustomers && <button type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50" disabled={actionLoading === `restore:${row.id}`} onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); handleRestore(row) }}>Restore</button>}
                  {canPermanentlyDelete && (() => {
                    const counts = row._count || {}
                    const hasHistory = Number(counts.sales || 0) + Number(counts.customer_payments || 0) + Number(counts.sales_returns || 0) > 0
                    const reason = `Cannot permanently delete: linked records (sales: ${counts.sales || 0}, payments: ${counts.customer_payments || 0}, returns: ${counts.sales_returns || 0}).`
                    return <button type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50" disabled={hasHistory} title={hasHistory ? reason : 'Permanently delete this customer'} onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); setPermanentDeleteTarget(row) }}>Delete Permanently</button>
                  })()}
                </>
              ) : canManageCustomers && <button type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-rose-700 hover:bg-rose-50" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); setArchiveTarget(row) }}>Archive</button>}
            </div>
          </details>
        </div>
      ),
    },
  ]

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Customers</h1>
            <p className="text-xs font-medium text-slate-500 mt-1">Manage customer accounts, sales history, and credit balances.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <RefreshPageButton />
            <Button variant="primary" onClick={openAdd} className="flex items-center gap-2">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              Add Customer
            </Button>
          </div>
        </div>

        <div className="inline-flex max-w-full rounded-xl border border-slate-200 bg-white/70 p-1 shadow-sm" role="tablist" aria-label="Customer status">
          {[
            { label: 'Active Customers', archived: false, count: meta.active_total },
            { label: 'Archived', archived: true, count: meta.archived_total },
          ].map(({ label, archived, count }) => {
            const selected = showArchived === archived
            return (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => { setPage(1); setShowArchived(archived) }}
                className={`flex flex-wrap items-center justify-center gap-2 rounded-lg px-2 sm:px-4 py-2 text-xs font-semibold transition ${selected ? 'bg-primary-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}
              >
                {label}
                <span className={`rounded-full tabular-nums ${archived
                  ? `px-2 py-0.5 ${selected ? 'bg-white/20' : 'bg-slate-100'}`
                  : 'inline-flex h-6 min-w-6 items-center justify-center bg-green-600 px-1 font-bold text-white'
                }`}>
                  {customersError ? '—' : count?.toLocaleString() ?? '…'}
                </span>
              </button>
            )
          })}
        </div>

        {/* Search */}
        <div className="bg-white/80 backdrop-blur-md p-4 rounded-2xl border border-white/90 shadow-glass-sm flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-md flex-auto basis-64">
            <Input
              type="search"
              placeholder="Search by name, phone, or email…"
              value={searchInput}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-600">
            Sort by
            <select
              value={sort}
              onChange={(e) => { setSort(e.target.value); setPage(1) }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:ring-2 focus:ring-primary-500"
            >
              <option value="debt">Highest debt first</option>
              <option value="name">Name (A–Z)</option>
              <option value="newest">Recently added</option>
            </select>
          </label>
          {search && !loading && !customersError && (
            <p role="status" className="text-xs font-medium text-slate-600">
              {meta.total.toLocaleString()} {meta.total === 1 ? 'match' : 'matches'}
            </p>
          )}
        </div>

        {/* Table */}
        <Table
          columns={columns}
          data={customers}
          isLoading={loading}
          onRowClick={(row) => navigate(`/customers/${row.id}`)}
          error={customersError} onRetry={fetchCustomers} emptyMessage={showArchived ? 'No archived customers.' : 'No customers found. Try adjusting your search.'}
        />

        {meta.total_pages > 1 && (
          <div className="flex max-sm:flex-col max-sm:items-start max-sm:gap-2 items-center justify-between pt-1">
            <p className="text-xs font-medium text-slate-500">
              Page {page} of {meta.total_pages}
            </p>
            <Pagination page={page} total_pages={meta.total_pages} onPageChange={setPage} />
          </div>
        )}
      </div>

      <Modal isOpen={!!archiveTarget} onClose={() => !actionLoading && setArchiveTarget(null)} title="Archive Customer" size="sm">
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Archive <strong className="text-slate-900">{archiveTarget?.name}</strong>? They will no longer appear in new-sale customer searches. Existing sales and account history will remain available, and you can restore them later.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setArchiveTarget(null)} disabled={!!actionLoading}>Cancel</Button>
            <Button variant="danger" onClick={handleArchive} isLoading={actionLoading === `archive:${archiveTarget?.id}`}>Archive Customer</Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={!!permanentDeleteTarget} onClose={() => !actionLoading && setPermanentDeleteTarget(null)} title="Permanently Delete Customer" size="sm">
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Permanently delete <strong className="text-slate-900">{permanentDeleteTarget?.name}</strong>? This cannot be undone. The server will refuse deletion if sales, returns, or customer payments are linked.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPermanentDeleteTarget(null)} disabled={!!actionLoading}>Cancel</Button>
            <Button variant="danger" onClick={handlePermanentDelete} isLoading={actionLoading === `permanent:${permanentDeleteTarget?.id}`}>Delete Permanently</Button>
          </div>
        </div>
      </Modal>

      {/* Add / Edit Modal */}
      <Modal isOpen={modalOpen} onClose={closeModal} title={editTarget ? 'Edit Customer' : 'Add Customer'}>
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <Input
            label="Full Name *"
            name="name"
            value={form.name}
            onChange={handleChange}
            placeholder="e.g. Jane Doe"
            error={errors.name}
            autoFocus
          />
          <Input
            label="Phone"
            name="phone"
            value={form.phone}
            onChange={handleChange}
            placeholder="e.g. 0244123456"
          />
          <Input
            label="Email"
            name="email"
            type="email"
            value={form.email}
            onChange={handleChange}
            placeholder="e.g. jane@example.com"
          />
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">Address</label>
            <textarea
              name="address"
              value={form.address}
              onChange={handleChange}
              rows={2}
              placeholder="e.g. 12 High Street, Accra"
              className="w-full rounded-xl border border-slate-200/90 bg-white/90 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-600 transition-all placeholder:text-slate-400"
            />
          </div>
          <div className="flex max-sm:flex-wrap justify-end gap-2.5 pt-2">
            <Button variant="secondary" type="button" onClick={closeModal} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={saving}>
              {editTarget ? 'Save Changes' : 'Create Customer'}
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  )
}
