import { useEffect, useState } from 'react'
import { suppliersService } from '../services/suppliers'

function supplierContact(supplier) {
  return [supplier.phone, supplier.email, supplier.contact_person, supplier.address].filter(Boolean).join(' · ')
}

export function PurchaseSupplierPicker({ id, suppliers, selected, onSelect }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(null)
  const [result, setResult] = useState(null)
  const [activeId, setActiveId] = useState(null)
  const search = query?.trim() || ''
  const currentResult = result?.search === search ? result : null
  const term = search.toLowerCase()
  const suggestions = currentResult?.suppliers ?? suppliers.filter((supplier) =>
    [supplier.name, supplier.phone, supplier.email, supplier.contact_person].some((value) =>
      value?.toLowerCase().includes(term),
    ),
  ).slice(0, 10)
  const listId = `${id}-suggestions`
  const activeIndex = open ? suggestions.findIndex((supplier) => supplier.id === activeId) : -1
  const activeSupplier = suggestions[activeIndex]
  const activeOptionId = activeSupplier ? `${listId}-${activeSupplier.id}` : undefined
  const selectedContact = selected && supplierContact(selected)

  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeOptionId])

  useEffect(() => {
    if (!open || !search) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const { data } = await suppliersService.list({ search, per_page: 10, is_active: true }, controller.signal)
        if (!controller.signal.aborted) setResult({ search, suppliers: data.data || [] })
      } catch {
        if (!controller.signal.aborted) setResult({ search, failed: true })
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, search])

  function close() {
    setOpen(false)
    setQuery(null)
    setResult(null)
    setActiveId(null)
  }

  function choose(supplier) {
    onSelect(supplier)
    close()
  }

  function handleKeyDown(e) {
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      if (suggestions.length) {
        const step = e.key === 'ArrowDown' ? 1 : -1
        const nextIndex = activeIndex < 0
          ? (step === 1 ? 0 : suggestions.length - 1)
          : (activeIndex + step + suggestions.length) % suggestions.length
        setActiveId(suggestions[nextIndex].id)
      }
    } else if (e.key === 'Enter' && open) {
      e.preventDefault()
      if (activeSupplier) choose(activeSupplier)
    }
  }

  return (
    <div className="relative">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={activeOptionId}
        aria-describedby={selectedContact ? `${id}-contact` : undefined}
        aria-required="true"
        autoComplete="off"
        value={query ?? selected?.name ?? ''}
        placeholder="Search suppliers by name or contact details"
        onFocus={(e) => { e.target.select(); setOpen(true) }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          onSelect(null)
          setQuery(e.target.value)
          setResult(null)
          setActiveId(null)
          setOpen(true)
        }}
        onBlur={close}
        onKeyDown={handleKeyDown}
        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
      />
      {selectedContact && <p id={`${id}-contact`} className="mt-1 break-words text-xs text-slate-600">{selectedContact}</p>}
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
          <ul id={listId} role="listbox" aria-label="Supplier suggestions" className="max-h-52 overflow-y-auto">
            {suggestions.map((supplier, index) => {
              const contact = supplierContact(supplier)
              return (
                <li
                  id={`${listId}-${supplier.id}`}
                  key={supplier.id}
                  role="option"
                  aria-selected={activeIndex === index}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(supplier)}
                  className={`cursor-pointer border-b border-slate-100 px-3 py-2 text-xs last:border-0 hover:bg-primary-50 ${activeIndex === index ? 'bg-primary-50' : ''}`}
                >
                  <span className="font-semibold text-slate-900">{supplier.name}</span>
                  {contact && <span className="block text-slate-600">{contact}</span>}
                </li>
              )
            })}
          </ul>
          {currentResult?.failed && <p role="status" className="px-3 py-2 text-xs text-slate-600">Could not search all suppliers. Try again.</p>}
          {!suggestions.length && !currentResult?.failed && (
            <p role="status" className="px-3 py-2 text-xs text-slate-600">
              {search && !currentResult ? 'Searching suppliers…' : 'No matching suppliers.'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
