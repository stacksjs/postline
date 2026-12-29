/**
 * Marketing theme boot, scroll-triggered frosted home navigation, and
 * click-to-copy helper emitted inline into the marketing `<head>` as text.
 *
 * Emitting this from `<script server>` via `{!! themeBootScript !!}` keeps
 * static marketing pages completely free of the STX client runtime while
 * preventing any flash of wrong theme before first paint.
 */

declare global {
  interface Window {
    postlineTheme?: (next: string) => void
  }
}

/**
 * Runs in the browser, never on the server. Imported by `site-interactions.ts`
 * on marketing pages and also serialized by `themeBootScript` for tests.
 */
export function bootTheme(): void {
  const modes = ['light', 'dark']
  const root = document.documentElement

  const attempt = (read: () => string | null): string => {
    try {
      return read() || ''
    }
    catch {
      return ''
    }
  }

  const requested = attempt(() => new URLSearchParams(location.search).get('theme'))
  const saved = attempt(() => localStorage.getItem('postline-marketing-theme') || localStorage.getItem('theme'))
  const system = attempt(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const theme = [requested, saved, system].find(mode => modes.includes(mode)) || 'light'

  const setAttrIfChanged = (
    element: { getAttribute?: (name: string) => string | null, setAttribute: (name: string, value: string) => void },
    name: string,
    value: string,
  ): void => {
    if (typeof element.getAttribute !== 'function' || element.getAttribute(name) !== value)
      element.setAttribute(name, value)
  }

  const syncDarkClass = (next: string): void => {
    if (!root.classList || typeof root.classList.toggle !== 'function')
      return
    const shouldBeDark = next === 'dark'
    if (typeof root.classList.contains !== 'function' || root.classList.contains('dark') !== shouldBeDark)
      root.classList.toggle('dark', shouldBeDark)
  }

  const mark = (current: string | null): void => {
    for (const button of document.querySelectorAll('.theme-toggle button[data-t]'))
      setAttrIfChanged(button, 'aria-pressed', String(button.getAttribute('data-t') === current))
  }

  const applyTheme = (next: string): void => {
    setAttrIfChanged(root, 'data-theme', next)
    syncDarkClass(next)
    const themeColor = document.querySelector('meta[name="theme-color"]')
    if (themeColor)
      setAttrIfChanged(themeColor, 'content', next === 'dark' ? '#070709' : '#e9e9ec')
    mark(next)
  }

  setAttrIfChanged(root, 'data-theme', theme)
  syncDarkClass(theme)

  window.postlineTheme = (next: string): void => {
    if (!modes.includes(next))
      return
    try {
      localStorage.setItem('postline-marketing-theme', next)
      localStorage.setItem('theme', next)
    }
    catch {}
    applyTheme(next)
  }

  const syncDom = (): void => {
    applyTheme(modes.includes(requested) ? requested : (root.getAttribute('data-theme') || theme))
  }

  if (modes.includes(requested) && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    // Re-apply explicit `?theme=` overrides if STX's color-mode boot script
    // resets `data-theme` on `pageshow` or `stx:color-mode`.
    const keepRequested = (): void => {
      if (root.getAttribute('data-theme') !== requested)
        applyTheme(requested)
    }
    window.addEventListener('pageshow', keepRequested)
    window.addEventListener('stx:color-mode', keepRequested)
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', syncDom, { once: true })
  else
    syncDom()

  // On the Rex-style home masthead, keep y = 0 free of top chrome and slide
  // the frosted navigation bar in once the hero scrolls past.
  const initHomeNav = (): void => {
    if (typeof IntersectionObserver === 'undefined' || typeof document.querySelector !== 'function')
      return
    const body = document.body
    const isBento = body?.getAttribute('data-home-bento') === 'true'
      || Boolean(document.querySelector('[data-home-bento="true"]'))
    if (!isBento)
      return
    const hero = document.querySelector('.home-hero')
    if (!hero)
      return

    setAttrIfChanged(root, 'data-home-nav', 'ready')
    setAttrIfChanged(root, 'data-home-nav-visible', 'false')

    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0]
      if (!entry)
        return
      setAttrIfChanged(root, 'data-home-nav-visible', entry.isIntersecting ? 'false' : 'true')
    }, { threshold: 0.08 })
    observer.observe(hero)
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initHomeNav, { once: true })
  else
    initHomeNav()

  let liveRegion: HTMLElement | null = null
  const announce = (message: string): void => {
    if (!document.body)
      return
    if (!liveRegion) {
      liveRegion = document.createElement('div')
      liveRegion.setAttribute('aria-live', 'polite')
      liveRegion.setAttribute('aria-atomic', 'true')
      liveRegion.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap'
      document.body.appendChild(liveRegion)
    }
    liveRegion.textContent = ''
    setTimeout(() => {
      if (liveRegion)
        liveRegion.textContent = message
    }, 20)
  }

  document.addEventListener('click', (event: Event) => {
    const target = event.target as HTMLElement | null
    if (!target || typeof target.closest !== 'function')
      return

    const themeBtn = target.closest('.theme-toggle button[data-t]') as HTMLElement | null
    if (themeBtn) {
      const next = themeBtn.getAttribute('data-t') || ''
      if (next && window.postlineTheme)
        window.postlineTheme(next)
      return
    }

    const trigger = target.closest('[data-copy]') as HTMLElement | null
    if (!trigger)
      return

    const text = trigger.getAttribute('data-copy') || ''
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard)
      return

    navigator.clipboard.writeText(text).then(() => {
      trigger.setAttribute('data-copied', 'true')
      announce(`Copied ${text}`)
      setTimeout(() => trigger.removeAttribute('data-copied'), 1600)
    }).catch(() => {})
  })
}

export const themeBootScript = `<script>(${bootTheme.toString()})()</script>`
