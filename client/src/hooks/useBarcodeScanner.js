import { useEffect, useRef } from 'react'

function restoreInputSnapshot(snapshot) {
  const el = snapshot?.element
  if (!el || !el.isConnected) return
  if (el.value !== snapshot.value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (nativeSetter) {
      nativeSetter.call(el, snapshot.value)
    } else {
      el.value = snapshot.value
    }
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  try {
    if (typeof snapshot.selectionStart === 'number' && typeof snapshot.selectionEnd === 'number') {
      el.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd)
    }
  } catch {
    // Some input types (e.g. number) do not support setSelectionRange.
  }
}

function captureInputSnapshot() {
  const el = document.activeElement
  if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return null
  let selectionStart = null
  let selectionEnd = null
  try {
    selectionStart = el.selectionStart
    selectionEnd = el.selectionEnd
  } catch {
    // Ignore non-selectable input types.
  }
  return { element: el, value: el.value, selectionStart, selectionEnd }
}

/**
 * Hook for hardware barcode scanners configured in keyboard wedge mode.
 * Distinguishes scanner input from human typing by measuring inter-key latency (<= maxInterval)
 * and flushes either on Enter/Tab or automatically after a brief idle pause.
 *
 * @param {(barcode: string) => void} onScan - Callback when a valid barcode is scanned
 * @param {object} [options]
 * @param {number} [options.maxInterval=60] - Max ms between keystrokes to qualify as scanner
 * @param {number} [options.minLength=4] - Min characters for a barcode
 * @param {boolean} [options.enabled=true] - Whether scanner listening is active
 */
export function useBarcodeScanner(onScan, { maxInterval = 60, minLength = 4, enabled = true } = {}) {
  const onScanRef = useRef(onScan)

  useEffect(() => {
    onScanRef.current = onScan
  }, [onScan])

  const bufferRef = useRef([])
  const lastKeyTimeRef = useRef(0)
  const timerRef = useRef(null)
  const snapshotRef = useRef(null)

  useEffect(() => {
    if (!enabled) return

    const idleDelay = Math.max(Math.round(maxInterval * 1.35), 80)

    function resetBuffer() {
      bufferRef.current = []
      snapshotRef.current = null
      clearTimeout(timerRef.current)
    }

    function flushScan() {
      const chars = bufferRef.current
      if (chars.length < minLength) {
        resetBuffer()
        return false
      }
      const barcode = chars.join('')
      const snapshot = snapshotRef.current
      resetBuffer()
      // Restore any prefix characters only after the full barcode has arrived,
      // so React re-renders never stall the main thread mid-scan.
      if (snapshot) {
        restoreInputSnapshot(snapshot)
      }
      onScanRef.current?.(barcode)
      return true
    }

    function handleKeyDown(e) {
      // Ignore functional modifier keys and held-key auto-repeats
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return

      const now = performance.now()
      const delta = now - lastKeyTimeRef.current
      lastKeyTimeRef.current = now

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (bufferRef.current.length >= minLength) {
          // Prevent form submits, focus jumps, or search triggers caused by the scanner's suffix key
          e.preventDefault()
          e.stopPropagation()
          flushScan()
          return
        }
        resetBuffer()
        return
      }

      // Single printable characters
      if (e.key.length === 1) {
        if (delta > maxInterval && bufferRef.current.length > 0) {
          if (bufferRef.current.length >= minLength) {
            // Previous scan is already complete; flush it before starting the next scan
            flushScan()
          }
          bufferRef.current = [e.key]
          snapshotRef.current = captureInputSnapshot()
        } else {
          if (bufferRef.current.length === 0) {
            snapshotRef.current = captureInputSnapshot()
          }
          bufferRef.current.push(e.key)
        }

        // Block further leakage into focused inputs / shortcuts once rapid burst reaches minLength
        if (bufferRef.current.length >= minLength) {
          e.preventDefault()
          e.stopPropagation()
        }

        clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => {
          flushScan()
        }, idleDelay)
      }
    }

    window.addEventListener('keydown', handleKeyDown, true) // capture phase so scanner is intercepted first
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      clearTimeout(timerRef.current)
    }
  }, [maxInterval, minLength, enabled])
}
