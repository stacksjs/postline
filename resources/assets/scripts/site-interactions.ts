import './lib/site-waitlist'

const marquee = document.querySelector('[data-network-marquee]')
const track = marquee?.querySelector('.marquee-track')
if (marquee && track) {
  const desktopMotion = matchMedia('(width >= 640px) and (prefers-reduced-motion: no-preference)')
  const networks = [...track.children]

  const sync = () => {
    const enabled = desktopMotion.matches
    marquee.toggleAttribute('data-marquee-animated', enabled)
    if (enabled && track.children.length === networks.length) {
      const copies = document.createDocumentFragment()
      for (let repeat = 0; repeat < 3; repeat++) {
        for (const network of networks) {
          const copy = network.cloneNode(true) as Element
          copy.setAttribute('aria-hidden', 'true')
          copies.append(copy)
        }
      }
      track.append(copies)
    }
    if (!enabled) {
      for (const copy of [...track.children].slice(networks.length)) copy.remove()
    }
  }

  sync()
  desktopMotion.addEventListener('change', sync)
}

// Document navigation does not update the current-page semantics of a link.
const currentPath = location.pathname.replace(/\/$/, '')
for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-marketing-link][href]')) {
  const target = new URL(link.href)
  if (target.origin === location.origin && target.pathname.replace(/\/$/, '') === currentPath)
    link.setAttribute('aria-current', 'page')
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
