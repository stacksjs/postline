/**
 * Lightweight consume-once prefetch cache warmed during the fresh-open splash
 * screen so navigating from Composer to Blog or Queue renders immediately
 * without waiting on a cold API round-trip.
 */

export const SPLASH_PREFETCH_TTL_MS = 20_000
export const SPLASH_PREFETCH_BLOG_URL = '/api/postline/blog'
export const SPLASH_PREFETCH_QUEUE_URL = '/api/postline/queue?limit=50&include_undo=1'
export const SPLASH_PREFETCH_ROUTES = ['/queue', '/writing', '/timeline', '/inbox'] as const

interface PrefetchEntry {
  at: number
  data?: unknown
  pending?: Promise<unknown | null>
}

interface NetworkInfoLike {
  saveData?: boolean
  effectiveType?: string
}

type PrefetchHost = typeof globalThis & {
  __postlineSplashPrefetch?: Map<string, PrefetchEntry>
}

function store(): Map<string, PrefetchEntry> {
  const host = globalThis as PrefetchHost
  if (!host.__postlineSplashPrefetch)
    host.__postlineSplashPrefetch = new Map()
  return host.__postlineSplashPrefetch
}

/** Respect Data Saver and 2G connections before warming secondary routes/APIs. */
export function shouldBackgroundPrefetch(connection?: NetworkInfoLike | null): boolean {
  const info = connection ?? (typeof navigator !== 'undefined'
    ? (navigator as Navigator & { connection?: NetworkInfoLike }).connection
    : undefined)
  if (!info) return true
  if (info.saveData) return false
  if (info.effectiveType === 'slow-2g' || info.effectiveType === '2g') return false
  return true
}

/**
 * Warm one authenticated workspace JSON endpoint into the short-lived cache.
 * Failures are swallowed silently and never cached so views always degrade to
 * their own fetch + error state.
 */
export function prefetchWorkspaceJson(
  url: string,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<unknown | null> {
  const cache = store()
  const existing = cache.get(url)
  if (existing?.pending) return existing.pending
  if (existing && existing.data !== undefined && now() - existing.at <= SPLASH_PREFETCH_TTL_MS)
    return Promise.resolve(existing.data)

  let request: Promise<Response>
  try {
    request = Promise.resolve(fetcher(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' }))
  }
  catch {
    return Promise.resolve(null)
  }

  const pending = request
    .then(async (response) => {
      if (!response.ok) return null
      const payload = await response.json().catch(() => null) as { ok?: boolean, data?: unknown } | null
      if (!payload || payload.ok === false || payload.data === undefined) return null
      if (cache.get(url)?.pending === pending)
        cache.set(url, { at: now(), data: payload.data })
      return payload.data
    })
    .catch(() => null)
    .then((result) => {
      const current = cache.get(url)
      if (current?.pending === pending) {
        if (result === null) cache.delete(url)
        else cache.set(url, { at: now(), data: result })
      }
      return result
    })

  cache.set(url, { at: now(), pending })
  return pending
}

/**
 * Consume a prefetched payload once (awaiting an in-flight prefetch if one is
 * already underway). Subsequent refreshes or mutations always hit the server.
 */
export async function consumePrefetchedJson<T>(
  url: string,
  maxAgeMs = SPLASH_PREFETCH_TTL_MS,
  now: () => number = Date.now,
): Promise<T | null> {
  const cache = store()
  const entry = cache.get(url)
  if (!entry) return null

  if (entry.pending) {
    const data = await entry.pending
    if (cache.get(url)?.data === data || cache.get(url)?.pending === entry.pending)
      cache.delete(url)
    return data === null ? null : data as T
  }

  cache.delete(url)
  if (entry.data === undefined || now() - entry.at > maxAgeMs)
    return null
  return entry.data as T
}

/** Drop cached prefetches after any write or workspace change so views stay fresh. */
export function clearPrefetchedJson(url?: string): void {
  const cache = store()
  if (url) cache.delete(url)
  else cache.clear()
}
