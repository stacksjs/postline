/**
 * Fresh-open splash screen intro (Option A — Signal Vermilion, Polymarket-style
 * 3-phase transition) with background warm-up prefetching.
 *
 * Sequence:
 *   1. Full-bleed Signal Vermilion (#f0441e) lockup (`[Mark] Postline`) holds
 *      while critical startup tasks (fonts, workspace bootstrap, active editor)
 *      and background route/API prefetches run in parallel.
 *   2. `Postline` wordmark smoothly slides & fades behind the white mark while
 *      the mark glides into exact horizontal center (`tuck` -> `mark`).
 *   3. Canvas dissolves smoothly into the already-hydrated workspace (`exit`).
 */

export const SPLASH_STORAGE_KEY = 'postline.splash.seen'
export const SPLASH_MIN_HOLD_MS = 740
export const SPLASH_MAX_HOLD_MS = 1450
const SPLASH_TUCK_MS = 240
const SPLASH_MARK_MS = 240
const SPLASH_EXIT_MS = 300
const SPLASH_FAILSAFE_MS = 2800

export interface SplashDecisionInput {
  seen: boolean
  forced: boolean
  reducedMotion: boolean
  webdriver: boolean
  nativeIos?: boolean
}

export interface SplashWarmupOptions {
  /** Critical startup work awaited (bounded by maxHoldMs) before starting exit transition. */
  critical?: () => Promise<unknown>
  /** Non-blocking background prefetch started immediately in parallel. */
  background?: () => void
  minHoldMs?: number
  maxHoldMs?: number
}

export function isNativeIosSplash(
  ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
  hasCraft = typeof window !== 'undefined' && Boolean((window as Window & { craft?: unknown }).craft),
): boolean {
  return hasCraft && /(?:iPhone|iPad|iPod)/i.test(ua)
}

export function shouldPlayFreshSplash(input: SplashDecisionInput): boolean {
  if (input.reducedMotion) return false
  if (input.forced) return true
  if (input.webdriver || input.nativeIos) return false
  return !input.seen
}

export function shouldRunSplashWarmup(input: SplashDecisionInput): boolean {
  if (input.forced) return true
  if (input.webdriver) return false
  return !input.seen
}

/**
 * Wait until BOTH `minHoldMs` and `critical()` complete, capped at `maxHoldMs`.
 * Always resolves cleanly even if `critical()` rejects.
 */
export async function awaitSplashReady(options: {
  critical?: () => Promise<unknown>
  minHoldMs?: number
  maxHoldMs?: number
} = {}): Promise<void> {
  const minHold = options.minHoldMs ?? SPLASH_MIN_HOLD_MS
  const maxHold = Math.max(minHold, options.maxHoldMs ?? SPLASH_MAX_HOLD_MS)

  const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
  const criticalTask = options.critical
    ? Promise.resolve().then(() => options.critical!()).catch(() => {})
    : Promise.resolve()

  await Promise.race([
    Promise.all([delay(minHold), criticalTask]),
    delay(maxHold),
  ])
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
  const nativeIos = isNativeIosSplash()
  return { seen, forced, reducedMotion, webdriver, nativeIos }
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

function defaultFontsReady(): Promise<unknown> {
  try {
    return document.fonts?.ready ?? Promise.resolve()
  }
  catch {
    return Promise.resolve()
  }
}

let started = false

export function runFreshSplash(options: SplashWarmupOptions = {}): void {
  if (started || typeof document === 'undefined') return
  started = true

  const input = readBrowserSplashInput()
  const premarked = document.documentElement.dataset.postlineSplash === '1'
  const showOverlay = !input.reducedMotion && (premarked || shouldPlayFreshSplash(input))
  const runWarmup = showOverlay || shouldRunSplashWarmup(input)

  if (!runWarmup) {
    clearPrepaintCurtain()
    return
  }

  markSplashSeen()

  const criticalPromise = Promise.allSettled([
    defaultFontsReady(),
    options.critical ? Promise.resolve().then(() => options.critical!()) : Promise.resolve(),
  ])
  if (options.background) {
    try {
      options.background()
    }
    catch {}
  }

  if (!showOverlay) {
    clearPrepaintCurtain()
    return
  }

  const mount = () => {
    if (document.getElementById('postline-splash')) {
      clearPrepaintCurtain()
      return
    }

    const overlay = document.createElement('div')
    overlay.id = 'postline-splash'
    overlay.className = 'pl-splash'
    overlay.dataset.phase = 'enter'
    overlay.setAttribute('aria-hidden', 'true')
    overlay.dataset.postlineSplashOverlay = 'true'

    const lockup = document.createElement('div')
    lockup.className = 'pl-splash-lockup'

    const mark = document.createElement('span')
    mark.className = 'pl-splash-mark'

    const wordMask = document.createElement('span')
    wordMask.className = 'pl-splash-word-mask'

    const wordmark = document.createElement('span')
    wordmark.className = 'pl-splash-wordmark'
    wordmark.textContent = 'Postline'

    wordMask.appendChild(wordmark)
    lockup.append(mark, wordMask)
    overlay.appendChild(lockup)
    document.body.appendChild(overlay)
    clearPrepaintCurtain()

    // Measure exact horizontal travel so the mark lands dead-center on every
    // viewport width and font size once `Postline` tucks away behind it.
    const measureCenter = () => {
      const centerX = Math.max(0, (lockup.offsetWidth - mark.offsetWidth) / 2)
      if (centerX > 0) {
        lockup.style.setProperty('--pl-center-x', `${centerX.toFixed(1)}px`)
        lockup.style.setProperty('--pl-mid-x', `${(centerX * 0.58).toFixed(1)}px`)
      }
    }
    measureCenter()
    void defaultFontsReady().then(measureCenter)

    const timers: number[] = []
    let finished = false
    let leaving = false

    const schedule = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms))
    }

    const cleanup = () => {
      if (finished) return
      finished = true
      while (timers.length) window.clearTimeout(timers.pop())
      window.removeEventListener('keydown', onKeydown)
      overlay.remove()
    }

    const fadeOut = () => {
      if (finished) return
      leaving = true
      overlay.dataset.phase = 'exit'
      overlay.addEventListener('transitionend', (event) => {
        if (event.target === overlay) cleanup()
      }, { once: true })
      schedule(cleanup, SPLASH_EXIT_MS + 60)
    }

    const beginExitSequence = () => {
      if (leaving || finished) return
      leaving = true
      measureCenter()
      overlay.dataset.phase = 'tuck'
      schedule(() => {
        if (finished) return
        overlay.dataset.phase = 'mark'
        schedule(fadeOut, SPLASH_MARK_MS)
      }, SPLASH_TUCK_MS)
    }

    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') fadeOut()
    }

    overlay.addEventListener('click', fadeOut, { once: true })
    window.addEventListener('keydown', onKeydown)
    schedule(cleanup, SPLASH_FAILSAFE_MS)

    // Frame 1: settle crisply into the horizontal lockup while prefetching runs.
    window.requestAnimationFrame(() => {
      if (!finished && !leaving) overlay.dataset.phase = 'lockup'
    })

    void awaitSplashReady({
      critical: () => criticalPromise,
      minHoldMs: options.minHoldMs,
      maxHoldMs: options.maxHoldMs,
    }).then(beginExitSequence)
  }

  if (document.body) mount()
  else document.addEventListener('DOMContentLoaded', mount, { once: true })
}

// Standalone pages (login) load app-splash.ts directly without view-code.ts.
// Deferring auto-start to a microtask lets view-code.ts call runFreshSplash(options)
// synchronously on import first so workspace pages attach their prefetch warm-up.
if (typeof window !== 'undefined' && typeof document !== 'undefined')
  queueMicrotask(() => runFreshSplash())
