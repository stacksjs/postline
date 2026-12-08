import { loadStaticFragment } from '@stacksjs/stx/static-fragment-client'

export interface WorkspaceDeferredCopy {
  loading: string
  failed: string
  retry: string
}

const LOADING_ATTR = 'data-deferred-loading'
const ERROR_ATTR = 'data-deferred-error'
const RETRY_CLASS = 'workspace-link-button'

function isActive(host: HTMLElement): boolean {
  if (!host.hasAttribute('active')) return false
  const value = host.getAttribute('active')
  return value !== 'false' && value !== '0'
}

function removeSibling(host: HTMLElement, attr: string): void {
  const next = host.nextElementSibling
  if (next?.hasAttribute(attr)) next.remove()
  const parent = host.parentElement
  if (!parent) return
  for (const child of Array.from(parent.children)) {
    if (child.hasAttribute(attr) && child.getAttribute(attr) === host.getAttribute('data-stx-defer-fragment'))
      child.remove()
  }
}

export function bindWorkspaceDeferredFragments(
  root: HTMLElement | null | undefined,
  copy: WorkspaceDeferredCopy,
  loader: (host: HTMLElement, signal: AbortSignal) => Promise<void> = loadStaticFragment,
): () => void {
  if (!root) return () => {}
  const doc = root.ownerDocument
  const view = doc.defaultView
  const inFlight = new Map<HTMLElement, AbortController>()
  const failed = new WeakSet<HTMLElement>()

  function clearStatus(host: HTMLElement): void {
    removeSibling(host, LOADING_ATTR)
    removeSibling(host, ERROR_ATTR)
  }

  function showLoading(host: HTMLElement): void {
    clearStatus(host)
    const key = host.getAttribute('data-stx-defer-fragment') ?? ''
    const status = doc.createElement('p')
    status.className = 'm-0 p-2 text-muted text-xs'
    status.setAttribute('role', 'status')
    status.setAttribute(LOADING_ATTR, key)
    status.textContent = copy.loading
    host.insertAdjacentElement('afterend', status)
  }

  function showError(host: HTMLElement): void {
    clearStatus(host)
    const key = host.getAttribute('data-stx-defer-fragment') ?? ''
    const box = doc.createElement('div')
    box.className = 'p-2 text-xs'
    box.setAttribute(ERROR_ATTR, key)
    const message = doc.createElement('p')
    message.className = 'm-0 text-danger'
    message.setAttribute('role', 'alert')
    message.textContent = copy.failed
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = RETRY_CLASS
    button.setAttribute('data-deferred-retry', '')
    button.textContent = copy.retry
    button.addEventListener('click', () => {
      failed.delete(host)
      host.tabIndex = -1
      host.focus({ preventScroll: true })
      void load(host)
    })
    box.append(message, button)
    host.insertAdjacentElement('afterend', box)
  }

  async function load(host: HTMLElement): Promise<void> {
    if (!host.hasAttribute('data-stx-fragment') || inFlight.has(host)) return
    const controller = new AbortController()
    inFlight.set(host, controller)
    const reveal = host.hasAttribute('data-defer-reveal')
    if (reveal) host.setAttribute('aria-busy', 'true')
    showLoading(host)
    try {
      await loader(host, controller.signal)
    }
    catch {
      if (!controller.signal.aborted) {
        if (reveal) host.removeAttribute('aria-busy')
        if (isActive(host)) {
          failed.add(host)
          showError(host)
        }
        else {
          failed.delete(host)
          clearStatus(host)
        }
      }
      return
    }
    finally {
      inFlight.delete(host)
      if (!controller.signal.aborted) {
        removeSibling(host, LOADING_ATTR)
        if (reveal) host.removeAttribute('aria-busy')
      }
    }
    if (!controller.signal.aborted) {
      failed.delete(host)
      clearStatus(host)
      host.dispatchEvent(new CustomEvent('loaded', { detail: host }))
    }
  }

  function checkHost(host: HTMLElement): void {
    if (!host.hasAttribute('data-stx-defer-fragment')) return
    if (isActive(host)) {
      if (host.hasAttribute('data-stx-fragment') && !failed.has(host)) void load(host)
    }
    else {
      failed.delete(host)
      clearStatus(host)
    }
  }

  function scan(container: ParentNode = doc): void {
    for (const host of Array.from(container.querySelectorAll<HTMLElement>('[data-stx-defer-fragment]')))
      checkHost(host)
  }

  function pruneDisconnected(): void {
    for (const [host, controller] of Array.from(inFlight.entries())) {
      if (!host.isConnected) {
        controller.abort()
        inFlight.delete(host)
      }
    }
  }

  const Observer = view?.MutationObserver ?? globalThis.MutationObserver
  const observer = new Observer((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const target = record.target as HTMLElement
        if (target?.hasAttribute?.('data-stx-defer-fragment')) checkHost(target)
      }
      else if (record.type === 'childList') {
        if (record.removedNodes.length) pruneDisconnected()
        for (const node of Array.from(record.addedNodes)) {
          const element = node as HTMLElement
          if (element?.hasAttribute?.('data-stx-defer-fragment')) checkHost(element)
          if (typeof element?.querySelectorAll === 'function') scan(element)
        }
      }
    }
  })

  const target = doc.body ?? root
  observer.observe(target, { attributes: true, attributeFilter: ['active'], childList: true, subtree: true })
  const onNavigate = () => {
    pruneDisconnected()
    scan()
  }
  view?.addEventListener('stx:navigate', onNavigate)
  scan()

  return () => {
    observer.disconnect()
    view?.removeEventListener('stx:navigate', onNavigate)
    for (const controller of inFlight.values()) controller.abort()
    inFlight.clear()
  }
}
