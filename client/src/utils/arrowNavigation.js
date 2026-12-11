export function arrowStep(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
      event.shiftKey || event.nativeEvent?.isComposing) return 0
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') return 1
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') return -1
  return 0
}

export function nextIndex(current, step, length) {
  if (current < 0) return step > 0 ? 0 : length - 1
  return (current + step + length) % length
}

export function popupControls(root) {
  return [...root.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled, input[type="hidden"]') &&
      !el.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') &&
      (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true })))
}

export function navigatePopup(event) {
  const step = arrowStep(event)
  if (!step) return
  const target = event.target
  if (target.closest('select, textarea, [contenteditable="true"], [role="combobox"]')) return
  if (target.matches('input') && !target.matches('[type="checkbox"], [type="button"], [type="submit"]')) {
    // Preserve caret movement and native numeric, radio and date controls.
    if (!['text', 'search', 'email', 'tel', 'url', 'password'].includes(target.type) ||
        event.key === 'ArrowLeft' || event.key === 'ArrowRight') return
  }
  const controls = popupControls(event.currentTarget)
  const choices = controls.filter(el => !el.hasAttribute('data-dialog-dismiss'))
  const options = choices.length ? choices : controls
  if (!options.length) return
  event.preventDefault()
  event.stopPropagation()
  options[nextIndex(options.indexOf(target), step, options.length)].focus()
}

// Used only by dashboard forms. The native picker owns its own open menu.
export function navigateSelect(event) {
  const select = event.target
  if (!select.matches('select') || select.multiple) return
  const step = arrowStep(event)
  if (!step) return
  const options = [...select.options].filter(option => !option.matches(':disabled') && !option.hidden)
  if (!options.length) return
  event.preventDefault()
  const current = options.indexOf(select.selectedOptions[0])
  select.selectedIndex = options[nextIndex(current, step, options.length)].index
  select.dispatchEvent(new Event('change', { bubbles: true }))
}
