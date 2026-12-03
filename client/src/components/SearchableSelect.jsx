import { SEARCH_DELAY_MS } from '../hooks/useSearchTerm'
import { useEffect, useState } from 'react'
export function SearchableSelect({
  id, options, selected, onSelect, label, placeholder, matches, describeOption,
  onSearch, limit, required = false, clearSelectionOnType = false,
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(null)
  const [result, setResult] = useState(null)
  const [activeId, setActiveId] = useState(null)
  const search = query?.trim() || ''
  const currentResult = result?.search === search ? result : null
  const term = search.toLowerCase()
  const suggestions = currentResult?.options ?? options.filter((option) =>
    matches ? matches(option, term) : option.name.toLowerCase().includes(term),
  ).slice(0, limit)
  const listId = `${id}-suggestions`
  const activeIndex = open ? suggestions.findIndex((option) => option.id === activeId) : -1
  const activeOption = suggestions[activeIndex]
  const activeOptionId = activeOption ? `${listId}-${activeOption.id}` : undefined
  const selectedContact = selected && describeOption?.(selected)

  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeOptionId])

  useEffect(() => {
    if (!open || !search || !onSearch) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const found = await onSearch(search, controller.signal)
        if (!controller.signal.aborted) setResult({ search, options: found })
      } catch {
        if (!controller.signal.aborted) setResult({ search, failed: true })
      }
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [onSearch, open, search])

  function close() {
    setOpen(false)
    setQuery(null)
    setResult(null)
    setActiveId(null)
  }

  function choose(option) {
    onSelect(option)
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
      if (activeOption) choose(activeOption)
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
        aria-required={required || undefined}
        autoComplete="off"
        value={query ?? selected?.name ?? ''}
        placeholder={placeholder}
        onFocus={(e) => { e.target.select(); setOpen(true) }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          if (clearSelectionOnType && selected) onSelect(null)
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
          <ul id={listId} role="listbox" aria-label={`${label} suggestions`} className="max-h-52 overflow-y-auto">
            {suggestions.map((option, index) => {
              const contact = describeOption?.(option)
              return (
                <li
                  id={`${listId}-${option.id}`}
                  key={option.id}
                  role="option"
                  aria-selected={activeIndex === index}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(option)}
                  className={`cursor-pointer border-b border-slate-100 px-3 py-2 text-xs last:border-0 hover:bg-primary-50 ${activeIndex === index ? 'bg-primary-50' : ''}`}
                >
                  <span className="font-semibold text-slate-900">{option.name}</span>
                  {contact && <span className="block text-slate-600">{contact}</span>}
                </li>
              )
            })}
          </ul>
          {currentResult?.failed && <p role="status" className="px-3 py-2 text-xs text-slate-600">Search is unavailable. Try again.</p>}
          {!suggestions.length && !currentResult?.failed && (
            <p role="status" className="px-3 py-2 text-xs text-slate-600">
              {onSearch && search && !currentResult ? 'Searching…' : 'No matches found.'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
