import { afterEach, describe, expect, test } from 'bun:test'
import {
  awaitSplashReady,
  isNativeIosSplash,
  shouldPlayFreshSplash,
  shouldRunSplashWarmup,
} from '../../resources/assets/scripts/app-splash'
import {
  clearPrefetchedJson,
  consumePrefetchedJson,
  prefetchWorkspaceJson,
  shouldBackgroundPrefetch,
} from '../../resources/functions/splash-prefetch'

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

  test('avoids double splash on native Craft iOS while still running background warmup', () => {
    expect(isNativeIosSplash('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', true)).toBe(true)
    expect(isNativeIosSplash('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true)).toBe(false)
    expect(isNativeIosSplash('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', false)).toBe(false)

    const iosFresh = { seen: false, forced: false, reducedMotion: false, webdriver: false, nativeIos: true }
    expect(shouldPlayFreshSplash(iosFresh)).toBe(false)
    expect(shouldRunSplashWarmup(iosFresh)).toBe(true)
    expect(shouldRunSplashWarmup({ seen: false, forced: false, reducedMotion: true, webdriver: false })).toBe(true)
    expect(shouldRunSplashWarmup({ seen: false, forced: false, reducedMotion: false, webdriver: true })).toBe(false)
  })
})

describe('Splash adaptive warmup & background prefetch cache', () => {
  afterEach(() => {
    clearPrefetchedJson()
  })

  test('awaitSplashReady waits for both minHold and critical work, bounded by maxHold', async () => {
    let criticalDone = false
    const startFast = Date.now()
    await awaitSplashReady({
      minHoldMs: 30,
      maxHoldMs: 120,
      critical: async () => {
        await Bun.sleep(5)
        criticalDone = true
      },
    })
    expect(criticalDone).toBe(true)
    expect(Date.now() - startFast).toBeGreaterThanOrEqual(25)

    // Slow critical task must never stall past maxHoldMs
    const startSlow = Date.now()
    await awaitSplashReady({
      minHoldMs: 20,
      maxHoldMs: 60,
      critical: () => Bun.sleep(400),
    })
    expect(Date.now() - startSlow).toBeLessThan(200)
  })

  test('shouldBackgroundPrefetch respects Data Saver and 2G connections', () => {
    expect(shouldBackgroundPrefetch({ saveData: false, effectiveType: '4g' })).toBe(true)
    expect(shouldBackgroundPrefetch({ saveData: true, effectiveType: '4g' })).toBe(false)
    expect(shouldBackgroundPrefetch({ saveData: false, effectiveType: '2g' })).toBe(false)
    expect(shouldBackgroundPrefetch({ saveData: false, effectiveType: 'slow-2g' })).toBe(false)
  })

  test('prefetchWorkspaceJson deduplicates in-flight calls, consumes once, honors TTL, and ignores errors', async () => {
    let calls = 0
    let clock = 1000
    const mockFetch = (async () => {
      calls++
      await Bun.sleep(10)
      return Response.json({ ok: true, data: { items: [{ id: 1 }] } })
    }) as unknown as typeof fetch

    const p1 = prefetchWorkspaceJson('/api/postline/blog', mockFetch, () => clock)
    const p2 = prefetchWorkspaceJson('/api/postline/blog', mockFetch, () => clock)
    expect(calls).toBe(1)

    // Consuming while in-flight joins the same request and clears the slot afterwards
    const consumed = await consumePrefetchedJson<{ items: { id: number }[] }>('/api/postline/blog', 20_000, () => clock)
    await Promise.all([p1, p2])
    expect(consumed).toEqual({ items: [{ id: 1 }] })
    expect(await consumePrefetchedJson('/api/postline/blog', 20_000, () => clock)).toBeNull()

    // Expired entries are ignored
    await prefetchWorkspaceJson('/api/postline/blog', mockFetch, () => clock)
    clock += 25_000
    expect(await consumePrefetchedJson('/api/postline/blog', 20_000, () => clock)).toBeNull()

    // Failed responses are never cached
    const failFetch = (async () => Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 })) as unknown as typeof fetch
    await prefetchWorkspaceJson('/api/postline/queue', failFetch, () => clock)
    expect(await consumePrefetchedJson('/api/postline/queue', 20_000, () => clock)).toBeNull()

    // clearPrefetchedJson drops cached entries after writes
    await prefetchWorkspaceJson('/api/postline/blog', mockFetch, () => clock)
    clearPrefetchedJson()
    expect(await consumePrefetchedJson('/api/postline/blog', 20_000, () => clock)).toBeNull()
  })
})
