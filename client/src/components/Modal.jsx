import { useEffect, useRef, useId } from 'react'

export function Modal({ isOpen, onClose, title, children, size = 'md' }) {
  const titleId = useId()
  const modalRef = useRef(null)
  const previousActiveElementRef = useRef(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  const wasOpenRef = useRef(false)

  // Manage focus ONLY on opening and closing transitions
  useEffect(() => {
    if (!isOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false
        if (previousActiveElementRef.current && typeof previousActiveElementRef.current.focus === 'function') {
          previousActiveElementRef.current.focus()
        }
      }
      return
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true
      previousActiveElementRef.current = document.activeElement

      const timer = setTimeout(() => {
        const modal = modalRef.current
        if (!modal) return
        if (!modal.contains(document.activeElement)) {
          const autoFocusEl =
            modal.querySelector('[autofocus]') ||
            modal.querySelector(
              'input, select, textarea, button:not([title="Close"]):not([aria-label="Close"])'
            )
          autoFocusEl?.focus()
        }
      }, 50)

      return () => clearTimeout(timer)
    }
  }, [isOpen])

  // Keydown listener for Escape and Tab trap
  useEffect(() => {
    if (!isOpen) return

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current?.()
        return
      }

      if (e.key === 'Tab') {
        const modal = modalRef.current
        if (!modal) return
        const focusable = Array.from(modal.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )).filter(
          (element) => !element.matches(':disabled') && !element.closest('[hidden]')
        )
        if (focusable.length === 0) return

        const first = focusable[0]
        const last = focusable[focusable.length - 1]

        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault()
            last.focus()
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  if (!isOpen) return null

  const sizes = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl', full: 'w-[96vw] max-w-[1600px]' }
  const isFullSize = size === 'full'

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="dialog-frame flex min-h-full items-center justify-center p-2 sm:p-4">
        {/* Backdrop with soft blur */}
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity duration-200"
          onClick={onClose}
        />
        {/* Floating Glass Dialog */}
        <div
          ref={modalRef}
          role="dialog" aria-modal="true" aria-labelledby={titleId}
          className={`dialog-panel relative min-w-0 bg-white/95 backdrop-blur-xl rounded-2xl border border-white/90 shadow-glass-xl w-full ${sizes[size]} ${isFullSize ? 'flex max-h-[92vh] flex-col' : ''} z-10 transition-all duration-200 overflow-hidden`}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100/90 bg-white/50">
            <h2 id={titleId} className="text-base font-bold text-slate-900 tracking-tight">{title}</h2>
            <button
              onClick={onClose}
              className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition"
              aria-label="Close"
              disabled={!onClose}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className={`dialog-content px-4 py-4 sm:px-6 sm:py-5 ${isFullSize ? 'min-h-0 max-h-[calc(92vh-5rem)] overflow-y-auto' : 'max-h-[calc(100vh-10rem)] overflow-y-auto'}`}>{children}</div>
        </div>
      </div>
    </div>
  )
}
