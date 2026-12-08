import { describe, expect, test } from 'bun:test'
import { bindWorkspaceTooltips } from '../../resources/functions/workspace-tooltip'

function makeHost() {
  const listeners = new Map<string, Set<(...args: any[]) => void>>()
  const attrs = new Map<string, string>()
  let popoverShown = false
  const panel = {
    hidden: true,
    textContent: '',
    style: { left: '', top: '' },
    showPopover() { popoverShown = true },
    hidePopover() { popoverShown = false },
    getBoundingClientRect: () => ({ width: 120, height: 32, top: 0, left: 0, bottom: 32, right: 120 }),
    ownerDocument: null as any,
  }
  const doc = {
    activeElement: null as any,
    defaultView: {
      innerWidth: 1024,
      innerHeight: 768,
      addEventListener(type: string, fn: any) {
        if (!listeners.has(`win:${type}`)) listeners.set(`win:${type}`, new Set())
        listeners.get(`win:${type}`)!.add(fn)
      },
      removeEventListener(type: string, fn: any) {
        listeners.get(`win:${type}`)?.delete(fn)
      },
    },
    addEventListener(type: string, fn: any) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener(type: string, fn: any) {
      listeners.get(type)?.delete(fn)
    },
  }
  panel.ownerDocument = doc

  const trigger = {
    isConnected: true,
    ownerDocument: doc,
    matches: (sel: string) => sel.includes('disabled') && attrs.has('disabled'),
    closest: (sel: string) => sel === '[data-tooltip]' && attrs.has('data-tooltip') ? trigger : null,
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    removeAttribute: (name: string) => attrs.delete(name),
    contains: (node: any) => node === trigger,
    getBoundingClientRect: () => ({ left: 100, top: 40, right: 132, bottom: 72, width: 32, height: 32 }),
  }

  function emit(type: string, event: any) {
    for (const fn of listeners.get(type) ?? []) fn(event)
  }

  return { panel, doc, trigger, attrs, emit, isPopoverShown: () => popoverShown }
}

describe('shared workspace tooltip', () => {
  test('shows on keyboard focus, attaches aria-describedby, and hides on Escape without blurring', () => {
    const { panel, doc, trigger, attrs, emit, isPopoverShown } = makeHost()
    const RealMO = globalThis.MutationObserver
    globalThis.MutationObserver = class {
      observe() {}
      disconnect() {}
    } as any
    try {
      attrs.set('data-tooltip', 'Collapse sidebar')
      const unbind = bindWorkspaceTooltips(panel as unknown as HTMLElement)
      doc.activeElement = trigger

      emit('focusin', { target: trigger })
      expect(panel.hidden).toBe(false)
      expect(isPopoverShown()).toBe(true)
      expect(panel.textContent).toBe('Collapse sidebar')
      expect(attrs.get('aria-describedby')).toBe('postline-tooltip')

      let prevented = false
      let stopped = false
      emit('keydown', {
        key: 'Escape',
        preventDefault() { prevented = true },
        stopPropagation() { stopped = true },
      })
      expect(prevented).toBe(true)
      expect(stopped).toBe(true)
      expect(panel.hidden).toBe(true)
      expect(isPopoverShown()).toBe(false)
      expect(attrs.has('aria-describedby')).toBe(false)
      expect(doc.activeElement).toBe(trigger)

      unbind()
    }
    finally {
      globalThis.MutationObserver = RealMO
    }
  })

  test('ignores disabled triggers and preserves existing aria-describedby ids', () => {
    const { panel, trigger, attrs, emit } = makeHost()
    const RealMO = globalThis.MutationObserver
    globalThis.MutationObserver = class {
      observe() {}
      disconnect() {}
    } as any
    try {
      attrs.set('data-tooltip', 'Back')
      attrs.set('aria-describedby', 'custom-help')
      const unbind = bindWorkspaceTooltips(panel as unknown as HTMLElement)

      emit('focusin', { target: trigger })
      expect(attrs.get('aria-describedby')).toBe('custom-help postline-tooltip')

      emit('focusout', { relatedTarget: null })
      expect(attrs.get('aria-describedby')).toBe('custom-help')
      expect(panel.hidden).toBe(true)

      attrs.set('disabled', '')
      emit('focusin', { target: trigger })
      expect(panel.hidden).toBe(true)
      expect(attrs.get('aria-describedby')).toBe('custom-help')

      unbind()
    }
    finally {
      globalThis.MutationObserver = RealMO
    }
  })

  test('preserves static aria-describedby="postline-tooltip" after dismissing', () => {
    const { panel, trigger, attrs, emit } = makeHost()
    const RealMO = globalThis.MutationObserver
    globalThis.MutationObserver = class {
      observe() {}
      disconnect() {}
    } as any
    try {
      attrs.set('data-tooltip', 'Clear form')
      attrs.set('aria-describedby', 'postline-tooltip')
      const unbind = bindWorkspaceTooltips(panel as unknown as HTMLElement)

      emit('focusin', { target: trigger })
      expect(panel.hidden).toBe(false)
      expect(panel.textContent).toBe('Clear form')
      expect(attrs.get('aria-describedby')).toBe('postline-tooltip')

      emit('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} })
      expect(panel.hidden).toBe(true)
      expect(attrs.get('aria-describedby')).toBe('postline-tooltip')

      unbind()
    }
    finally {
      globalThis.MutationObserver = RealMO
    }
  })

  test('falls back to aria-label when data-tooltip is empty and tracks live aria-label changes', () => {
    const { panel, trigger, attrs, emit } = makeHost()
    let observerCallback: (() => void) | undefined
    const RealMO = globalThis.MutationObserver
    globalThis.MutationObserver = class {
      constructor(cb: () => void) { observerCallback = cb }
      observe() {}
      disconnect() {}
    } as any
    try {
      attrs.set('data-tooltip', '')
      attrs.set('aria-label', 'Schedule post for May 14')
      const unbind = bindWorkspaceTooltips(panel as unknown as HTMLElement)

      emit('focusin', { target: trigger })
      expect(panel.hidden).toBe(false)
      expect(panel.textContent).toBe('Schedule post for May 14')

      attrs.set('aria-label', 'Schedule post for May 15')
      observerCallback?.()
      expect(panel.textContent).toBe('Schedule post for May 15')

      unbind()
    }
    finally {
      globalThis.MutationObserver = RealMO
    }
  })

  test('repositions instead of hiding when scroll brings a focused trigger into view', () => {
    const { panel, doc, trigger, attrs, emit } = makeHost()
    const RealMO = globalThis.MutationObserver
    globalThis.MutationObserver = class {
      observe() {}
      disconnect() {}
    } as any
    try {
      let top = 40
      trigger.getBoundingClientRect = () => ({ left: 100, top, right: 132, bottom: top + 32, width: 32, height: 32 })
      attrs.set('data-tooltip', '')
      attrs.set('aria-label', 'Add a post on December 8')
      const unbind = bindWorkspaceTooltips(panel as unknown as HTMLElement)
      doc.activeElement = trigger

      emit('focusin', { target: trigger })
      expect(panel.hidden).toBe(false)
      expect(panel.style.top).toBe('80px')

      // Focusing a below-the-fold button triggers a scroll-into-view; keep the tooltip open and reposition it.
      top = 200
      emit('scroll', {})
      expect(panel.hidden).toBe(false)
      expect(panel.style.top).toBe('240px')

      // Scrolling while only hovered (not focused) dismisses the tooltip.
      doc.activeElement = null
      emit('scroll', {})
      expect(panel.hidden).toBe(true)

      unbind()
    }
    finally {
      globalThis.MutationObserver = RealMO
    }
  })
})
