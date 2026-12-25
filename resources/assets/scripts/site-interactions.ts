import { bootTheme } from '../../data/theme'
import './lib/site-waitlist'

bootTheme()

const marquee = document.querySelector('[data-network-marquee]')
const track = marquee?.querySelector('.marquee-track')
if (marquee && track) {
  const desktopMotion = matchMedia('(width >= 640px) and (prefers-reduced-motion: no-preference)')
  let observer: IntersectionObserver | undefined
  const copies: Element[] = []

  const showAnimation = (visible: boolean) => {
    if (visible && copies.length === 0) {
      const networks = [...track.children]
      for (let repeat = 0; repeat < 3; repeat++) {
        for (const network of networks) {
          const copy = network.cloneNode(true) as Element
          copy.setAttribute('aria-hidden', 'true')
          copies.push(copy)
        }
      }
      track.append(...copies)
      marquee.setAttribute('data-marquee-animated', '')
    }
    marquee.toggleAttribute('data-marquee-in-view', visible)
  }

  const sync = () => {
    if (!desktopMotion.matches) {
      observer?.disconnect()
      observer = undefined
      marquee.removeAttribute('data-marquee-animated')
      marquee.removeAttribute('data-marquee-in-view')
      for (const copy of copies.splice(0)) copy.remove()
      return
    }
    if (observer || typeof IntersectionObserver === 'undefined') return
    const current = new IntersectionObserver(([entry]) => {
      if (entry && observer === current && desktopMotion.matches) showAnimation(entry.isIntersecting)
    })
    observer = current
    current.observe(marquee)
  }

  sync()
  desktopMotion.addEventListener('change', sync)
}

/**
 * The marketing header's disclosure menus (#232).
 *
 * They are `<details name="site-menu">`, so they open from a click or the
 * keyboard with no script, and opening one closes the other. What `<details>`
 * does not do on its own: close on Escape, close on a click elsewhere, and
 * close when returning to a document from the browser’s history cache.
 */
const MENUS = 'details[name="site-menu"]'

function openMenus(): HTMLDetailsElement[] {
  return [...document.querySelectorAll<HTMLDetailsElement>(`${MENUS}[open]`)]
}

function closeAll(except?: Element | null): void {
  for (const menu of openMenus()) {
    if (except && menu.contains(except)) continue
    menu.open = false
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  const [open] = openMenus()
  if (!open) return
  closeAll()
  // Focus goes back to the menu's own button, where the keyboard user was.
  open.querySelector('summary')?.focus()
})

document.addEventListener('click', (event) => {
  const target = event.target as Element | null
  // A link inside a menu takes the visitor somewhere: the menu's job is done.
  if (target?.closest(`${MENUS} a`)) closeAll()
  else closeAll(target)
})

window.addEventListener('pageshow', () => closeAll())
