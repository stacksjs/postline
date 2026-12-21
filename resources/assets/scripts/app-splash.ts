/**
 * Fresh-open splash screen intro (Polymarket-style branded reveal).
 *
 * Plays once per cold app / browser session, skips under reduced-motion or
 * automated WebDriver runs unless `?splash=1` is explicitly requested, and
 * removes itself cleanly from the DOM once dissolved.
 */

export const SPLASH_STORAGE_KEY = 'postline.splash.seen'
const SPLASH_HOLD_MS = 980
const SPLASH_EXIT_MS = 340
const SPLASH_FAILSAFE_MS = 1800

export interface SplashDecisionInput {
  seen: boolean
  forced: boolean
  reducedMotion: boolean
  webdriver: boolean
}

export function shouldPlayFreshSplash(input: SplashDecisionInput): boolean {
  if (input.reducedMotion) return false
  if (input.forced) return true
  if (input.webdriver) return false
  return !input.seen
}

function readBrowserSplashInput(): SplashDecisionInput {
  let seen = false
  try {
    seen = window.sessionStorage?.getItem(SPLASH_STORAGE_KEY) === '1'
  }
  catch {
    seen = false
  }
  const forced = /[?&]splash=1(?:&|$)/.test(window.location.search || '')
  const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const webdriver = Boolean(navigator.webdriver)
  return { seen, forced, reducedMotion, webdriver }
}

function markSplashSeen(): void {
  try {
    window.sessionStorage?.setItem(SPLASH_STORAGE_KEY, '1')
  }
  catch {}
}

function clearPrepaintCurtain(): void {
  delete document.documentElement.dataset.postlineSplash
}

let started = false

export function runFreshSplash(): void {
  if (started || typeof document === 'undefined') return
  started = true

  const input = readBrowserSplashInput()
  const premarked = document.documentElement.dataset.postlineSplash === '1'
  if (!premarked && !shouldPlayFreshSplash(input)) {
    clearPrepaintCurtain()
    return
  }
  if (input.reducedMotion) {
    clearPrepaintCurtain()
    return
  }

  markSplashSeen()

  const mount = () => {
    if (document.getElementById('postline-splash')) {
      clearPrepaintCurtain()
      return
    }

    const overlay = document.createElement('div')
    overlay.id = 'postline-splash'
    overlay.className = 'pl-splash'
    overlay.setAttribute('aria-hidden', 'true')
    overlay.dataset.postlineSplashOverlay = 'true'

    const glow = document.createElement('div')
    glow.className = 'pl-splash-glow'

    const stage = document.createElement('div')
    stage.className = 'pl-splash-stage'

    const mark = document.createElement('span')
    mark.className = 'pl-splash-mark brand-mark'

    const wordmark = document.createElement('span')
    wordmark.className = 'pl-splash-wordmark'
    wordmark.textContent = 'Postline'

    const track = document.createElement('span')
    track.className = 'pl-splash-track'

    const bar = document.createElement('span')
    bar.className = 'pl-splash-bar'
    track.appendChild(bar)

    stage.append(mark, wordmark, track)
    overlay.append(glow, stage)
    document.body.appendChild(overlay)
    clearPrepaintCurtain()

    let finished = false
    let leaving = false
    let holdTimer = 0
    let removeTimer = 0
    let failsafeTimer = 0

    const cleanup = () => {
      if (finished) return
      finished = true
      window.clearTimeout(holdTimer)
      window.clearTimeout(removeTimer)
      window.clearTimeout(failsafeTimer)
      window.removeEventListener('keydown', onKeydown)
      overlay.remove()
    }

    const dismiss = () => {
      if (leaving || finished) return
      leaving = true
      window.clearTimeout(holdTimer)
      overlay.classList.add('is-leaving')
      overlay.addEventListener('transitionend', cleanup, { once: true })
      removeTimer = window.setTimeout(cleanup, SPLASH_EXIT_MS + 60)
    }

    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }

    overlay.addEventListener('click', dismiss, { once: true })
    window.addEventListener('keydown', onKeydown)
    holdTimer = window.setTimeout(dismiss, SPLASH_HOLD_MS)
    failsafeTimer = window.setTimeout(cleanup, SPLASH_FAILSAFE_MS)
  }

  if (document.body) mount()
  else document.addEventListener('DOMContentLoaded', mount, { once: true })
}

if (typeof window !== 'undefined' && typeof document !== 'undefined')
  runFreshSplash()
