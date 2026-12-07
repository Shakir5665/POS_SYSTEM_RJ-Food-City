import { useEffect, useRef } from 'react'

function captureInputSnapshot(element) {
  if (!element || (element.tagName !== 'INPUT' && element.tagName !== 'TEXTAREA')) return null
  let selectionStart = null
  let selectionEnd = null
  try {
    selectionStart = element.selectionStart
    selectionEnd = element.selectionEnd
  } catch {
    // Some input types do not expose text selection.
  }
  return { element, value: element.value, selectionStart, selectionEnd }
}

function restoreInputSnapshots(snapshots) {
  for (const snapshot of snapshots.values()) {
    const { element, value, selectionStart, selectionEnd } = snapshot
    if (!element?.isConnected || element.value === value) continue
    const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (nativeSetter) nativeSetter.call(element, value)
    else element.value = value
    element.dispatchEvent(new Event('input', { bubbles: true }))
    try {
      if (typeof selectionStart === 'number' && typeof selectionEnd === 'number') {
        element.setSelectionRange(selectionStart, selectionEnd)
      }
    } catch {
      // Some input types do not support setSelectionRange.
    }
  }
}

function isEditableElement(element) {
  return element?.tagName === 'INPUT' || element?.tagName === 'TEXTAREA' || element?.tagName === 'SELECT' || element?.isContentEditable
}

/**
 * Reads keyboard-wedge scanner frames. Enter and Tab are treated as frame
 * terminators; a short idle fallback supports older scanners without suffixes.
 * Human-paced typing is left to the focused field and the normal POS handlers.
 */
export function useBarcodeScanner(onScan, {
  enabled = true,
  minLength = 4,
  maxInterval = 75,
  idleDelay = 80,
  editableQuantityIdleDelay = 350,
  maxLength = 128,
  sessionKey = 0,
  onInputStart,
  onFramePending,
  isKnownFrameEnd,
  isKnownBarcode,
} = {}) {
  const onScanRef = useRef(onScan)
  const onInputStartRef = useRef(onInputStart)
  const onFramePendingRef = useRef(onFramePending)
  const isKnownFrameEndRef = useRef(isKnownFrameEnd)
  const isKnownBarcodeRef = useRef(isKnownBarcode)

  useEffect(() => { onScanRef.current = onScan }, [onScan])
  useEffect(() => { onInputStartRef.current = onInputStart }, [onInputStart])
  useEffect(() => { onFramePendingRef.current = onFramePending }, [onFramePending])
  useEffect(() => { isKnownFrameEndRef.current = isKnownFrameEnd }, [isKnownFrameEnd])
  useEffect(() => { isKnownBarcodeRef.current = isKnownBarcode }, [isKnownBarcode])

  useEffect(() => {
    if (!enabled) return undefined

    let buffer = ''
    let lastKeyTime = 0
    let fastFrame = true
    let suppressingInput = false
    let inputStartNotified = false
    let originalFocus = null
    let frameSessionKey = sessionKey
    const inputSnapshots = new Map()
    let idleTimer = null

    function resetFrame() {
      const hadFrame = Boolean(buffer)
      buffer = ''
      lastKeyTime = 0
      fastFrame = true
      suppressingInput = false
      inputStartNotified = false
      originalFocus = null
      frameSessionKey = sessionKey
      inputSnapshots.clear()
      clearTimeout(idleTimer)
      idleTimer = null
      if (hadFrame) onFramePendingRef.current?.(false)
    }

    function finishFrame(isSuffix) {
      const code = buffer.trim()
      const knownFrameEnd = isKnownFrameEndRef.current?.(code)
      const knownBarcode = isKnownBarcodeRef.current?.(code)
      const isCartQuantityInput = originalFocus?.matches?.('input[data-field="qty"]')
      // A complete known barcode is also a safe idle boundary when the cart qty field has focus.
      const hasReliableBoundary =
        isSuffix ||
        suppressingInput ||
        (knownFrameEnd && !isEditableElement(originalFocus)) ||
        (knownBarcode && isCartQuantityInput)
      const shouldProcess = code.length >= minLength && (fastFrame || hasReliableBoundary)
      const completedSessionKey = frameSessionKey
      const hadSuppressedInput = suppressingInput
      const focusToRestore = originalFocus
      const snapshots = new Map(inputSnapshots)
      resetFrame()

      if (!shouldProcess) {
        if (hadSuppressedInput) {
          restoreInputSnapshots(snapshots)
          if (focusToRestore?.isConnected && document.activeElement !== focusToRestore) {
            focusToRestore.focus({ preventScroll: true })
          }
        }
        return false
      }

      restoreInputSnapshots(snapshots)
      if (focusToRestore?.isConnected && document.activeElement !== focusToRestore) {
        focusToRestore.focus({ preventScroll: true })
      }
      onScanRef.current?.(code, completedSessionKey)
      return true
    }

    function discardFrame() {
      const wasSuppressed = suppressingInput
      const focusToRestore = originalFocus
      const snapshots = new Map(inputSnapshots)
      resetFrame()
      if (!wasSuppressed) return
      restoreInputSnapshots(snapshots)
      if (focusToRestore?.isConnected && document.activeElement !== focusToRestore) {
        focusToRestore.focus({ preventScroll: true })
      }
    }

    function preventScannerInput(event) {
      event.preventDefault()
      event.stopPropagation()
    }

    function handleKeyDown(event) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return

      if (event.key === 'Enter' || event.key === 'Tab') {
        if (!buffer) return
        const target = event.target
        const isEditable = isEditableElement(target)
        const knownFrameEnd = isKnownFrameEndRef.current?.(buffer.trim())
        const isKnownQuantityBarcode =
          originalFocus?.matches?.('input[data-field="qty"]') &&
          isKnownBarcodeRef.current?.(buffer.trim())
        if (
          buffer.length >= minLength &&
          (fastFrame || suppressingInput || !isEditable || knownFrameEnd || isKnownQuantityBarcode)
        ) {
          preventScannerInput(event)
          finishFrame(true)
        } else {
          finishFrame(false)
        }
        return
      }

      if (event.key.length !== 1 || event.key < ' ' || event.key > '~') {
        if (buffer && !['Shift', 'CapsLock', 'AltGraph'].includes(event.key)) discardFrame()
        return
      }

      if (buffer && isKnownFrameEndRef.current?.(buffer.trim())) finishFrame(true)

      const now = performance.now()
      const gap = lastKeyTime ? now - lastKeyTime : 0
      if (lastKeyTime && gap > maxInterval) fastFrame = false
      lastKeyTime = now

      if (!buffer) {
        originalFocus = document.activeElement
        frameSessionKey = sessionKey
        onFramePendingRef.current?.(true)
      }

      const target = event.target
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') {
        if (!inputSnapshots.has(target)) {
          const snapshot = captureInputSnapshot(target)
          if (snapshot) inputSnapshots.set(target, snapshot)
        }
      }

      buffer += event.key
      if (buffer.length > maxLength) {
        discardFrame()
        return
      }

      if (buffer.length >= minLength && fastFrame) {
        suppressingInput = true
        if (!inputStartNotified) {
          inputStartNotified = true
          onInputStartRef.current?.()
        }
      }
      if (suppressingInput) preventScannerInput(event)

      clearTimeout(idleTimer)
      const frameIdleDelay = originalFocus?.matches?.('input[data-field="qty"]')
        ? Math.max(idleDelay, editableQuantityIdleDelay)
        : idleDelay
      idleTimer = setTimeout(() => finishFrame(false), Math.max(frameIdleDelay, maxInterval + 20))
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      discardFrame()
    }
  }, [enabled, editableQuantityIdleDelay, idleDelay, maxInterval, maxLength, minLength, sessionKey])
}
