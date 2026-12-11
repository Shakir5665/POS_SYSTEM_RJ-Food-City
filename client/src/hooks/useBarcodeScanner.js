import { useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'

const QUICK_GAP_MS = 32
const BRIEF_KEY_PRESS_MS = 16

function inputSnapshot(element) {
  return {
    value: element.value,
    start: element.selectionStart,
    end: element.selectionEnd,
    direction: element.selectionDirection,
  }
}

function setInput(element, snapshot) {
  // Use the native setter so React sees a released edit through its normal onChange.
  const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  if (element.value !== snapshot.value) Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, snapshot.value)
  if (snapshot.start !== null && (element.selectionStart !== snapshot.start ||
    element.selectionEnd !== snapshot.end || element.selectionDirection !== snapshot.direction)) {
    element.setSelectionRange(snapshot.start, snapshot.end, snapshot.direction)
  }
}

// An uncached suffix-free retail code needs independent evidence of completeness.
function isCompleteGtin(code) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(code)) return false
  let sum = 0
  for (let i = code.length - 1; i >= 0; i--) {
    sum += Number(code[i]) * ((code.length - i) % 2 ? 1 : 3)
  }
  return sum % 10 === 0
}

export function useBarcodeScanner(onScan, {
  enabled = true,
  minLength = 4,
  maxInterval = 75,
  idleDelay = 80,
  editableQuantityIdleDelay = 220,
  sessionKey = 0,
  onInputStart,
  onFramePending,
  onIncomplete,
  isManualSearchCode,
  isKnownBarcode,
  isKnownBarcodePrefix,
} = {}) {
  const callbacks = useRef(null)
  useLayoutEffect(() => {
    callbacks.current = { onScan, onInputStart, onFramePending, onIncomplete, isManualSearchCode, isKnownBarcode, isKnownBarcodePrefix }
  }, [onScan, onInputStart, onFramePending, onIncomplete, isManualSearchCode, isKnownBarcode, isKnownBarcodePrefix])

  useLayoutEffect(() => {
    if (!enabled) return undefined

    let frame = null
    let timer = null
    let receivedSuffix = false
    const quietInterval = Math.max(idleDelay, maxInterval + 20)
    const abandonmentInterval = Math.max(editableQuantityIdleDelay, quietInterval * 3)

    function detach() {
      const current = frame
      frame = null
      clearTimeout(timer)
      if (current) callbacks.current.onFramePending?.(false)
      return current
    }

    function restore(current) {
      if (current.draft && current.target.isConnected && current.target.value === current.draft.value) {
        setInput(current.target, current.original)
      }
    }

    function releaseManual(sync = false) {
      const current = detach()
      if (!current?.draft || !current.target.isConnected) return
      const publish = () => {
        setInput(current.target, current.draft)
        current.target.dispatchEvent(new Event('input', { bubbles: true }))
      }
      // Enter, shortcuts and blur must see the current controlled input value.
      if (sync) flushSync(publish)
      else publish()
    }

    function finish(suffix, suffixGap = Infinity, allowExactCheck = false) {
      const current = frame
      const { code, quickGaps, longGaps, target } = current
      const known = callbacks.current.isKnownBarcode?.(code)
      const wedgeSequence = current.briefKeyUps === code.length && longGaps <= 1
      const burst = code.length >= minLength && (wedgeSequence || quickGaps >= Math.max(2, code.length - 3))
      const knownBurst = known && code.length >= minLength && (longGaps === 0 || burst)
      const shortScan = known && minLength === 4 && suffixGap <= QUICK_GAP_MS && quickGaps === code.length - 1
      const terminatedBurst = suffix && !current.original && code.length >= minLength && longGaps === 0
      const decimalEdit = (target?.inputMode === 'decimal' || target?.type === 'number') && code.includes('.') && !known
      if (decimalEdit || !(burst || knownBurst || shortScan || terminatedBurst)) return false
      if (!known && target?.id === 'pos-product-search' && callbacks.current.isManualSearchCode?.(code)) return false
      if (suffix && !known && !wedgeSequence && current.original && suffixGap > maxInterval) return false
      // Opaque, uncached suffix-free codes have no local length/check digit.
      // Only offer them for positive exact verification after the longer quiet
      // boundary and a complete sequence of discrete wedge-like key strokes.
      if (!suffix && (callbacks.current.isKnownBarcodePrefix?.(code) ||
        !(known || isCompleteGtin(code) || (allowExactCheck && wedgeSequence)))) return false

      detach() // Neither the timer nor a reentrant event can claim this frame again.
      receivedSuffix = suffix
      restore(current)
      const origin = current.shortcutSource || current.target
      if (current.shortcutSource?.isConnected && document.activeElement === current.target) {
        origin.focus({ preventScroll: true })
        if (current.sourceSelection?.start != null) {
          origin.setSelectionRange(current.sourceSelection.start, current.sourceSelection.end, current.sourceSelection.direction)
        }
      }
      origin?.dispatchEvent?.(new CustomEvent('pos:scanner-frame', {
        detail: { accepted: true, preserveDraft: true },
      }))
      callbacks.current.onInputStart?.()
      callbacks.current.onScan?.(code, sessionKey, { physical: true, suffix })
      return true
    }

    function onQuiet(current, length) {
      if (frame !== current || frame.code.length !== length) return
      if (receivedSuffix === false && finish(false)) return
      // A gap within a burst (including a known prefix) is not a lookup boundary.
      // Give the remaining characters/suffix a bounded opportunity to arrive.
      const prefix = callbacks.current.isKnownBarcodePrefix?.(current.code)
      if (current.quickGaps || current.briefKeyUps || prefix || callbacks.current.isKnownBarcode?.(current.code)) {
        timer = setTimeout(() => {
          if (frame !== current || frame.code.length !== length || finish(false, Infinity, true)) return
          // A scanner-rate prefix must not fall through to search auto-add or
          // commit its digits as a quantity when the rest of the scan is lost.
          if (prefix && length >= minLength && current.quickGaps >= length - 2 &&
            !(current.target?.id === 'pos-product-search' && callbacks.current.isManualSearchCode?.(current.code))) {
            restore(detach())
            callbacks.current.onIncomplete?.()
          } else {
            releaseManual()
          }
        }, abandonmentInterval - quietInterval)
      } else {
        releaseManual()
      }
    }

    function handleKeyDown(event) {
      const { key, target } = event
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.repeat || event.isComposing) {
        releaseManual(true)
        return
      }
      if (key === 'Shift' || key === 'CapsLock') return
      if (frame && target !== frame.target) releaseManual(true)

      if (key === 'Enter' || key === 'Tab') {
        const suffixGap = frame ? event.timeStamp - frame.last : Infinity
        if (!event.shiftKey && suffixGap <= abandonmentInterval && finish(true, suffixGap)) {
          event.preventDefault()
          event.stopPropagation()
        } else {
          releaseManual(true)
        }
        return
      }
      if (key === 'F2' && frame && (frame.quickGaps >= 2 || frame.briefKeyUps >= minLength)) return // Checkout drains the active frame.
      if (key.length !== 1 || key < ' ' || key > '~') {
        interrupt()
        return
      }

      const gap = frame ? event.timeStamp - frame.last : 0
      // A busy event loop may deliver the next key before the pending idle
      // callback. Honor the same quiet boundary using the event timestamps.
      if (frame && gap >= quietInterval && (!receivedSuffix || gap >= abandonmentInterval)) {
        finish(false, Infinity, gap >= abandonmentInterval)
      }
      if (frame && (gap > abandonmentInterval || (frame.shortcutSource && frame.code.length === 1 && gap > QUICK_GAP_MS) ||
        (gap > maxInterval && !frame.quickGaps && !frame.briefKeyUps && !callbacks.current.isKnownBarcodePrefix?.(frame.code)))) {
        releaseManual(true)
      }

      if (!frame) {
        const editable = target?.matches?.('textarea, input:not([type]), input:is([type="text"], [type="search"], [type="tel"], [type="number"], [type="email"])')
        frame = {
          code: '', last: event.timeStamp, quickGaps: 0, longGaps: 0, briefKeyUps: 0,
          releasedLength: 0, target, original: editable ? inputSnapshot(target) : null, draft: null,
        }
        callbacks.current.onFramePending?.(true)
      } else {
        // A React render may have restored the controlled value between keys.
        if (frame.shortcutSource && frame.code.length === 1) frame.original = inputSnapshot(target)
        if (frame.draft && target.value === frame.original.value && target.value !== frame.draft.value) {
          setInput(target, frame.draft)
        } else if (frame.draft && target.value !== frame.draft.value) {
          frame.original = inputSnapshot(target)
          frame.draft = null
        }
        if (gap <= QUICK_GAP_MS) frame.quickGaps++
        if (gap > maxInterval) frame.longGaps++
      }
      frame.code += key
      frame.last = event.timeStamp

      // Printable POS shortcuts retain priority until there is evidence of a burst.
      const shortcut = /^[su+=_-]$/i.test(key) &&
        (!frame.original || (key.toLowerCase() === 's' && target?.inputMode === 'decimal'))
      if (shortcut && frame.quickGaps && (
        (frame.code.length >= minLength && frame.quickGaps >= frame.code.length - 2) ||
        callbacks.current.isKnownBarcodePrefix?.(frame.code) || callbacks.current.isKnownBarcode?.(frame.code)
      )) {
        event.preventDefault()
        event.stopPropagation()
      }

      clearTimeout(timer)
      const current = frame
      const length = current.code.length
      timer = setTimeout(() => onQuiet(current, length), quietInterval)
    }

    // Let the browser display native text edits and move the caret immediately.
    // Stage only insertions corresponding to the observed key. React must not
    // commit scanner digits as a price/quantity or auto-add a search prefix.
    function handleInput(event) {
      if (!frame?.original || event.target !== frame.target) return
      if (event.isComposing || event.inputType !== 'insertText' || event.data !== frame.code.slice(-1)) {
        detach()
        return
      }
      frame.draft = inputSnapshot(event.target)
      event.stopPropagation()
    }

    function handleKeyUp(event) {
      if (!frame || event.target !== frame.target || event.key !== frame.code.slice(-1) ||
        frame.releasedLength === frame.code.length) return
      frame.releasedLength = frame.code.length
      const held = event.timeStamp - frame.last
      if (held <= BRIEF_KEY_PRESS_MS) frame.briefKeyUps++
      // A single held key is ordinary typing. Publish its native edit as soon
      // as the key is released, without waiting for the scanner idle fallback.
      if (frame.draft && !frame.briefKeyUps && !frame.quickGaps && held > QUICK_GAP_MS) releaseManual()
    }

    function interrupt() {
      if (frame && frame.code.length >= minLength && frame.briefKeyUps === frame.code.length &&
        (callbacks.current.isKnownBarcodePrefix?.(frame.code) || callbacks.current.isKnownBarcode?.(frame.code))) {
        restore(detach())
        callbacks.current.onIncomplete?.()
      } else {
        releaseManual(true)
      }
    }
    function handleFocusOut(event) {
      // S immediately focuses search. Keep that first raw character in case
      // the next keys reveal a scanner burst beginning with the shortcut.
      if (frame?.target === event.target && frame.code.toLowerCase() === 's' &&
        event.relatedTarget?.id === 'pos-product-search') {
        frame.shortcutSource = frame.target
        frame.sourceSelection = frame.original
        frame.target = event.relatedTarget
        frame.original = inputSnapshot(event.relatedTarget)
        frame.draft = null
        return
      }
      interrupt()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('keyup', handleKeyUp, true)
    window.addEventListener('input', handleInput, true)
    window.addEventListener('pointerdown', interrupt, true)
    window.addEventListener('focusout', handleFocusOut, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('keyup', handleKeyUp, true)
      window.removeEventListener('input', handleInput, true)
      window.removeEventListener('pointerdown', interrupt, true)
      window.removeEventListener('focusout', handleFocusOut, true)
      const current = detach()
      if (current) restore(current)
    }
  }, [enabled, minLength, maxInterval, idleDelay, editableQuantityIdleDelay, sessionKey])
}
