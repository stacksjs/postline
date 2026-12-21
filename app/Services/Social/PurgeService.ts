import { Buffer } from 'node:buffer'
import { timingSafeEqual } from 'node:crypto'
import process from 'node:process'
import type { ProviderPurgeAdapter, SocialProvider } from '../../Support/Social/types'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import type { SocialOperationLease } from '../../Support/Database/operation-lease'
import { acquireSocialOperationLease } from '../../Support/Database/operation-lease'
import { bluesky } from './BlueskyService'
import { linkedin } from './LinkedInService'
import { mastodon } from './MastodonService'
import { reddit } from './RedditService'
import { threads } from './ThreadsService'
import { ensureAccount, now, uuid } from './support'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceCleanupErrors, workspaceText } from '../../Support/Localization/workspace'
import { twitter } from './TwitterService'
import { classifySocialError } from '@stacksjs/socials'
import { describeNetworkError } from '../../Support/Social/network-errors'

const database = db as any

/**
 * Bulk deletion of an account's posts. This is the most destructive thing
 * Postline can do — remote posts cannot be restored once deleted — so every
 * run is gated on an exact confirmation phrase, is previewable first, is
 * capped, and is written to `purge_runs` whether it previews or executes.
 */

/**
 * The phrase that confirms a manual run: the number of posts the preview
 * showed. It used to be one fixed phrase that the preview itself returned, so
 * a client could send it without anyone having read the count.
 */
export function purgeConfirmationFor(matched: number): string {
  return `DELETE ${matched} POSTS`
}

/** Kept for callers that show an example; a run needs `purgeConfirmationFor`. */
export const PURGE_CONFIRMATION = 'DELETE <count> POSTS'

/** Where a background run has got to, for the page that started it. */
export interface PurgeProgress {
  runId: string
  status: 'running' | 'completed' | 'cancelled' | 'failed'
  /** How many the preview showed: the most this run will delete. */
  limit: number
  deleted: number
  failed: number
  startedAt: string
  finishedAt: string | null
  /** The full result once the run has finished. */
  result: PurgeResult | null
  error: string | null
}

/** How long a preview may be acted on: long enough to read it, too short to forget it. */
export const PREVIEW_TTL_MS = 15 * 60 * 1000

interface PreviewClaims {
  scope: PurgeScope
  providers: string[]
  identityIds?: number[]
  olderThanDays: number | null
  matched: number
  issuedAt: number
  previewId?: string
}

function normalizeIdentityIds(ids?: readonly number[]): number[] {
  if (!ids?.length) return []
  return [...new Set(ids.map(id => Number(id)).filter(id => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b)
}

function previewKey(): string {
  return String(process.env.APP_KEY || '') || fallbackPreviewKey
}
const fallbackPreviewKey = crypto.randomUUID()

function signClaims(claims: PreviewClaims): string {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = new Bun.CryptoHasher('sha256', previewKey()).update(body).digest('base64url')
  return `${body}.${signature}`
}

/**
 * Read a preview token back, or say why it cannot be used. It must be signed
 * by this install, recent, and for exactly the selection being run.
 */
export function readPreviewToken(token: unknown, expected: { scope: PurgeScope, providers: string[], identityIds?: number[], olderThanDays: number | null }, nowMs: number = Date.now()): PreviewClaims {
  const [body, signature] = String(token || '').split('.')
  if (!body || !signature)
    throw new UserFacingError(workspaceCleanupErrors.previewRequired)
  const valid = new Bun.CryptoHasher('sha256', previewKey()).update(body).digest('base64url')
  if (valid.length !== signature.length || !timingSafeEqual(Buffer.from(valid), Buffer.from(signature)))
    throw new UserFacingError(workspaceCleanupErrors.previewUnknown)

  let claims: PreviewClaims
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  }
  catch {
    throw new UserFacingError(workspaceCleanupErrors.previewInvalid)
  }
  if (nowMs - claims.issuedAt > PREVIEW_TTL_MS)
    throw new UserFacingError(workspaceCleanupErrors.previewOld)
  const same = claims.scope === expected.scope
    && claims.olderThanDays === expected.olderThanDays
    && [...claims.providers].sort().join(',') === [...expected.providers].sort().join(',')
    && normalizeIdentityIds(claims.identityIds).join(',') === normalizeIdentityIds(expected.identityIds).join(',')
  if (!same)
    throw new UserFacingError(workspaceCleanupErrors.selectionChanged)
  return claims
}

/** Providers whose API can delete a post the account authored. */
export const PURGEABLE_PROVIDERS: SocialProvider[] = ['bluesky', 'twitter', 'mastodon', 'linkedin', 'threads', 'reddit']

/**
 * Why the remaining providers can't take part, shown verbatim in the UI.
 *
 * LinkedIn is absent by design: it deletes fine, and `all` scope is attempted
 * rather than pre-blocked — enumerating history needs `r_member_social`, which
 * an approved partner app may well hold. When it doesn't, the driver's 403 is
 * translated into an actionable skip reason at run time.
 */
const UNSUPPORTED_REASONS: Partial<Record<SocialProvider, string>> = {
  instagram: workspaceCleanupErrors.instagramUnsupported,
  facebook: workspaceCleanupErrors.facebookUnsupported,
  tiktok: workspaceCleanupErrors.tiktokUnsupported,
  blog: workspaceCleanupErrors.blogUnsupported,
}

/**
 * Networks that cap deletions per day. Threads allows 100 in 24 hours per
 * profile (#133); past that it refuses, so a run trims itself to what is
 * left and the preview says so.
 */
export const DAILY_DELETE_LIMITS: Partial<Record<SocialProvider, number>> = {
  threads: 100,
}

/** Hard ceiling on one run, so a runaway loop can't delete unboundedly. */
const MAX_DELETIONS_PER_RUN = 2000
const CLEANUP_LEASE_MS = 2 * 60 * 60 * 1000

function claimCleanup(): SocialOperationLease {
  const lease = acquireSocialOperationLease('cleanup', CLEANUP_LEASE_MS)
  if (!lease) throw new UserFacingError(workspaceCleanupErrors.runInProgress)
  return lease
}

/** Pause between deletes — providers rate-limit destructive endpoints hard. */
const DELETE_DELAY_MS = 250

/**
 * Networks whose delete limit is tighter than the pause above (#136). X allows
 * 50 deletes per 15 minutes for each user, one every 18 seconds; going faster
 * only earns refusals partway through a run.
 */
export const DELETE_PACING_MS: Partial<Record<SocialProvider, number>> = {
  twitter: 18_000,
}

/** The pause between two deletes on `provider`: its own pacing, never less than the default. */
export function deletePause(provider: SocialProvider, base: number = DELETE_DELAY_MS, transport?: 'api' | 'browser'): number {
  if (provider === 'twitter' && transport === 'browser') return Math.max(base, 2_000)
  return Math.max(base, DELETE_PACING_MS[provider] ?? 0)
}

/** Most per-post errors kept in the audit row; the count is always exact. */
const MAX_RECORDED_ERRORS = 25

/**
 * Most remote posts an age-limited run will page through looking for old
 * ones. Feeds list newest first, so reaching the posts past the cutoff can
 * mean walking past many recent ones that are kept.
 */
const MAX_SCANNED_PER_RUN = 20000

export type PurgeScope = 'tracked' | 'all'

export interface PurgeInput {
  providers?: SocialProvider[]
  /** Optional specific connected account IDs to purge; empty means all connected accounts on the selected providers. */
  identityIds?: number[]
  scope?: PurgeScope
  confirmation?: string
  /** The token the preview returned; a manual run needs it. */
  previewToken?: string
  dryRun?: boolean
  /**
   * Only posts published more than this many days ago. A post whose age
   * cannot be established is kept, never assumed old.
   */
  olderThanDays?: number
}

/** What started a run, recorded on its audit rows. */
export type PurgeTrigger = 'manual' | 'schedule'

export interface PurgeProviderResult {
  provider: SocialProvider
  identityId?: number | null
  handle: string | null
  transport?: 'api' | 'browser'
  supported: boolean
  connected: boolean
  matched: number
  deleted: number
  failed: number
  localRemoved: number
  /** True when a provider listing or cleanup run stopped at a limit. */
  truncated: boolean
  sample: Array<{ uri: string, text?: string, postedAt?: string }>
  errors: string[]
  skippedReason?: string
  /** For a network with a daily cap: the cap, and how many deletions are left in the last 24 hours. */
  dailyLimit?: { limit: number, remaining: number }
}

export interface PurgeResult {
  scope: PurgeScope
  dryRun: boolean
  olderThanDays: number | null
  /** ISO time posts must predate to match, when olderThanDays is set. */
  cutoff: string | null
  confirmation: string
  /** On a preview: what a run of exactly this selection must send back. */
  previewToken?: string
  matched: number
  deleted: number
  failed: number
  providers: PurgeProviderResult[]
}

/** One connected account a pass runs against. */
interface PurgeAccount {
  id: number
  isDefault: boolean
}

/** Services that can list several accounts per network. */
const ACCOUNT_SERVICES: Partial<Record<SocialProvider, { listAccounts: () => Promise<Array<{ id: number, connected: boolean, isDefault: boolean }>> }>> = {
  bluesky,
  twitter,
  mastodon,
  linkedin,
  threads,
  reddit,
}

/** Everything about a run that each provider pass needs. */
interface RunContext {
  scope: PurgeScope
  dryRun: boolean
  cutoff: Date | null
  olderThanDays: number | null
  trigger: PurgeTrigger
  /** Deletions left in this run: a manual run stops at the count its preview showed. */
  budget: { left: number }
  lease?: SocialOperationLease
  preview?: CleanupPreviewAccount[]
  /** A background run's progress, updated after each deletion. */
  progress?: PurgeProgress
  /** True when the run should stop issuing deletes. */
  cancelled?: () => boolean
}

/** One post queued for deletion, with the local rows it maps back to. */
interface PurgeCandidate {
  uri: string
  cid?: string
  text?: string
  postedAt?: string
  targetId?: number
}

interface CleanupPreviewAccount {
  provider: SocialProvider
  identityId: number
  truncated: boolean
  candidates: PurgeCandidate[]
}

function storedTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

function savePreview(claims: PreviewClaims, accounts: CleanupPreviewAccount[]): string {
  const previewId = uuid()
  if (claims.matched) {
    database.transaction((tx: typeof database) => {
      const at = storedTime(claims.issuedAt)
      tx.deleteFrom('purge_previews').where('expires_at', '<=', at).execute()
      tx.insertInto('purge_previews').values({
        uuid: previewId,
        snapshot: JSON.stringify(accounts),
        expires_at: storedTime(claims.issuedAt + PREVIEW_TTL_MS),
        created_at: at,
        updated_at: at,
      }).execute()
    }, sqliteWriteOptions())
  }
  return signClaims({ ...claims, previewId })
}

function consumePreview(claims: PreviewClaims): CleanupPreviewAccount[] {
  if (claims.previewId) {
    const preview = database.deleteFrom('purge_previews').where('uuid', '=', claims.previewId)
      .where('expires_at', '>', now()).returning('snapshot').executeTakeFirst()
    if (preview) return typeof preview.snapshot === 'string' ? JSON.parse(preview.snapshot) : preview.snapshot
  }
  throw new UserFacingError(workspaceCleanupErrors.previewUsed)
}

interface CleanupRunInput extends PurgeInput {
  dryRun: boolean
  trigger?: PurgeTrigger
  limit?: number
  approved?: CleanupPreviewAccount[]
  lease?: SocialOperationLease
}

/**
 * Parse the timestamps this code meets: ISO strings from provider APIs, and
 * SQLite's `YYYY-MM-DD HH:MM:SS`, which `now()` writes in UTC without saying so.
 */
export function parseTimestamp(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value !== 'string' || !value.trim()) return null
  const text = value.trim()
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text)
  const date = new Date(sqlite ? `${text.replace(' ', 'T')}Z` : text)
  return Number.isNaN(date.getTime()) ? null : date
}

/** The instant a post must predate to be `olderThanDays` old. */
export function cutoffFor(olderThanDays: number | undefined, from = new Date()): Date | null {
  if (olderThanDays === undefined || olderThanDays === null) return null
  const days = Number(olderThanDays)
  if (!Number.isFinite(days) || days < 1) throw new Error(workspaceCleanupErrors.ageLimit)
  return new Date(from.getTime() - Math.floor(days) * 24 * 60 * 60 * 1000)
}

/** True only for a candidate dated before the cutoff; undated ones are kept. */
export function isOlderThan(postedAt: string | undefined, cutoff: Date): boolean {
  const date = parseTimestamp(postedAt)
  return date !== null && date.getTime() < cutoff.getTime()
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** SQLite has a bound-parameter ceiling, so `in (...)` lookups go in chunks. */
function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size))
  return chunks
}

export class PurgeService {
  /** The pause between deletes. Tests set it to 0. */
  deleteDelayMs = DELETE_DELAY_MS

  /**
   * Dry run: what a purge *would* delete, per provider, without touching
   * anything remote. Safe to call freely — it still writes a `preview` audit
   * row so the intent is on record.
   */
  async preview(input: PurgeInput = {}): Promise<PurgeResult> {
    return await this.run({ ...input, dryRun: true })
  }

  /**
   * Execute a purge. Requires the exact confirmation phrase; anything else
   * throws before a single delete is issued.
   */
  async purge(input: PurgeInput): Promise<PurgeResult> {
    const operation = this.beginConfirmedCleanup(input)
    return await this.run({ ...input, ...operation, dryRun: false })
  }

  /**
   * Start a confirmed run in the background and return at once. Deleting up
   * to 2,000 posts a quarter second apart takes minutes, and it used to hold
   * the request open for all of them. The page polls `progress(runId)`, and
   * `cancel(runId)` stops it after the deletion in hand.
   */
  start(input: PurgeInput): PurgeProgress {
    // Claim the run and consume its approval before answering.
    const operation = this.beginConfirmedCleanup(input)

    const progress: PurgeProgress = {
      runId: crypto.randomUUID(),
      status: 'running',
      limit: operation.limit,
      deleted: 0,
      failed: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      result: null,
      error: null,
    }
    this.runs.set(progress.runId, progress)
    // Keep the last few finished runs for the page to read; drop the rest.
    for (const [id, run] of [...this.runs].slice(0, Math.max(0, this.runs.size - 10))) {
      if (run.status !== 'running') this.runs.delete(id)
    }

    void this.runUnlocked({ ...input, ...operation, dryRun: false }, progress, () => this.cancelRequested.has(progress.runId))
      .then((result) => {
        progress.result = result
        progress.status = this.cancelRequested.has(progress.runId) ? 'cancelled' : 'completed'
      })
      .catch((error) => {
        progress.status = 'failed'
        progress.error = error instanceof Error ? error.message : String(error)
      })
      .finally(() => {
        progress.finishedAt = new Date().toISOString()
        this.cancelRequested.delete(progress.runId)
        operation.lease.release()
      })

    return progress
  }

  /** A background run's progress, or null when this process does not know it. */
  progress(runId: string): PurgeProgress | null {
    return this.runs.get(runId) ?? null
  }

  /** The workspace's confirmed background run, including after a page reload. */
  activeProgress(): PurgeProgress | null {
    for (const run of this.runs.values()) {
      if (run.status === 'running') return run
    }
    return null
  }

  /** Stop a background run after the deletion in hand. Returns false when it is not running. */
  cancel(runId: string): boolean {
    const run = this.runs.get(runId)
    if (!run || run.status !== 'running') return false
    this.cancelRequested.add(runId)
    return true
  }

  private readonly runs = new Map<string, PurgeProgress>()
  private readonly cancelRequested = new Set<string>()

  /**
   * Claim the exact selection the owner approved. A busy run cannot consume
   * another preview, and each accepted preview can be used once.
   */
  private beginConfirmedCleanup(input: PurgeInput) {
    const identityIds = normalizeIdentityIds(input.identityIds)
    const claims = readPreviewToken(input.previewToken, {
      scope: input.scope === 'all' ? 'all' : 'tracked',
      providers: this.resolveProviders(input.providers),
      ...(identityIds.length ? { identityIds } : {}),
      olderThanDays: cutoffFor(input.olderThanDays) ? Math.floor(Number(input.olderThanDays)) : null,
    })
    const phrase = purgeConfirmationFor(claims.matched)
    if (String(input.confirmation || '').trim() !== phrase)
      throw new UserFacingError(workspaceText('workspace.cleanupErrors.confirmPhrase', { phrase }))
    if (claims.matched === 0)
      throw new UserFacingError(workspaceCleanupErrors.emptyPreview)
    const lease = claimCleanup()
    try {
      return { lease, approved: consumePreview(claims), limit: claims.matched }
    }
    catch (error) {
      lease.release()
      throw error
    }
  }

  /**
   * The retention sweep: delete posts older than `olderThanDays`, without the
   * typed phrase. The owner gave that consent once, when they turned automatic
   * deletion on in Settings (RetentionService), and an age limit is mandatory
   * here so a schedule can never become a full wipe.
   */
  async purgeOlderThan(input: PurgeInput & { olderThanDays: number }): Promise<PurgeResult> {
    if (!(Number(input.olderThanDays) >= 1)) throw new Error(workspaceCleanupErrors.autoDeletionAgeLimit)
    return await this.run({ ...input, dryRun: false, trigger: 'schedule' })
  }

  private async run(input: CleanupRunInput): Promise<PurgeResult> {
    // A preview deletes nothing and may overlap anything. A real run may not
    // overlap another: the manual purge runs in the API process and the daily
    // one in the scheduler, and two at once would each page through the same
    // history and race to delete the same posts.
    if (input.dryRun)
      return await this.runUnlocked(input)

    const lease = input.lease ?? claimCleanup()
    try {
      return await this.runUnlocked({ ...input, lease })
    }
    finally {
      lease.release()
    }
  }

  private async runUnlocked(input: CleanupRunInput, progress?: PurgeProgress, cancelled?: () => boolean): Promise<PurgeResult> {
    const scope: PurgeScope = input.scope === 'all' ? 'all' : 'tracked'
    const providers = this.resolveProviders(input.providers)
    const identityIds = normalizeIdentityIds(input.identityIds)
    const allowedIds = identityIds.length ? new Set(identityIds) : null
    const cutoff = cutoffFor(input.olderThanDays)
    const context: RunContext = {
      scope,
      dryRun: input.dryRun,
      cutoff,
      olderThanDays: cutoff ? Math.floor(Number(input.olderThanDays)) : null,
      trigger: input.trigger || 'manual',
      budget: { left: input.limit ?? MAX_DELETIONS_PER_RUN },
      lease: input.lease,
      preview: input.dryRun ? [] : undefined,
      progress,
      cancelled,
    }
    // Resolve account lists across all requested providers concurrently.
    const providerTasks = await Promise.all(providers.map(async (provider) => {
      if (input.approved) {
        return {
          provider,
          snapshots: input.approved.filter(account => account.provider === provider),
          accounts: null as PurgeAccount[] | null,
        }
      }
      const allAccounts = await this.accountsFor(provider)
      const accounts = allowedIds ? allAccounts.filter(account => allowedIds.has(account.id)) : allAccounts
      return { provider, snapshots: null as CleanupPreviewAccount[] | null, accounts }
    }))

    const results: PurgeProviderResult[] = []

    if (input.dryRun) {
      // Enumerate independent networks concurrently, then allocate the global
      // MAX_DELETIONS_PER_RUN budget deterministically in provider/account order.
      const preparedByProvider = await Promise.all(providerTasks.map(async ({ provider, accounts }) => {
        const list = accounts ?? []
        if (!list.length) {
          if (allowedIds) return []
          return [await this.prepareProviderPreview(provider, context)]
        }
        const entries = []
        for (const account of list) {
          entries.push(await this.prepareProviderPreview(provider, context, account))
        }
        return entries
      }))

      for (const entry of preparedByProvider.flat()) {
        results.push(await this.finalizeProviderPreview(entry, context))
      }
    }
    else {
      // Execute independent networks concurrently while keeping sibling accounts
      // on the same provider sequential (respecting per-network pacing and the
      // single desktop X WebKit bridge). Budget claims happen synchronously before
      // each delete so the global cap holds atomically across concurrent providers.
      let executionFailed = false
      context.cancelled = () => executionFailed || Boolean(cancelled?.())
      const tasks = providerTasks.map(async ({ provider, snapshots, accounts }) => {
        const out: PurgeProviderResult[] = []
        if (snapshots) {
          for (const snapshot of snapshots) {
            if (context.cancelled?.()) break
            out.push(await this.runProvider(provider, context, undefined, snapshot))
          }
          return out
        }
        const list = accounts ?? []
        if (!list.length) {
          if (!allowedIds) out.push(await this.runProvider(provider, context))
          return out
        }
        for (const account of list) {
          if (context.cancelled?.()) break
          out.push(await this.runProvider(provider, context, account))
        }
        return out
      })
      // A local failure stops new deletes. Keep the lease through the writes
      // and reconciliation already in flight on the other networks.
      const perProvider = await Promise.allSettled(tasks.map(task => task.catch((error) => {
        executionFailed = true
        throw error
      })))
      for (const provider of perProvider) {
        if (provider.status === 'rejected') throw provider.reason
        results.push(...provider.value)
      }
    }

    const matched = results.reduce((total, result) => total + result.matched, 0)
    return {
      scope,
      dryRun: input.dryRun,
      olderThanDays: context.olderThanDays,
      cutoff: cutoff ? cutoff.toISOString() : null,
      confirmation: purgeConfirmationFor(matched),
      ...(context.preview ? {
        previewToken: savePreview({
          scope,
          providers,
          ...(identityIds.length ? { identityIds } : {}),
          olderThanDays: context.olderThanDays,
          matched,
          issuedAt: Date.now(),
        }, context.preview),
      } : {}),
      matched,
      deleted: results.reduce((total, result) => total + result.deleted, 0),
      failed: results.reduce((total, result) => total + result.failed, 0),
      providers: results,
    }
  }

  /** Default to every purgeable provider; reject anything unrecognized. */
  private resolveProviders(requested?: SocialProvider[]): SocialProvider[] {
    if (!requested?.length) return [...PURGEABLE_PROVIDERS]

    const unknown = requested.filter(provider => !(provider in UNSUPPORTED_REASONS) && !PURGEABLE_PROVIDERS.includes(provider))
    if (unknown.length) throw new Error(workspaceText('workspace.cleanupErrors.unknownNetworks', { providers: unknown.join(', ') }))

    // De-duplicate while preserving the caller's order.
    return [...new Set(requested)]
  }

  /** Connected accounts on a network, default first; empty when it has none or no accounts at all. */
  private async accountsFor(provider: SocialProvider): Promise<PurgeAccount[]> {
    const service = ACCOUNT_SERVICES[provider]
    if (!service) return []
    try {
      const accounts = (await service.listAccounts()).filter(account => account.connected)
      return accounts
        .sort((left, right) => Number(right.isDefault) - Number(left.isDefault))
        .map(account => ({ id: account.id, isDefault: account.isDefault }))
    }
    catch {
      return []
    }
  }

  private async prepareProviderPreview(
    provider: SocialProvider,
    context: RunContext,
    account?: PurgeAccount,
  ): Promise<{ result: PurgeProviderResult, candidates: PurgeCandidate[] | null, adapterIdentityId?: number, skipped?: boolean, skipError?: string }> {
    const { scope, cutoff } = context
    const result: PurgeProviderResult = {
      provider,
      handle: null,
      supported: PURGEABLE_PROVIDERS.includes(provider),
      connected: false,
      matched: 0,
      deleted: 0,
      failed: 0,
      localRemoved: 0,
      truncated: false,
      sample: [],
      errors: [],
    }

    if (!result.supported) {
      result.skippedReason = UNSUPPORTED_REASONS[provider] || workspaceText('workspace.cleanupErrors.unsupportedNetwork', { provider })
      return { result, candidates: null, skipped: true }
    }

    let adapter: ProviderPurgeAdapter
    try {
      adapter = await this.adapterFor(provider, account?.id)
    }
    catch (error) {
      result.skippedReason = describeNetworkError(provider, error, 'delete')
      return { result, candidates: null, skipped: true }
    }

    result.connected = true
    result.identityId = adapter.identityId
    result.handle = adapter.handle
    if (adapter.transport) result.transport = adapter.transport

    let candidates: PurgeCandidate[]
    try {
      const includeUnassigned = account?.isDefault ?? true
      candidates = scope === 'all'
        ? await this.collectRemote(adapter, result, includeUnassigned, cutoff)
        : await this.collectTracked(provider, adapter.identityId, includeUnassigned)
      if (cutoff) candidates = candidates.filter(candidate => isOlderThan(candidate.postedAt, cutoff))
    }
    catch (error) {
      const message = describeNetworkError(provider, error, 'delete')
      result.skippedReason = message
      result.errors.push(message)
      return { result, candidates: null, skipped: true, skipError: message }
    }

    if (candidates.length > MAX_DELETIONS_PER_RUN) {
      result.truncated = true
      candidates = candidates.slice(0, MAX_DELETIONS_PER_RUN)
    }

    const dailyCap = DAILY_DELETE_LIMITS[provider]
    if (dailyCap) {
      const remaining = Math.max(0, dailyCap - await this.deletedInLastDay(provider, result.handle))
      result.dailyLimit = { limit: dailyCap, remaining }
      if (candidates.length > remaining) {
        result.truncated = true
        candidates = candidates.slice(0, remaining)
      }
    }

    return { result, candidates, adapterIdentityId: adapter.identityId }
  }

  private async finalizeProviderPreview(
    prepared: Awaited<ReturnType<PurgeService['prepareProviderPreview']>>,
    context: RunContext,
  ): Promise<PurgeProviderResult> {
    const { result, skipped, skipError, adapterIdentityId } = prepared
    if (skipped || !prepared.candidates) {
      if (skipError || !result.supported || context.trigger !== 'schedule')
        await this.recordRun(result, context, 'skipped', skipError)
      return result
    }

    let candidates = prepared.candidates
    if (candidates.length > context.budget.left) {
      result.truncated = true
      candidates = candidates.slice(0, context.budget.left)
    }
    result.matched = candidates.length
    result.sample = candidates.slice(0, 5).map(candidate => ({
      uri: candidate.uri,
      text: candidate.text,
      postedAt: candidate.postedAt,
    }))
    context.budget.left -= candidates.length
    if (candidates.length && adapterIdentityId !== undefined) {
      context.preview?.push({
        provider: result.provider,
        identityId: adapterIdentityId,
        truncated: result.truncated,
        candidates: candidates.map(({ uri, cid, targetId }) => ({ uri, cid, targetId })),
      })
    }
    await this.recordRun(result, context, 'previewed')
    return result
  }

  private async runProvider(provider: SocialProvider, context: RunContext, account?: PurgeAccount, snapshot?: CleanupPreviewAccount): Promise<PurgeProviderResult> {
    const { scope, dryRun, cutoff } = context
    const result: PurgeProviderResult = {
      provider,
      handle: null,
      supported: PURGEABLE_PROVIDERS.includes(provider),
      connected: false,
      matched: 0,
      deleted: 0,
      failed: 0,
      localRemoved: 0,
      truncated: false,
      sample: [],
      errors: [],
    }

    if (!result.supported) {
      result.skippedReason = UNSUPPORTED_REASONS[provider] || workspaceText('workspace.cleanupErrors.unsupportedNetwork', { provider })
      await this.recordRun(result, context, 'skipped')
      return result
    }

    let adapter: ProviderPurgeAdapter
    try {
      adapter = await this.adapterFor(provider, snapshot?.identityId ?? account?.id)
      if (snapshot && adapter.identityId !== snapshot.identityId)
        throw new UserFacingError(workspaceCleanupErrors.reconnect)
    }
    catch (error) {
      result.skippedReason = describeNetworkError(provider, error, 'delete')
      // A network that was never connected is not news to a daily schedule;
      // writing it down every day would bury the runs that did something.
      if (context.trigger !== 'schedule') await this.recordRun(result, context, 'skipped')
      return result
    }

    result.connected = true
    result.identityId = adapter.identityId
    result.handle = adapter.handle
    if (adapter.transport) result.transport = adapter.transport

    let candidates: PurgeCandidate[]
    try {
      if (snapshot) {
        candidates = snapshot.candidates
        result.truncated = snapshot.truncated
      }
      else {
        const includeUnassigned = account?.isDefault ?? true
        candidates = scope === 'all'
          ? await this.collectRemote(adapter, result, includeUnassigned, cutoff)
          : await this.collectTracked(provider, adapter.identityId, includeUnassigned)
        if (cutoff) candidates = candidates.filter(candidate => isOlderThan(candidate.postedAt, cutoff))
      }
    }
    catch (error) {
      // A provider that can delete but not enumerate lands here in `all` scope.
      // Surface it as a skip with the reason, so the UI explains the way
      // forward instead of reporting a bare zero.
      const message = describeNetworkError(provider, error, 'delete')
      result.skippedReason = message
      result.errors.push(message)
      await this.recordRun(result, context, 'skipped', message)
      return result
    }

    if (candidates.length > MAX_DELETIONS_PER_RUN) {
      result.truncated = true
      candidates = candidates.slice(0, MAX_DELETIONS_PER_RUN)
    }

    const dailyCap = DAILY_DELETE_LIMITS[provider]
    if (dailyCap) {
      const remaining = Math.max(0, dailyCap - await this.deletedInLastDay(provider, result.handle))
      result.dailyLimit = { limit: dailyCap, remaining }
      if (candidates.length > remaining) {
        result.truncated = true
        candidates = candidates.slice(0, remaining)
      }
    }

    if (candidates.length > context.budget.left) {
      result.truncated = true
      candidates = candidates.slice(0, context.budget.left)
    }
    result.matched = candidates.length
    result.sample = candidates.slice(0, 5).map(candidate => ({
      uri: candidate.uri,
      text: candidate.text,
      postedAt: candidate.postedAt,
    }))

    if (dryRun) {
      context.budget.left -= candidates.length
      if (candidates.length) {
        context.preview?.push({
          provider,
          identityId: adapter.identityId,
          truncated: result.truncated,
          candidates: candidates.map(({ uri, cid, targetId }) => ({ uri, cid, targetId })),
        })
      }
      await this.recordRun(result, context, 'previewed')
      return result
    }

    const deleted: PurgeCandidate[] = []

    const deleteWithRetry = async (work: () => Promise<void>) => {
      for (let attempt = 0; ; attempt++) {
        try {
          await work()
          return
        }
        catch (error) {
          const classified = classifySocialError(error)
          if (classified.kind !== 'rate-limited' || attempt >= 2 || context.cancelled?.()) throw error
          const retryMs = (error as { retryAfterMs?: number } | null)?.retryAfterMs
          const waitMs = this.deleteDelayMs === 0 ? 0 : Math.min(Math.max(Number(retryMs) || 5_000, 1_000), 30_000)
          if (waitMs > 0) await sleep(waitMs)
          if (context.cancelled?.()) throw error
        }
      }
    }

    if (adapter.deletePosts && candidates.length > 1) {
      const batchSize = 100
      for (let start = 0; start < candidates.length; start += batchSize) {
        if (context.budget.left <= 0 || context.cancelled?.()) {
          result.truncated = true
          break
        }
        if (!context.lease?.renew()) {
          result.truncated = true
          result.skippedReason = workspaceCleanupErrors.claimExpired
          break
        }
        const batch = candidates.slice(start, Math.min(candidates.length, start + batchSize, start + context.budget.left))
        if (!batch.length) break
        context.budget.left -= batch.length
        try {
          await deleteWithRetry(() => adapter.deletePosts!(batch.map(candidate => ({ uri: candidate.uri, cid: candidate.cid }))))
          result.deleted += batch.length
          deleted.push(...batch)
          if (context.progress) context.progress.deleted += batch.length
        }
        catch {
          // Fall back to individual deletes for this chunk so one refused record
          // does not block the other 99 in the batch.
          for (const candidate of batch) {
            if (context.cancelled?.()) {
              result.truncated = true
              break
            }
            try {
              await deleteWithRetry(() => adapter.deletePost({ uri: candidate.uri, cid: candidate.cid }))
              result.deleted += 1
              deleted.push(candidate)
              if (context.progress) context.progress.deleted += 1
            }
            catch (error) {
              result.failed += 1
              if (context.progress) context.progress.failed += 1
              if (result.errors.length < MAX_RECORDED_ERRORS)
                result.errors.push(`${candidate.uri}: ${describeNetworkError(provider, error, 'delete')}`)
            }
          }
        }
        if (start + batchSize < candidates.length && this.deleteDelayMs > 0)
          await sleep(deletePause(provider, this.deleteDelayMs, adapter.transport))
      }
    }
    else {
      for (const [index, candidate] of candidates.entries()) {
        // The same cap applies across all the approved accounts.
        if (context.budget.left <= 0 || context.cancelled?.()) {
          result.truncated = true
          break
        }
        if (!context.lease?.renew()) {
          result.truncated = true
          result.skippedReason = workspaceCleanupErrors.claimExpired
          break
        }
        context.budget.left -= 1
        try {
          await deleteWithRetry(() => adapter.deletePost({ uri: candidate.uri, cid: candidate.cid }))
          result.deleted += 1
          deleted.push(candidate)
          if (context.progress) context.progress.deleted += 1
        }
        catch (error) {
          result.failed += 1
          if (context.progress) context.progress.failed += 1
          if (result.errors.length < MAX_RECORDED_ERRORS) {
            result.errors.push(`${candidate.uri}: ${describeNetworkError(provider, error, 'delete')}`)
          }
        }

        if (index < candidates.length - 1) await sleep(this.deleteDelayMs === 0 ? 0 : deletePause(provider, this.deleteDelayMs, adapter.transport))
      }
    }

    result.localRemoved = await this.removeLocal(adapter.identityId, deleted)

    const status = !result.failed && !result.skippedReason ? 'completed' : result.deleted > 0 ? 'partial' : 'failed'
    await this.recordRun(result, context, status)
    return result
  }

  private async adapterFor(provider: SocialProvider, identityId?: number): Promise<ProviderPurgeAdapter> {
    if (provider === 'bluesky') return await bluesky.purgeAdapter(identityId)
    if (provider === 'twitter') return await twitter.purgeAdapter(identityId)
    if (provider === 'mastodon') return await mastodon.purgeAdapter(identityId)
    if (provider === 'linkedin') return await linkedin.purgeAdapter(identityId)
    if (provider === 'threads') return await threads.purgeAdapter(identityId)
    if (provider === 'reddit') return await reddit.purgeAdapter(identityId)
    throw new Error(workspaceText('workspace.cleanupErrors.unsupportedNetwork', { provider }))
  }

  /**
   * Posts Postline itself published to this provider, dated by the
   * post's `published_at`, or failing that by when the target row was last
   * written (which is when it was marked published).
   */
  private async collectTracked(provider: SocialProvider, identityId: number, includeUnassigned = false): Promise<PurgeCandidate[]> {
    // A target with no account recorded predates accounts being plural; it
    // was published through the network's default account, so that one owns it.
    const targets = (await database
      .selectFrom('post_targets')
      .select(['id', 'post_id', 'remote_uri', 'remote_cid', 'updated_at', 'social_identity_id'])
      .where('provider', '=', provider)
      .where('status', '=', 'published')
      .where('archived_account', 'is', null)
      .orderBy('id', 'desc')
      .execute() as any[])
      .filter(target => Number(target.social_identity_id) === Number(identityId)
        || (includeUnassigned && (target.social_identity_id === null || target.social_identity_id === undefined)))
      .filter(target => target.remote_uri || target.remote_cid)

    const publishedAt = new Map<number, string>()
    const postIds = [...new Set(targets.map(target => Number(target.post_id)).filter(id => id > 0))]
    for (const ids of chunk(postIds, 200)) {
      const posts = await database.selectFrom('posts').select(['id', 'published_at']).where('id', 'in', ids).execute()
      for (const post of posts as any[]) {
        if (post.published_at) publishedAt.set(Number(post.id), String(post.published_at))
      }
    }

    return targets.map(target => ({
      uri: String(target.remote_uri || target.remote_cid),
      cid: target.remote_cid ? String(target.remote_cid) : undefined,
      postedAt: publishedAt.get(Number(target.post_id)) || (target.updated_at ? String(target.updated_at) : undefined),
      targetId: Number(target.id),
    }))
  }

  /**
   * Everything the account ever posted, walked page by page. Also maps each
   * remote post back to a Postline target row where one exists, so local
   * cleanup stays accurate.
   */
  private async collectRemote(adapter: ProviderPurgeAdapter, result: PurgeProviderResult, includeUnassigned: boolean, cutoff: Date | null): Promise<PurgeCandidate[]> {
    const tracked = await this.collectTracked(adapter.provider, adapter.identityId, includeUnassigned)
    const byUri = new Map<string, PurgeCandidate>()
    for (const candidate of tracked) {
      byUri.set(candidate.uri, candidate)
      if (candidate.cid) byUri.set(candidate.cid, candidate)
    }

    const collected: PurgeCandidate[] = []
    const seen = new Set<string>()
    let cursor: string | undefined

    // Bounded by the cap plus one page, so a provider that keeps handing back
    // a cursor can never spin forever. With an age limit only old posts count
    // toward the cap, so the scan itself is bounded separately.
    while (collected.length <= MAX_DELETIONS_PER_RUN && seen.size < MAX_SCANNED_PER_RUN) {
      const page = await adapter.listPage(cursor)
      if (page.truncated) result.truncated = true
      const fresh = page.posts.filter(post => post.uri && !seen.has(post.uri))
      if (!fresh.length) break

      for (const post of fresh) {
        seen.add(post.uri)
        const local = byUri.get(post.uri) || (post.cid ? byUri.get(post.cid) : undefined)
        // Some adapters name the field createdAt; fall back to the local
        // publish time for posts this app made.
        const postedAt = post.postedAt || (post as { createdAt?: string }).createdAt || local?.postedAt
        if (cutoff && !isOlderThan(postedAt, cutoff)) continue
        collected.push({
          uri: post.uri,
          cid: post.cid,
          text: post.text,
          postedAt,
          targetId: local?.targetId,
        })
      }

      cursor = page.cursor
      if (!cursor) break
    }

    if (collected.length > MAX_DELETIONS_PER_RUN) result.truncated = true
    return collected
  }

  /**
   * Drop the local rows behind successfully deleted posts: the targets, any
   * post left with no targets at all (plus its media rows), and cached
   * timeline entries pointing at posts that no longer exist.
   */
  private removeLocal(identityId: number, deleted: PurgeCandidate[]): number | Promise<number> {
    if (!deleted.length) return 0
    return database.transaction((tx: typeof database) => {
      let removed = 0
      const byTarget = new Map(deleted.flatMap(candidate => candidate.targetId ? [[candidate.targetId, candidate] as const] : []))
      const affected = new Set<number>()
      for (const ids of chunk([...byTarget.keys()], 200)) {
        const targets: Array<{ id: number, post_id: number, remote_uri: string | null, remote_cid: string | null }> = tx
          .selectFrom('post_targets').select(['id', 'post_id', 'remote_uri', 'remote_cid']).where('id', 'in', ids).execute()
        const confirmed = targets.filter((row) => {
          const candidate = byTarget.get(Number(row.id))
          return candidate && (candidate.uri === row.remote_uri || candidate.uri === row.remote_cid || (candidate.cid && candidate.cid === row.remote_cid))
        })
        if (!confirmed.length) continue
        tx.deleteFrom('post_targets').where('id', 'in', confirmed.map(row => row.id)).execute()
        for (const row of confirmed) affected.add(Number(row.post_id))
        removed += confirmed.length
      }

      // Prune the post only after the last target goes, in the same transaction.
      for (const postIds of chunk([...affected], 200)) {
        const survivors: Array<{ post_id: number }> = tx.selectFrom('post_targets').select('post_id').where('post_id', 'in', postIds).execute()
        const stillTargeted = new Set(survivors.map(row => Number(row.post_id)))
        const orphaned = postIds.filter(id => !stillTargeted.has(id))
        if (!orphaned.length) continue
        tx.deleteFrom('media_assets').where('post_id', 'in', orphaned).execute()
        tx.deleteFrom('posts').where('id', 'in', orphaned).execute()
        removed += orphaned.length
      }

      for (const uris of chunk(deleted.map(candidate => candidate.uri), 200)) {
        tx.deleteFrom('timeline_items').where('social_identity_id', '=', identityId).where('remote_uri', 'in', uris).execute()
      }
      return removed
    }, sqliteWriteOptions())
  }

  /** Write the audit row. Never throws — a logging failure must not mask a purge. */
  /** Deletions this account made on a network in the last 24 hours, from the run log. */
  private async deletedInLastDay(provider: SocialProvider, handle: string | null): Promise<number> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
    let query = database.selectFrom('purge_runs').select(['deleted_count'])
      .where('provider', '=', provider)
      .where('mode', '=', 'execute')
      .where('created_at', '>=', since)
    if (handle) query = query.where('handle', '=', handle)
    const rows = await query.execute()
    return rows.reduce((total: number, row: { deleted_count: unknown }) => total + (Number(row.deleted_count) || 0), 0)
  }

  private async recordRun(
    result: PurgeProviderResult,
    context: RunContext,
    status: 'previewed' | 'completed' | 'partial' | 'failed' | 'skipped',
    failureReason?: string,
  ): Promise<void> {
    const { scope, dryRun } = context
    try {
      const accountId = await ensureAccount()
      const timestamp = now()

      await database.insertInto('purge_runs').values({
        uuid: uuid(),
        provider: result.provider,
        handle: result.handle,
        scope,
        mode: dryRun ? 'preview' : 'execute',
        status,
        matched_count: result.matched,
        deleted_count: result.deleted,
        failed_count: result.failed,
        details: JSON.stringify({
          trigger: context.trigger,
          olderThanDays: context.olderThanDays,
          truncated: result.truncated,
          localRemoved: result.localRemoved,
          sample: result.sample,
          errors: result.errors,
        }),
        failure_reason: failureReason || result.skippedReason || null,
        finished_at: timestamp,
        account_id: accountId,
        created_at: timestamp,
        updated_at: timestamp,
      }).execute()
    }
    catch {
      // Audit is best-effort; the caller still gets the full result.
    }
  }
}

export const postPurge = new PurgeService()
