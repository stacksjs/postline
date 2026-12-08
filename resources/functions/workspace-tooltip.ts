const TOOLTIP_ID = 'postline-tooltip'

function hasDescribedBy(element: HTMLElement): boolean {
  return (element.getAttribute('aria-describedby') ?? '').split(/\s+/).includes(TOOLTIP_ID)
}

function updateDescribedBy(element: HTMLElement, add: boolean): void {
  const tokens = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  const filtered = tokens.filter(token => token !== TOOLTIP_ID)
  if (add) filtered.push(TOOLTIP_ID)
  if (filtered.length) element.setAttribute('aria-describedby', filtered.join(' '))
  else element.removeAttribute('aria-describedby')
}

function positionTooltip(trigger: HTMLElement, panel: HTMLElement): void {
  const rect = trigger.getBoundingClientRect()
  const tip = panel.getBoundingClientRect()
  const gap = 8
  const margin = 8
  const position = trigger.getAttribute('data-tooltip-position') || 'bottom'
  const view = trigger.ownerDocument.defaultView
  const vw = view?.innerWidth ?? 1024
  const vh = view?.innerHeight ?? 768

  let top = rect.bottom + gap
  let left = rect.left + (rect.width - tip.width) / 2

  if (position === 'top' || (position === 'bottom' && top + tip.height + margin > vh && rect.top - gap - tip.height >= margin))
    top = rect.top - tip.height - gap
  else if (position === 'left') {
    top = rect.top + (rect.height - tip.height) / 2
    left = rect.left - tip.width - gap
  }
  else if (position === 'right') {
    top = rect.top + (rect.height - tip.height) / 2
    left = rect.right + gap
  }

  left = Math.max(margin, Math.min(left, vw - tip.width - margin))
  top = Math.max(margin, Math.min(top, vh - tip.height - margin))
  panel.style.left = `${Math.round(left)}px`
  panel.style.top = `${Math.round(top)}px`
}

function tooltipText(trigger: HTMLElement): string {
  return (trigger.getAttribute('data-tooltip') ?? '').trim() || (trigger.getAttribute('aria-label') ?? '').trim()
}

export function bindWorkspaceTooltips(panel: HTMLElement | null | undefined): () => void {
  if (!panel) return () => {}
  const doc = panel.ownerDocument
  const view = doc.defaultView
  let activeTrigger: HTMLElement | null = null
  let addedDescribedBy = false
  let observer: MutationObserver | undefined

  function hide(): void {
    observer?.disconnect()
    observer = undefined
    if (activeTrigger) {
      if (addedDescribedBy) updateDescribedBy(activeTrigger, false)
      addedDescribedBy = false
      activeTrigger = null
    }
    if (typeof panel!.hidePopover === 'function') {
      try { panel!.hidePopover() }
      catch {}
    }
    panel!.hidden = true
  }

  function show(trigger: HTMLElement): void {
    if (trigger.matches(':disabled, [aria-disabled="true"]')) {
      if (activeTrigger === trigger) hide()
      return
    }
    const text = tooltipText(trigger)
    if (!text) {
      if (activeTrigger === trigger) hide()
      return
    }
    if (activeTrigger && activeTrigger !== trigger) {
      observer?.disconnect()
      if (addedDescribedBy) updateDescribedBy(activeTrigger, false)
      addedDescribedBy = false
    }
    activeTrigger = trigger
    panel!.textContent = text
    if (!hasDescribedBy(trigger)) {
      updateDescribedBy(trigger, true)
      addedDescribedBy = true
    }
    panel!.hidden = false
    if (typeof panel!.showPopover === 'function') {
      try { panel!.showPopover() }
      catch {}
    }
    positionTooltip(trigger, panel!)
    observer?.disconnect()
    observer = new MutationObserver(() => {
      if (activeTrigger !== trigger) return
      const updated = tooltipText(trigger)
      if (!updated || trigger.matches(':disabled, [aria-disabled="true"]')) {
        hide()
        return
      }
      panel!.textContent = updated
      positionTooltip(trigger, panel!)
    })
    observer.observe(trigger, { attributes: true, attributeFilter: ['data-tooltip', 'aria-label', 'disabled', 'aria-disabled'] })
  }

  function findTrigger(target: EventTarget | null): HTMLElement | null {
    if (!target || typeof (target as Element).closest !== 'function') return null
    return (target as Element).closest<HTMLElement>('[data-tooltip]')
  }

  function onFocusIn(event: FocusEvent): void {
    const trigger = findTrigger(event.target)
    if (trigger) show(trigger)
    else if (activeTrigger) hide()
  }

  function onFocusOut(event: FocusEvent): void {
    if (!activeTrigger) return
    const next = findTrigger(event.relatedTarget)
    if (next !== activeTrigger) hide()
  }

  function onPointerOver(event: PointerEvent): void {
    if (event.pointerType === 'touch') return
    const trigger = findTrigger(event.target)
    if (trigger) show(trigger)
  }

  function onPointerOut(event: PointerEvent): void {
    if (!activeTrigger) return
    const trigger = findTrigger(event.target)
    if (trigger !== activeTrigger) return
    if (event.relatedTarget instanceof Node && activeTrigger.contains(event.relatedTarget)) return
    if (doc.activeElement === activeTrigger) return
    hide()
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !activeTrigger || panel!.hidden) return
    event.preventDefault()
    event.stopPropagation()
    hide()
  }

  function onScroll(): void {
    if (!activeTrigger || panel!.hidden) return
    if (!activeTrigger.isConnected) {
      hide()
      return
    }
    if (doc.activeElement === activeTrigger) {
      const rect = activeTrigger.getBoundingClientRect()
      const vw = view?.innerWidth ?? 1024
      const vh = view?.innerHeight ?? 768
      if (rect.width === 0 && rect.height === 0) {
        hide()
        return
      }
      if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
        hide()
        return
      }
      positionTooltip(activeTrigger, panel!)
      return
    }
    hide()
  }

  function onDismiss(): void {
    if (activeTrigger) hide()
  }

  doc.addEventListener('focusin', onFocusIn)
  doc.addEventListener('focusout', onFocusOut)
  doc.addEventListener('pointerover', onPointerOver)
  doc.addEventListener('pointerout', onPointerOut)
  doc.addEventListener('keydown', onKeyDown, true)
  doc.addEventListener('click', onDismiss)
  doc.addEventListener('scroll', onScroll, true)
  view?.addEventListener('stx:navigate', onDismiss)

  return () => {
    hide()
    doc.removeEventListener('focusin', onFocusIn)
    doc.removeEventListener('focusout', onFocusOut)
    doc.removeEventListener('pointerover', onPointerOver)
    doc.removeEventListener('pointerout', onPointerOut)
    doc.removeEventListener('keydown', onKeyDown, true)
    doc.removeEventListener('click', onDismiss)
    doc.removeEventListener('scroll', onScroll, true)
    view?.removeEventListener('stx:navigate', onDismiss)
  }
}
