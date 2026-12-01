import type { AuthoredPost } from '../../Support/Social/types'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceXBrowserErrors } from '../../Support/Localization/workspace'
import { xBrowserPostId } from '../../Support/Social/x-browser-write'
import { uuid } from './support'
import { pauseTwitterBrowserReads, resolveTwitterBrowserSessionByHandle, supportsLocalTwitterBrowser } from './TwitterBrowserSession'

export type XBrowserPurgeWork =
  | { token: string, operation: 'list', profile: string, handle: string, maxPosts: number }
  | { token: string, operation: 'delete', profile: string, handle: string, tweetId: string }

export type XBrowserPurgeResult =
  | { state: 'listed', posts: Array<{ id: string, text?: string, postedAt?: string }>, truncated?: boolean }
  | { state: 'deleted' | 'refused' | 'attention' | 'layout' | 'unavailable', error?: string }

interface PendingPurge {
  work: XBrowserPurgeWork
  claimed: boolean
  resolve: (outcome: XBrowserPurgeResult) => void
}

const LIST_TIMEOUT_MS = 120_000
const DELETE_TIMEOUT_MS = 45_000

function isValidResult(result: unknown): result is XBrowserPurgeResult {
  if (!result || typeof result !== 'object' || !('state' in result)) return false
  const candidate = result as Record<string, unknown>
  if (candidate.state === 'listed') {
    return Array.isArray(candidate.posts) && candidate.posts.every(post =>
      post && typeof post === 'object' && xBrowserPostId((post as { id?: unknown }).id),
    )
  }
  return candidate.state === 'deleted'
    || candidate.state === 'refused'
    || candidate.state === 'attention'
    || candidate.state === 'layout'
    || candidate.state === 'unavailable'
}

export class TwitterBrowserPurgeService {
  private pending: PendingPurge | null = null
  private readonly waiters = new Set<() => void>()

  constructor(
    private readonly listTimeoutMs = LIST_TIMEOUT_MS,
    private readonly deleteTimeoutMs = DELETE_TIMEOUT_MS,
  ) {}

  private notifyWaiters(): void {
    for (const wake of [...this.waiters]) {
      this.waiters.delete(wake)
      wake()
    }
  }

  claim(): XBrowserPurgeWork | null {
    if (!this.pending || this.pending.claimed) return null
    this.pending.claimed = true
    return this.pending.work
  }

  /**
   * Claim pending purge work immediately if available, or long-poll until work
   * arrives (instant wakeup) or `waitMs` elapses.
   */
  async waitForClaim(waitMs: number, signal?: AbortSignal): Promise<XBrowserPurgeWork | null> {
    const immediate = this.claim()
    if (immediate || waitMs <= 0 || signal?.aborted) return immediate

    const capped = Math.min(waitMs, 25_000)
    return await new Promise<XBrowserPurgeWork | null>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.waiters.delete(onWake)
        signal?.removeEventListener('abort', onAbort)
      }
      const onWake = () => {
        const work = this.claim()
        if (work) {
          done()
          resolve(work)
        }
        else {
          this.waiters.add(onWake)
        }
      }
      const onAbort = () => {
        done()
        resolve(null)
      }
      const timer = setTimeout(() => {
        done()
        resolve(this.claim())
      }, capped)
      this.waiters.add(onWake)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  async settle(token: unknown, result: unknown): Promise<boolean> {
    if (typeof token !== 'string' || !isValidResult(result))
      throw new UserFacingError(workspaceXBrowserErrors.invalidDeleteResult)
    const pending = this.pending
    if (!pending?.claimed || pending.work.token !== token) return false
    if (result.state === 'attention')
      await pauseTwitterBrowserReads('composer', pending.work.handle, pending.work.profile)
    pending.resolve(result)
    return true
  }

  private async enqueue(work: XBrowserPurgeWork, timeoutMs: number): Promise<XBrowserPurgeResult> {
    if (!supportsLocalTwitterBrowser())
      throw new UserFacingError(workspaceXBrowserErrors.publishInMacApp)

    const session = await resolveTwitterBrowserSessionByHandle(work.handle)
    if (!session || session.needsCheck || session.needsLayoutCheck || session.profile !== work.profile)
      throw new UserFacingError(workspaceXBrowserErrors.deleteCheckSignIn)

    if (this.pending)
      throw new UserFacingError(workspaceXBrowserErrors.deleteUnavailable)
    const deferred = Promise.withResolvers<XBrowserPurgeResult>()
    const entry: PendingPurge = { work, claimed: false, resolve: deferred.resolve }
    this.pending = entry
    this.notifyWaiters()
    const timer = setTimeout(() => deferred.resolve({ state: 'unavailable' }), timeoutMs)
    try {
      return await deferred.promise
    }
    finally {
      clearTimeout(timer)
      if (this.pending === entry) this.pending = null
    }
  }

  async listAuthoredPosts(handle: string, maxPosts = 2000): Promise<{ posts: AuthoredPost[], truncated: boolean }> {
    const session = await resolveTwitterBrowserSessionByHandle(handle)
    if (!session || !session.handle || session.needsCheck || session.needsLayoutCheck)
      throw new UserFacingError(workspaceXBrowserErrors.checkSignIn)

    const result = await this.enqueue({
      token: uuid(),
      operation: 'list',
      profile: session.profile,
      handle: session.handle,
      maxPosts: Math.max(1, Math.min(maxPosts, 5000)),
    }, this.listTimeoutMs)

    if (result.state === 'listed') {
      const normalized = session.handle.toLowerCase()
      const seen = new Set<string>()
      const posts: AuthoredPost[] = []
      for (const item of result.posts) {
        if (!xBrowserPostId(item.id) || seen.has(item.id)) continue
        seen.add(item.id)
        posts.push({
          uri: item.id,
          cid: item.id,
          text: typeof item.text === 'string' ? item.text.slice(0, 1000) : undefined,
          postedAt: typeof item.postedAt === 'string' ? item.postedAt : undefined,
          url: `https://x.com/${normalized}/status/${item.id}`,
        })
      }
      return { posts, truncated: result.truncated === true }
    }
    if (result.state === 'attention')
      throw new UserFacingError(workspaceXBrowserErrors.checkSignIn)
    if (result.state === 'layout')
      throw new UserFacingError(workspaceXBrowserErrors.checkLayout)
    throw new UserFacingError(result.error || workspaceXBrowserErrors.deleteUnavailable)
  }

  async deletePost(handle: string, tweetId: string): Promise<void> {
    if (!xBrowserPostId(tweetId))
      throw new UserFacingError(workspaceXBrowserErrors.deleteMissingPost)
    const session = await resolveTwitterBrowserSessionByHandle(handle)
    if (!session || !session.handle || session.needsCheck || session.needsLayoutCheck)
      throw new UserFacingError(workspaceXBrowserErrors.deleteCheckSignIn)

    const result = await this.enqueue({
      token: uuid(),
      operation: 'delete',
      profile: session.profile,
      handle: session.handle,
      tweetId,
    }, this.deleteTimeoutMs)

    if (result.state === 'deleted') return
    if (result.state === 'attention')
      throw new UserFacingError(workspaceXBrowserErrors.deleteCheckSignIn)
    if (result.state === 'layout')
      throw new UserFacingError(workspaceXBrowserErrors.checkLayout)
    if (result.state === 'refused')
      throw new UserFacingError(result.error || `X refused to delete post ${tweetId}.`)
    const message = result.state !== 'listed' ? result.error : undefined
    throw new UserFacingError(message || workspaceXBrowserErrors.deleteUnavailable)
  }
}

export const twitterBrowserPurge = new TwitterBrowserPurgeService()
