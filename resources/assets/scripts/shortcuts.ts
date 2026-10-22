/**
 * Jump to a section with the platform's own modifier and a number.
 *
 * The sidebar has shown `1`–`9` beside its links since it was built, and
 * nothing anywhere listened for them — ten advertised shortcuts that did
 * nothing. This is the listener, and it also makes the badges honest by only
 * showing them while the modifier that drives them is held.
 *
 * Cmd on a Mac, Ctrl everywhere else, because that is where the hand already
 * goes: Cmd+1…9 switches tabs in Safari, Chrome and Firefox, channels in
 * Slack, servers in Discord, editor groups in VS Code. Ctrl+number on macOS is
 * the worse choice of the two — almost nothing uses it, and Mission Control
 * takes Ctrl+1…4 for switching desktops at the system level, where a web page
 * never gets to see the key at all.
 *
 * Settings is `,` rather than a tenth digit. It used to print `0`, which Blog
 * already had, so one of the two was never going to work — and Cmd+, is the
 * preferences chord in every Mac application.
 */

const REVEAL_ATTRIBUTE = 'data-mod-held'

/** The digit row plus comma, by physical key, so a non-US layout still works. */
function shortcutFor(event: KeyboardEvent): string | null {
  if (event.altKey || event.shiftKey) return null
  if (event.code === 'Comma') return ','
  const digit = event.code.match(/^Digit([0-9])$/)
  return digit ? digit[1] : null
}

function setupShortcuts(): void {
  const root = document.documentElement
  const held = (event: KeyboardEvent | MouseEvent): boolean => event.metaKey || event.ctrlKey

  const reveal = (on: boolean): void => {
    if (on) root.setAttribute(REVEAL_ATTRIBUTE, '')
    else root.removeAttribute(REVEAL_ATTRIBUTE)
  }

  document.addEventListener('keydown', (event) => {
    reveal(held(event))
    if (!held(event)) return

    const key = shortcutFor(event)
    if (!key) return

    const link = document.querySelector<HTMLAnchorElement>(`[data-nav-shortcut="${key}"]`)
    if (!link) return

    // The badges stay up: the modifier is still down, and someone who has just
    // jumped to one section is the most likely person to jump to another
    // without letting go. Releasing it is what hides them.
    //
    // Clicking the anchor rather than assigning `location` keeps the stx
    // router's client-side navigation, same as a pointer would.
    event.preventDefault()
    link.click()
  })

  document.addEventListener('keyup', (event) => {
    // Releasing the modifier itself still reports it as down on its own keyup,
    // so testing the flags alone leaves the badges showing for good.
    if (event.key === 'Meta' || event.key === 'Control' || !held(event)) reveal(false)
  })

  // A modifier released while the window is in the background never produces a
  // keyup here, which would leave the badges showing for good.
  window.addEventListener('blur', () => reveal(false))
  document.addEventListener('visibilitychange', () => reveal(false))
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupShortcuts)
else setupShortcuts()

export { setupShortcuts, shortcutFor }
