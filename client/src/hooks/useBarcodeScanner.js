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

function replayBufferedInput(snapshot, text) {
  const { element, value, selectionStart, selectionEnd } = snapshot || {}
  if (!element?.isConnected || !text) return

  const start = typeof selectionStart === 'number' ? selectionStart : value.length
  const end = typeof selectionEnd === 'number' ? selectionEnd : start
  const nextValue = `${value.slice(0, start)}${text}${value.slice(end)}`
  const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (nativeSetter) nativeSetter.call(element, nextValue)
  else element.value = nextValue
  element.dispatchEvent(new Event('input', { bubbles: true }))
  try {
    const caret = start + text.length
    element.setSelectionRange(caret, caret)
  } catch {
    // Some input types do not support setSelectionRange.
  }
}

function isEditableElement(element) {
  return element?.tagName === 'INPUT' || element?.tagName === 'TEXTAREA' || element?.tagName === 'SELECT' || element?.isContentEditable
}

/**
 * Reads keyboard-wedge scanner frames. Enter and Tab are treated as frame
 * terminators; an idle fallback supports scanners without suffixes. Text aimed
 * at a cart quantity field is allowed through immediately unless the frame is
 * recognized as a fast scanner burst. Recognized scans restore the input snapshot.
 */
export function useBarcodeScanner(onScan, {
  enabled = true,
  minLength = 4,
  maxInterval = 75,
  idleDelay = 80,
  editableQuantityIdleDelay = 220,
  maxLength = 128,
  sessionKey = 0,
  onInputStart,
  onFramePending,
  isKnownFrameEnd,
  isKnownBarcode,
  isKnownBarcodePrefix,
} = {}) {
  const onScanRef = useRef(onScan)
  const onInputStartRef = useRef(onInputStart)
  const onFramePendingRef = useRef(onFramePending)
  const isKnownFrameEndRef = useRef(isKnownFrameEnd)
  const isKnownBarcodeRef = useRef(isKnownBarcode)
  const isKnownBarcodePrefixRef = useRef(isKnownBarcodePrefix)

  useEffect(() => { onScanRef.current = onScan }, [onScan])
  useEffect(() => { onInputStartRef.current = onInputStart }, [onInputStart])
  useEffect(() => { onFramePendingRef.current = onFramePending }, [onFramePending])
  useEffect(() => { isKnownFrameEndRef.current = isKnownFrameEnd }, [isKnownFrameEnd])
  useEffect(() => { isKnownBarcodeRef.current = isKnownBarcode }, [isKnownBarcode])
  useEffect(() => { isKnownBarcodePrefixRef.current = isKnownBarcodePrefix }, [isKnownBarcodePrefix])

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
      const rawCode = buffer
      const code = buffer.trim()
      const knownFrameEnd = isKnownFrameEndRef.current?.(code)
      const knownBarcode = isKnownBarcodeRef.current?.(code)
      const isCartQuantityInput = originalFocus?.matches?.('input[data-field="qty"]')
      const isLikelyQuantityBarcode = isCartQuantityInput && (knownBarcode || code.length >= 8)
      // A known barcode or a full-length barcode is a safe idle boundary for the cart qty field.
      const hasReliableBoundary =
        isSuffix ||
        suppressingInput ||
        (knownFrameEnd && !isEditableElement(originalFocus)) ||
        isLikelyQuantityBarcode
      const shouldProcess = code.length >= minLength && (fastFrame || hasReliableBoundary)
      const completedSessionKey = frameSessionKey
      const hadSuppressedInput = suppressingInput
      const focusToRestore = originalFocus
      const snapshots = new Map(inputSnapshots)
      resetFrame()

      if (!shouldProcess) {
        if (hadSuppressedInput) {
          restoreInputSnapshots(snapshots)
          replayBufferedInput(snapshots.get(focusToRestore), rawCode)
        }
        if (hadSuppressedInput) {
          if (focusToRestore?.isConnected && document.activeElement !== focusToRestore) {
            focusToRestore.focus({ preventScroll: true })
          }
        }
        return false
      }

      // Scanner characters may have reached the focused input before the frame
      // became recognizable, so every accepted scan restores its pre-frame value.
      restoreInputSnapshots(snapshots)
      if (focusToRestore?.isConnected && document.activeElement !== focusToRestore) {
        focusToRestore.focus({ preventScroll: true })
      }
      focusToRestore?.dispatchEvent(new CustomEvent('pos:scanner-frame', {
        bubbles: false,
        detail: { accepted: true, code },
      }))
      onScanRef.current?.(code, completedSessionKey)
      return true
    }

    function discardFrame() {
      const wasSuppressed = suppressingInput
      const rawCode = buffer
      const focusToRestore = originalFocus
      const snapshots = new Map(inputSnapshots)
      resetFrame()
      if (wasSuppressed) {
        restoreInputSnapshots(snapshots)
        replayBufferedInput(snapshots.get(focusToRestore), rawCode)
      }
      if (wasSuppressed && focusToRestore?.isConnected && document.activeElement !== focusToRestore) {
        focusToRestore.focus({ preventScroll: true })
      }
    }

    function preventScannerInput(event) {
      event.preventDefault()
      event.stopPropagation()
    }

    function handleFocusOut(event) {
      if (!buffer || suppressingInput) return
      const isCartQuantityInput = originalFocus?.matches?.('input[data-field="qty"]')
      if (isCartQuantityInput && event.target === originalFocus) {
        finishFrame(false)
      }
    }

    function handleKeyDown(event) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return

      // Let the shared POS shortcut handle S from the quantity field.
      if (
        (event.key === 's' || event.key === 'S' || event.code === 'KeyS') &&
        event.target?.matches?.('input[data-field="qty"]')
      ) {
        if (buffer) discardFrame()
        return
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        if (!buffer) return
        const target = event.target
        const isEditable = isEditableElement(target)
        const knownFrameEnd = isKnownFrameEndRef.current?.(buffer.trim())
        const isKnownQuantityBarcode =
          originalFocus?.matches?.('input[data-field="qty"]') &&
          isKnownBarcodeRef.current?.(buffer.trim())
        const isLongQuantityScan =
          originalFocus?.matches?.('input[data-field="qty"]') && buffer.trim().length >= 8
        if (
          buffer.length >= minLength &&
          (fastFrame || suppressingInput || !isEditable || knownFrameEnd || isKnownQuantityBarcode || isLongQuantityScan)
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

      // Decimal entry in a cart quantity input is unambiguous manual input unless a barcode contains '.'.
      const activeQtyTarget = event.target?.matches?.('input[data-field="qty"]')
      if (
        activeQtyTarget &&
        event.key === '.' &&
        !suppressingInput &&
        !isKnownBarcodePrefixRef.current?.(`${buffer}.`) &&
        !isKnownBarcodeRef.current?.(`${buffer}.`)
      ) {
        if (buffer) discardFrame()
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
      const isCartQuantityInput = originalFocus?.matches?.('input[data-field="qty"]')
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
        if (isCartQuantityInput) {
          // Isolate a scanner burst as soon as its speed is known, before the
          // quantity draft can commit and invoke cart validation.
          restoreInputSnapshots(inputSnapshots)
          originalFocus?.dispatchEvent(new CustomEvent('pos:scanner-frame', {
            bubbles: false,
            detail: { accepted: true, code: buffer.trim() },
          }))
        }
      }
      if (suppressingInput) preventScannerInput(event)

      const trimmedCode = buffer.trim()
      if (
        trimmedCode.length >= minLength &&
        fastFrame &&
        (!isEditableElement(originalFocus) || suppressingInput) &&
        !isCartQuantityInput &&
        isKnownFrameEndRef.current?.(trimmedCode)
      ) {
        finishFrame(true)
        return
      }

      clearTimeout(idleTimer)
      const shortNonBarcodeQty =
        isCartQuantityInput &&
        buffer.length < minLength &&
        !isKnownBarcodePrefixRef.current?.(trimmedCode) &&
        !isKnownBarcodeRef.current?.(trimmedCode)
      const frameIdleDelay = isCartQuantityInput
        ? (shortNonBarcodeQty ? Math.max(idleDelay, maxInterval + 25) : Math.max(idleDelay, editableQuantityIdleDelay))
        : idleDelay
      idleTimer = setTimeout(() => finishFrame(false), Math.max(frameIdleDelay, maxInterval + 20))
    }

    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('focusout', handleFocusOut, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('focusout', handleFocusOut, true)
      discardFrame()
    }
  }, [enabled, editableQuantityIdleDelay, idleDelay, maxInterval, maxLength, minLength, sessionKey])
}
