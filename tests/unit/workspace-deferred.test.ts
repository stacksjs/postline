import { describe, expect, test } from 'bun:test'
import { bindWorkspaceDeferredFragments } from '../../resources/functions/workspace-deferred'

interface FakeNode {
  tagName: string
  className: string
  textContent: string
  type: string
  tabIndex: number
  attrs: Map<string, string>
  children: FakeNode[]
  parentElement: FakeNode | null
  ownerDocument: any
  focused: boolean
  listeners: Map<string, Array<(event: any) => void>>
  nextElementSibling: FakeNode | null
  hasAttribute: (name: string) => boolean
  getAttribute: (name: string) => string | null
  setAttribute: (name: string, value: string) => void
  removeAttribute: (name: string) => void
  append: (...nodes: FakeNode[]) => void
  remove: () => void
  focus: () => void
  addEventListener: (type: string, fn: (event: any) => void) => void
  dispatchEvent: (event: any) => boolean
  insertAdjacentElement: (pos: string, el: FakeNode) => void
  querySelectorAll: (selector: string) => FakeNode[]
}

function makeElement(tagName: string, doc: any): FakeNode {
  const el: FakeNode = {
    tagName: tagName.toUpperCase(),
    className: '',
    textContent: '',
    type: '',
    tabIndex: 0,
    attrs: new Map(),
    children: [],
    parentElement: null,
    ownerDocument: doc,
    focused: false,
    listeners: new Map(),
    get nextElementSibling() {
      if (!el.parentElement) return null
      const idx = el.parentElement.children.indexOf(el)
      return idx >= 0 ? (el.parentElement.children[idx + 1] ?? null) : null
    },
    hasAttribute: name => el.attrs.has(name),
    getAttribute: name => el.attrs.get(name) ?? null,
    setAttribute: (name, value) => { el.attrs.set(name, value) },
    removeAttribute: (name) => { el.attrs.delete(name) },
    append(...nodes) {
      for (const node of nodes) {
        node.parentElement = el
        el.children.push(node)
      }
    },
    remove() {
      if (!el.parentElement) return
      const idx = el.parentElement.children.indexOf(el)
      if (idx >= 0) el.parentElement.children.splice(idx, 1)
      el.parentElement = null
    },
    focus() { el.focused = true },
    addEventListener(type, fn) {
      const list = el.listeners.get(type) ?? []
      list.push(fn)
      el.listeners.set(type, list)
    },
    dispatchEvent(event) {
      for (const fn of el.listeners.get(event.type) ?? []) fn(event)
      return true
    },
    insertAdjacentElement(pos, target) {
      if (pos !== 'afterend' || !el.parentElement) return
      target.parentElement = el.parentElement
      const idx = el.parentElement.children.indexOf(el)
      el.parentElement.children.splice(idx + 1, 0, target)
    },
    querySelectorAll(selector) {
      const result: FakeNode[] = []
      const attr = selector.slice(1, -1)
      const walk = (node: FakeNode) => {
        for (const child of node.children) {
          if (child.hasAttribute(attr)) result.push(child)
          walk(child)
        }
      }
      walk(el)
      return result
    },
  }
  return el
}

function makeDoc() {
  let moCallback: ((records: any[]) => void) | undefined
  const doc: any = {
    body: null as any,
    defaultView: {
      addEventListener() {},
      removeEventListener() {},
      MutationObserver: class {
        constructor(cb: (records: any[]) => void) { moCallback = cb }
        observe() {}
        disconnect() {}
      },
    },
    createElement(tag: string) {
      return makeElement(tag, doc)
    },
    querySelectorAll(selector: string) {
      return doc.body.querySelectorAll(selector)
    },
  }
  doc.body = makeElement('body', doc)
  return { doc, notify: (records: any[]) => moCallback?.(records) }
}

describe('shared workspace deferred fragments', () => {
  const copy = { loading: 'Loading…', failed: 'Could not load this section.', retry: 'Try again' }

  test('loads an active fragment, manages aria-busy on revealAfterLoad, and emits loaded', async () => {
    const { doc } = makeDoc()
    const wrapper = makeElement('div', doc)
    const host = makeElement('div', doc)
    host.setAttribute('data-stx-defer-fragment', 'composer-preview')
    host.setAttribute('data-stx-fragment', 'request:composer-preview')
    host.setAttribute('data-defer-reveal', 'true')
    host.setAttribute('active', 'true')
    wrapper.append(host)
    doc.body.append(wrapper)

    let sawBusy = false
    let loadedDetail: unknown
    host.addEventListener('loaded', (event) => { loadedDetail = event.detail })

    const unbind = bindWorkspaceDeferredFragments(doc.body, copy, async (target) => {
      sawBusy = target.getAttribute('aria-busy') === 'true'
      target.removeAttribute('data-stx-fragment')
    })

    await Promise.resolve()
    await Promise.resolve()

    expect(sawBusy).toBe(true)
    expect(host.hasAttribute('aria-busy')).toBe(false)
    expect(loadedDetail).toBe(host)
    expect(wrapper.children.length).toBe(1)
    unbind()
  })

  test('renders retry control as sibling on failure and retries with focus on host', async () => {
    const { doc } = makeDoc()
    const wrapper = makeElement('div', doc)
    const host = makeElement('div', doc)
    host.setAttribute('data-stx-defer-fragment', 'queue-posting-slots')
    host.setAttribute('data-stx-fragment', 'request:queue-posting-slots')
    host.setAttribute('active', 'true')
    wrapper.append(host)
    doc.body.append(wrapper)

    let attempts = 0
    const unbind = bindWorkspaceDeferredFragments(doc.body, copy, async (target) => {
      attempts++
      if (attempts === 1) throw new Error('network down')
      target.removeAttribute('data-stx-fragment')
    })

    await Promise.resolve()
    await Promise.resolve()

    expect(attempts).toBe(1)
    const errorBox = host.nextElementSibling
    expect(errorBox?.getAttribute('data-deferred-error')).toBe('queue-posting-slots')
    const retryButton = errorBox?.children.find(child => child.hasAttribute('data-deferred-retry'))
    expect(retryButton?.textContent).toBe('Try again')

    retryButton?.dispatchEvent({ type: 'click' })
    await Promise.resolve()
    await Promise.resolve()

    expect(attempts).toBe(2)
    expect(host.focused).toBe(true)
    expect(wrapper.children.length).toBe(1)
    unbind()
  })

  test('waits for explicit retry or re-activation instead of auto-retrying on redundant active mutations', async () => {
    const { doc, notify } = makeDoc()
    const wrapper = makeElement('div', doc)
    const host = makeElement('div', doc)
    host.setAttribute('data-stx-defer-fragment', 'inbox-conversation')
    host.setAttribute('data-stx-fragment', 'request:inbox-conversation')
    host.setAttribute('active', '')
    wrapper.append(host)
    doc.body.append(wrapper)

    let attempts = 0
    const unbind = bindWorkspaceDeferredFragments(doc.body, copy, async (target) => {
      attempts++
      if (attempts === 1) throw new Error('503')
      target.removeAttribute('data-stx-fragment')
    })

    await Promise.resolve()
    await Promise.resolve()

    expect(attempts).toBe(1)
    expect(host.nextElementSibling?.getAttribute('data-deferred-error')).toBe('inbox-conversation')

    // Redundant active re-writes while already active must keep the retry UI visible.
    host.setAttribute('active', '')
    notify([{ type: 'attributes', target: host }])
    await Promise.resolve()
    await Promise.resolve()

    expect(attempts).toBe(1)
    expect(host.nextElementSibling?.getAttribute('data-deferred-error')).toBe('inbox-conversation')

    // Closing and reopening clears the failure state and retries cleanly.
    host.removeAttribute('active')
    notify([{ type: 'attributes', target: host }])
    expect(host.nextElementSibling).toBeNull()

    host.setAttribute('active', '')
    notify([{ type: 'attributes', target: host }])
    await Promise.resolve()
    await Promise.resolve()

    expect(attempts).toBe(2)
    expect(host.hasAttribute('data-stx-fragment')).toBe(false)
    unbind()
  })
})
