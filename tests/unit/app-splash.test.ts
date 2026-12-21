import { describe, expect, test } from 'bun:test'
import { shouldPlayFreshSplash } from '../../resources/assets/scripts/app-splash'

describe('Postline fresh-open splash intro gating', () => {
  test('plays on a fresh open when reduced motion and webdriver are off', () => {
    expect(shouldPlayFreshSplash({ seen: false, forced: false, reducedMotion: false, webdriver: false })).toBe(true)
  })

  test('skips after already played in the current session', () => {
    expect(shouldPlayFreshSplash({ seen: true, forced: false, reducedMotion: false, webdriver: false })).toBe(false)
  })

  test('skips under reduced motion even if explicitly forced', () => {
    expect(shouldPlayFreshSplash({ seen: false, forced: false, reducedMotion: true, webdriver: false })).toBe(false)
    expect(shouldPlayFreshSplash({ seen: false, forced: true, reducedMotion: true, webdriver: false })).toBe(false)
  })

  test('skips by default under webdriver, unless explicitly forced via ?splash=1', () => {
    expect(shouldPlayFreshSplash({ seen: false, forced: false, reducedMotion: false, webdriver: true })).toBe(false)
    expect(shouldPlayFreshSplash({ seen: true, forced: true, reducedMotion: false, webdriver: true })).toBe(true)
  })
})
