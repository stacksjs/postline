import { workspaceComposerErrors, workspaceFirstCommentErrors, workspaceLocale, workspaceQueueErrors, workspaceQueueValidation, workspaceText } from '../../Support/Localization/workspace'
import { composerMediaText } from '../../Support/Social/media-messages'
import { log } from '@stacksjs/logging'
import { MAX_POST_IMAGES, mediaObjections } from '../../Support/Social/media-rules'
import type { PostOptions } from '../../Support/Social/post-options'
import type { ScheduledSelection, ScheduleDestination } from '../../Support/Social/queue-selection'
import type { RecurringSegment } from '../../Support/Social/recurring-posts'
import type { StoredContent } from '../../Support/Social/stored-content'
import { InvalidStoredPostOptionsError, sanitizePostOptions } from '../../Support/Social/post-options'
import { threadPostOptions } from '../../Support/Social/threads'
import { postFirstComments } from './PostFirstCommentService'
import { publicationFailureText, PUBLISHING_FAILED, restoredTargetRecoveryText, STRANDED_REASON } from '../../Support/Social/publication-failure'
import { isDue, MAX_ATTEMPTS, nextAttemptAt } from '../../Support/Social/retry'
import { moveScheduledTime } from '../../Support/Social/rescheduling'
import type { PublishTarget } from '../../Support/Social/targets'
import type { CrosspostService } from './CrosspostService'
import type { CrosspostTargetResult, FirstCommentOutcome, PublishContent, SocialProvider } from '../../Support/Social/types'
import type { VariantMap } from '../../Support/Social/variants'
import process from 'node:process'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { env } from '@stacksjs/env'
import { raw } from '@stacksjs/query-builder'
import { UserFacingError } from '../../Support/Http/user-error'
import { dedupeTargets, isAccountProvider, parseTargets, targetKey, targetProviders } from '../../Support/Social/targets'
import { hydrateStoredContent, InvalidQueuedReplyError, MissingMediaError, parseStoredContent } from '../../Support/Social/stored-content'
import { storedImageResponse, storedVideoResponse } from '../../Support/Social/uploads'
import { removeMediaFiles, storeAttachments } from '../../Support/Social/stored-attachments'
import { assertVideoAllowed, checkVideoBytes } from '../../Support/Social/video-input'
import { resolveStoredVariants, resolveVariantBody, sanitizeVariants } from '../../Support/Social/variants'
import { crosspost, crosspostProviders } from './CrosspostService'
import { browserThreadAccounts, bindRestoredTargets, findIdentityRow, RestoredTargetAccountError, unavailableAccountError } from './identities'
import { xBrowserPostId } from '../../Support/Social/x-browser-write'
import { supportsLocalTwitterBrowser } from './TwitterBrowserSession'
import { nextPostingSlot } from '../../Support/Social/posting-slots'
import { isRealTimestamp, isValidTimeZone } from '../../Support/time'
import { listPostingSlots } from '../PostingSlotService'
import { alerts } from '../AlertService'
import { postWebhooks } from '../PostWebhookService'
import { defaultTimeZone, workspace } from '../WorkspaceService'
import { ensureAccount, expiresAt, now, uuid } from './support'
import { AlreadyPublishingError, recoverThreadClaims, ThreadRemovalPendingError } from './thread-publish'

export { STRANDED_REASON } from '../../Support/Social/publication-failure'
export { AlreadyPublishingError } from './thread-publish'

const database = db as any

/**
 * The `posts` column that holds `StoredContent`: `content`.
 *
 * For a while there was no such column. A hand-written migration had added
 * it, the model never declared it, and a schema regenerated from the models
 * lost it, so the queue kept its JSON in `notes` instead. The model declares
 * `content` now. Rows written in between still have their JSON in `notes`,
 * and are moved across once, the first time the queue is used after an
 * upgrade.
 */
let legacyContentMoved: Promise<void> | null = null

async function contentColumn(): Promise<'content'> {
  legacyContentMoved ??= moveLegacyContent().catch((error) => {
    // Try again on the next call instead of pinning a failure for the
    // lifetime of the process.
    legacyContentMoved = null
    throw error
  })
  await legacyContentMoved
  return 'content'
}

/**
 * Move stored content that was parked in `notes` into `content`. Only rows
 * whose `notes` is the queue's own JSON are touched: a note somebody wrote
 * stays a note.
 */
async function moveLegacyContent(): Promise<void> {
  const parked = await database
    .selectFrom('posts')
    .select(['id', 'notes'])
    .where('content', 'is', null)
    .where('notes', 'like', '{%')
    .execute()

  for (const row of parked) {
    if (!parseStoredContent(row.notes)) continue
    await database.updateTable('posts').set({ content: row.notes, notes: null }).where('id', '=', row.id).execute()
  }
}

/** For tests: forget that the move has run. */
export function resetLegacyContentMove(): void {
  legacyContentMoved = null
}

/** The stored-content value of a `posts` row read with `selectAll()`. */
async function storedContentOf(post: any): Promise<unknown> {
  return post?.[await contentColumn()]
}

/** Posts per page of the queue, and the most one request may ask for. */
export const QUEUE_PAGE_SIZE = 50
export const MAX_QUEUE_PAGE_SIZE = 500

/** Network names as the owner reads them, for alerts. */

const ACTIONABLE = new Set(['draft', 'scheduled', 'failed'])
const QUEUE_UNDO_SECONDS = 60

export interface QueueRemovalReceipt {
  token: string
  count: number
  expiresAt: string
}

/**
 * How long a post may sit in `publishing` before it is taken to be stranded:
 * the process that claimed it stopped before finishing. Far longer than any
 * publish takes, so a slow network is never mistaken for a dead process.
 */
export const STRANDED_AFTER_MINUTES = 15

/**
 * How late a scheduled post may be and still go out by itself. A post that is
 * later than this was missed: Postline was not running when it was due. A
 * week of missed posts must not all fire the moment a laptop is opened.
 */
export const LATE_GRACE_MINUTES = Number(process.env.POSTLINE_LATE_GRACE_MINUTES) > 0
  ? Number(process.env.POSTLINE_LATE_GRACE_MINUTES)
  : 30

const mediaText = composerMediaText(workspaceLocale)

/**
 * Refuse an image that one of the post's networks will not take, now and by
 * name, instead of letting it fail on that network at publish time. An image
 * given by address is not in hand and is not measured.
 */
function assertMediaAllowed(providers: readonly string[], media: QueueImage[] | undefined, options?: PostOptions | null): void {
  if (!media?.length) return
  if (media.some(item => item.mimeType === 'video/mp4')) {
    assertVideoAllowed(providers, media.length > 1, options)
    return
  }
  const objections = mediaObjections(providers, media.map(image => image.bytes?.length ? { bytes: image.bytes.length, mimeType: image.mimeType } : {}), workspaceLocale)
  if (objections.length)
    throw new UserFacingError(`${objections.join(' ')} ${mediaText('chooseOtherImage')}`)
}

/**
 * A recurring rule owns its attachments. Every queued occurrence gets its
 * own copies so editing, deleting, or publishing it cannot change the rule.
 */
export async function copyRecurringSegments<T>(segments: readonly RecurringSegment[], providers: SocialProvider[], withoutImages: boolean, commit: (copies: RecurringSegment[]) => T | Promise<T>): Promise<T> {
  const media: NonNullable<StoredContent['media']> = []
  try {
    const copies: RecurringSegment[] = []
    for (const segment of segments) {
      const content = parseStoredContent(segment.content) ?? {}
      if (withoutImages) delete content.media
      if (!content.media?.length && providers.includes('instagram'))
        throw new UserFacingError(workspaceQueueValidation.repeatInstagramImage)
      if (content.media?.length) {
        const hydrated = await hydrateStoredContent(segment.content)
        const attachments = hydrated?.video ? [hydrated.video] : hydrated?.media ?? []
        assertMediaAllowed(providers, attachments, content.options)
        content.media = await storeAttachments(uuid(), attachments)
        media.push(...content.media)
      }
      copies.push({ ...segment, content: JSON.stringify(content) })
    }
    const result = await commit(copies)
    if (result === null) await removeMediaFiles(media)
    return result
  }
  catch (error) {
    await removeMediaFiles(media)
    throw error
  }
}

export async function removeRecurringMedia(segments: readonly RecurringSegment[]): Promise<void> {
  for (const segment of segments) await removeMediaFiles(parseStoredContent(segment.content)?.media)
}

export { MissingMediaError } from '../../Support/Social/stored-content'

/** How many rows a write changed, whichever shape the query builder reports it in. */
function affected(result: unknown): number {
  if (typeof result === 'number' || typeof result === 'bigint')
    return Number(result)
  const count = (result as { numUpdatedRows?: number | bigint } | undefined)?.numUpdatedRows
  return count === undefined ? 0 : Number(count)
}

export interface QueueTargetView {
  provider: SocialProvider
  /** The account it goes (or went) out through; null means the network default. */
  identityId: number | null
  /** That account's handle, for telling two accounts on one network apart. */
  handle: string | null
  /** The target spec (`bluesky:12`, or `blog`). */
  target: string
  status: string
  remoteUri: string | null
  remoteUrl: string | null
  failureReason: string | null
  /** Sends that have failed so far. */
  attempts: number
  /** When Postline sends it again by itself, as an ISO time; null when it will not. */
  nextAttemptAt: string | null
  xBrowserReview?: number
  xBrowserDelete?: number
  xBrowserDeleted?: boolean
  xBrowserDeletionPending?: boolean
  firstComment?: {
    targetId: number
    status: FirstCommentOutcome['status']
    error: string | null
  }
}

export interface QueueItemView {
  id: number
  title: string | null
  body: string
  status: string
  scheduledAt: string | null
  publishedAt: string | null
  createdAt: string
  providers: QueueTargetView[]
  hasImage: boolean
  hasVideo: boolean
  hasLink: boolean
  /**
   * True for a post that went out on some networks and failed on others. Its
   * failed networks can be sent again on their own with "publish now".
   */
  partial: boolean
  /**
   * For a segment of a thread: where it sits, and the segment a resume would
   * start from (the first one that did not go out somewhere), or null when
   * every segment went out everywhere (#100).
   */
  thread: { position: number, length: number, resumeFrom: number | null } | null
}

interface ScheduledRow {
  id: number
  status: string
  scheduled_at: string | null
  thread_key: string | null
}

export interface SaveQueueInput {
  text: string
  /**
   * Where it goes: network names (`bluesky`, the network's default account at
   * publish time) and/or account target specs (`bluesky:12`). Campaigns pass
   * bare network names; the composer passes specs.
   */
  providers: readonly string[]
  /** Explicit title for long-form targets (blog). */
  title?: string | null
  /** UTC `YYYY-MM-DD HH:MM:SS`; omitted → saved as a draft. */
  scheduledAt?: string | null
  external?: { uri: string, title: string, description?: string } | null
  /** One attached image: raw bytes (stored to disk until publish) or a URL. */
  image?: QueueImage | null
  /** Several images, in order, up to four. Wins over `image` when given. */
  images?: QueueImage[] | null
  video?: PublishContent['video']
  /** Language and Mastodon options. On an edit, undefined keeps what is stored. */
  options?: PostOptions | null
  /** Per-provider body overrides; providers without one publish `text`. */
  variants?: VariantMap | null
  reply?: StoredContent['reply']
}

interface QueueReceipt {
  postId: number
  status: 'draft' | 'scheduled'
  scheduledAt: string | null
}

interface PostSubmission {
  origin?: 'inbox'
  requestKey: string
  fingerprint: string
}

function assertReplyTarget(target: string | undefined, targets: readonly PublishTarget[]): void {
  const selected = targets.length === 1 ? targets[0] : undefined
  if (target && (!selected?.identityId || targetKey(selected) !== target))
    throw new InvalidQueuedReplyError(workspaceQueueErrors.replyAccount)
}

function isUnavailableStoredContent(error: unknown): error is MissingMediaError | InvalidStoredPostOptionsError | InvalidQueuedReplyError {
  return error instanceof MissingMediaError || error instanceof InvalidStoredPostOptionsError || error instanceof InvalidQueuedReplyError
}

export function findPostSubmission(submission: PostSubmission, tx = database): QueueReceipt | null {
  const previous = tx.selectFrom('post_submissions').select(['fingerprint', 'receipt'])
    .where('request_key', '=', submission.requestKey).executeTakeFirst()
  if (!previous) return null
  if (previous.fingerprint !== submission.fingerprint)
    throw new UserFacingError(workspaceQueueErrors.submissionConflict, 'submission_key_conflict')
  return JSON.parse(previous.receipt) as QueueReceipt
}

/**
 * Edit input. The images and `variants` are tri-state: undefined keeps what
 * is stored, null (or an empty list) clears it, a value replaces it.
 */
export type UpdateQueueInput = SaveQueueInput

interface QueueThreadInput extends Pick<SaveQueueInput, 'providers' | 'scheduledAt' | 'options' | 'title' | 'external' | 'images' | 'video'> {
  texts: readonly string[]
}

interface SavedQueueThread {
  postIds: number[]
  status: 'draft' | 'scheduled'
  scheduledAt: string | null
}

/** An image on a queued post. */
export interface QueueImage {
  bytes?: Uint8Array
  url?: string
  mimeType?: string
  altText?: string
}

/** The images an input names. Undefined keeps what is stored; an empty list removes it. */
function imagesOf(input: { image?: QueueImage | null, images?: QueueImage[] | null }): QueueImage[] | undefined {
  const usable = (image: QueueImage | null | undefined): image is QueueImage => Boolean(image && (image.bytes?.length || image.url))
  if (input.images !== undefined) {
    const images = (input.images ?? []).filter(usable)
    if (images.length > MAX_POST_IMAGES)
      throw new UserFacingError(mediaText('imageCount', { limit: MAX_POST_IMAGES, count: images.length }))
    return images
  }
  if (input.image === undefined) return undefined
  return usable(input.image) ? [input.image] : []
}

function attachmentsOf(input: Pick<SaveQueueInput, 'image' | 'images' | 'video'>): QueueImage[] | undefined {
  const images = imagesOf(input)
  if (!input.video) return images
  if (images?.length) throw new UserFacingError(workspaceQueueErrors.mixedAttachments)
  const checked = checkVideoBytes(input.video.bytes, input.video.altText)
  if (!checked.ok) throw new UserFacingError(checked.error)
  return [checked.video]
}

function assertSavedVideoAllowed(providers: readonly string[], stored: StoredContent | null, options?: PostOptions | null): void {
  if (stored?.media?.some(item => item.mimeType === 'video/mp4'))
    assertVideoAllowed(providers, stored.media.length > 1, options)
}

/** Editable snapshot of a queued post for prefilling the composer. */
export interface QueueEditView {
  id: number
  text: string
  title: string | null
  status: string
  scheduledAt: string | null
  /** The distinct networks, for callers that only care which networks. */
  providers: SocialProvider[]
  /** The exact targets, as specs, so an edit preselects the same accounts. */
  targets: string[]
  external: { uri: string, title: string, description?: string } | null
  /** The first image, as before. */
  image: { kind: 'file' | 'url', url: string | null } | null
  /** Every image, in order, with its alt text. */
  images: Array<{ kind: 'file' | 'url', url: string | null, altText: string | null, previewUrl: string | null }>
  /** Per-provider overrides, so an edit round-trips them instead of dropping them. */
  video: { altText: string | null, previewUrl: string } | null
  variants: VariantMap | null
  options: PostOptions | null
  thread: { postIds: number[], texts: string[] } | null
}

export class QueueService {
  /**
   * The crosspost service is injectable so tests can publish through fake
   * networks, which is the only way to exercise two runs racing for one post.
   */
  constructor(private publisher: Pick<CrosspostService, 'publishExisting' | 'resumeThread'> = crosspost) {}

  /**
   * Persist a post without publishing it. With `scheduledAt` the post is
   * queued (`scheduled`) and picked up by the PublishScheduledPosts job when
   * due; without it the post is stored as a `draft`. One placeholder
   * `post_targets` row per target records where the post should go — network
   * and, when one was chosen, account — and the real result rows replace them
   * at publish time.
   */
  async save(input: SaveQueueInput, submission?: PostSubmission): Promise<QueueReceipt> {
    const previous = submission && findPostSubmission(submission)
    if (previous) return previous

    const write = await this.prepareSave(input, submission)
    try {
      return await database.transaction(write)
    }
    catch (error) {
      // A competing process can finish the same submission first.
      const existing = submission && findPostSubmission(submission)
      if (existing) return existing
      throw error
    }
  }

  /** Validate and stage a queue write before entering a synchronous transaction. */
  async prepareSave(input: SaveQueueInput, submission?: PostSubmission): Promise<(tx: typeof database) => QueueReceipt> {
    const body = input.text.trim()
    if (!body)
      throw new Error(workspaceQueueErrors.missingText)

    const targets = await this.validTargets(input.providers)
    assertReplyTarget(input.reply?.target, targets)
    const attachments = attachmentsOf(input)
    assertMediaAllowed(targetProviders(targets), attachments, input.options)

    const scheduledAt = input.scheduledAt?.trim() || null
    if (scheduledAt) {
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(scheduledAt))
        throw new Error(workspaceQueueErrors.utcTimestamp)
      if (!isRealTimestamp(scheduledAt))
        throw new UserFacingError(workspaceQueueErrors.invalidTime)
      if (scheduledAt <= now())
        throw new Error(workspaceQueueErrors.scheduledFuture)
    }

    const status = scheduledAt ? 'scheduled' as const : 'draft' as const
    const accountId = await ensureAccount()
    const postUuid = uuid()
    const createdAt = now()

    const stored: StoredContent = {}
    if (input.reply) stored.reply = input.reply
    if (input.title?.trim()) stored.title = input.title.trim()
    if (input.external?.uri && input.external.title) stored.external = input.external
    const savedVariants = sanitizeVariants(input.variants)
    if (savedVariants) stored.variants = savedVariants
    const savedOptions = sanitizePostOptions(input.options)
    if (savedOptions) stored.options = savedOptions
    if (attachments?.length) stored.media = await storeAttachments(postUuid, attachments)

    const column = await contentColumn()
    const timezone = await workspace.timezone()
    return (tx) => {
      const existing = submission && findPostSubmission(submission, tx)
      if (existing) return existing

      tx.insertInto('posts').values({
        uuid: postUuid,
        title: input.title?.trim() || body.slice(0, 80),
        body,
        status,
        [column]: Object.keys(stored).length ? JSON.stringify(stored) : null,
        scheduled_at: scheduledAt,
        timezone,
        source: submission && !submission.origin ? 'api' : 'composer',
        account_id: accountId,
        created_at: createdAt,
        updated_at: createdAt,
      }).execute()

      const post = tx.selectFrom('posts').select(['id']).where('uuid', '=', postUuid).executeTakeFirstOrThrow()
      const receipt: QueueReceipt = { postId: Number(post.id), status, scheduledAt }
      this.writePlaceholders(receipt.postId, targets, status, scheduledAt, createdAt, tx)
      if (submission) {
        tx.insertInto('post_submissions').values({
          request_key: submission.requestKey,
          fingerprint: submission.fingerprint,
          receipt: JSON.stringify(receipt),
          created_at: createdAt,
          updated_at: createdAt,
        }).execute()
        if (!submission.origin) postWebhooks.enqueue(tx, 'post.created', receipt)
      }
      return receipt
    }
  }

  /**
   * Assign one time per network. Targets on the same network share a post
   * (or thread) so they never take more than one slot.
   */
  async enqueueAtNextSlot(input: SaveQueueInput & { texts?: readonly string[] }, draftId?: number) {
    if (input.scheduledAt) throw new UserFacingError(workspaceQueueErrors.slotOrTime)
    const bodies = (input.texts ?? [input.text]).map(body => body.trim()).filter(Boolean)
    if (!bodies.length) throw new UserFacingError(workspaceQueueErrors.missingText)
    if (input.texts && bodies.length < 2) throw new UserFacingError(workspaceQueueErrors.threadLength)

    const column = await contentColumn()
    const draft = draftId ? await this.findActionable(draftId) : null
    if (draft && draft.status !== 'draft') throw new UserFacingError(workspaceQueueErrors.slotDraftOnly)
    if (draft && Boolean(draft.thread_key) !== Boolean(input.texts))
      throw new UserFacingError(workspaceQueueErrors.keepDraftFormat)
    const accountId = draft ? Number(draft.account_id) : await ensureAccount()
    const targets = input.texts ? await this.threadTargets(input.providers) : await this.validTargets(input.providers)
    assertReplyTarget(parseStoredContent(draft?.[column])?.reply?.target, targets)
    const networks = targetProviders(targets)
    const drafts: any[] = draft?.thread_key ? await this.threadPosts(draft.thread_key) : draft ? [draft] : []
    const supplied = attachmentsOf(input)
    const storedDraft = parseStoredContent(drafts[0]?.[column])
    const keptMedia = supplied === undefined ? storedDraft?.media : undefined
    const hydrated = keptMedia?.length ? await hydrateStoredContent(drafts[0][column]) : undefined
    const attachments = hydrated?.video ? [hydrated.video] : hydrated?.media ?? supplied
    assertMediaAllowed(networks, attachments, input.options === undefined ? storedDraft?.options : input.options)
    const stagedMedia = new Map<SocialProvider, StoredContent['media']>()

    try {
      for (const [index, provider] of networks.entries()) {
        // Copies can be edited, published, and deleted independently.
        if (index === 0 && keptMedia?.length) continue
        if (attachments?.length) stagedMedia.set(provider, await storeAttachments(uuid(), attachments))
      }

      const result = await database.transaction((tx: typeof database) => {
        const clock = new Date()
        const at = clock.toISOString().slice(0, 19).replace('T', ' ')
        const row = tx.selectFrom('accounts').select('timezone').where('id', '=', accountId).executeTakeFirstOrThrow()
        const timezone = isValidTimeZone(row.timezone) ? row.timezone : defaultTimeZone()
        const slots = listPostingSlots(accountId, tx)
        const current = draft?.thread_key
          ? this.threadPosts(draft.thread_key, tx)
          : draft ? [tx.selectFrom('posts').selectAll().where('id', '=', draft.id).executeTakeFirst()] : []
        if (current.length !== drafts.length
          || drafts.some((before, index) => {
            const after = current[index]
            return !after || after.id !== before.id || after.status !== 'draft'
              || after.updated_at !== before.updated_at || after.body !== before.body || after[column] !== before[column]
          })
          || (draft?.thread_key && this.pendingThreadRemoval(draft.thread_key, tx)))
          throw new UserFacingError(workspaceQueueErrors.draftChanged, 'queue_post_changed')

        const queued = networks.map((provider, groupIndex) => {
          const times = tx.selectFrom('posts').select('scheduled_at').where('account_id', '=', accountId)
            .where('scheduled_at', '>=', at.slice(0, 16) + ':00')
            .whereRaw(raw`(status IN ('scheduled', 'publishing') OR (status = 'archived' AND queue_undo_status = 'scheduled' AND queue_undo_until > ${at}))`)
            .whereRaw(raw`EXISTS (SELECT 1 FROM post_targets WHERE post_id = posts.id AND provider = ${provider})`)
            .execute() as Array<{ scheduled_at: string }>
          const occupied = new Set(times.map(item => item.scheduled_at.slice(0, 16)))
          const scheduledAt = nextPostingSlot(slots.filter(slot => slot.provider === provider), timezone, clock, occupied)
          if (!scheduledAt)
            throw new UserFacingError(workspaceText('workspace.queueErrors.weeklySlot', { provider: providerName(provider) }))

          const threadKey = input.texts ? (groupIndex === 0 ? draft?.thread_key : null) ?? uuid() : null
          const networkTargets = targets.filter(target => target.provider === provider)
          const postIds = bodies.map((body, index) => {
            const original = drafts[index]
            const stored = parseStoredContent(original?.[column]) ?? {}
            if (index === 0) {
              if (input.title?.trim()) stored.title = input.title.trim()
              else delete stored.title
              if (input.external?.uri && input.external.title) stored.external = input.external
              else delete stored.external
              stored.media = (groupIndex === 0 ? keptMedia : undefined) ?? stagedMedia.get(provider)
              stored.variants = input.texts ? undefined : resolveStoredVariants(input.variants, stored.variants) ?? undefined
            }
            const options = input.options === undefined ? stored.options : input.options
            stored.options = threadPostOptions(index, sanitizePostOptions(options))
            const values = {
              title: stored.title || body.slice(0, 80),
              body,
              status: 'scheduled',
              [column]: JSON.stringify(stored),
              scheduled_at: scheduledAt,
              timezone,
              thread_key: threadKey,
              updated_at: at,
            }
            let id: number
            if (groupIndex === 0 && original) {
              id = Number(original.id)
              tx.updateTable('posts').set(values).where('id', '=', id).execute()
              tx.deleteFrom('post_targets').where('post_id', '=', id).execute()
            }
            else {
              const postUuid = uuid()
              tx.insertInto('posts').values({ ...values, uuid: postUuid, source: 'composer', account_id: accountId, created_at: at }).execute()
              id = Number(tx.selectFrom('posts').select('id').where('uuid', '=', postUuid).executeTakeFirstOrThrow().id)
            }
            this.writePlaceholders(id, networkTargets, 'scheduled', scheduledAt, at, tx)
            return id
          })
          return { provider, scheduledAt, postIds }
        })

        for (const removed of drafts.slice(bodies.length)) this.deletePostRows(tx, Number(removed.id))
        const first = queued[0]!
        return { status: 'scheduled' as const, postId: first.postIds[0]!, scheduledAt: first.scheduledAt, slots: queued }
      })
      if (drafts[0] && !keptMedia) await this.removeStoredMedia(drafts[0])
      for (const removed of drafts.slice(bodies.length)) await this.removeStoredMedia(removed)
      return result
    }
    catch (error) {
      for (const media of stagedMedia.values()) await removeMediaFiles(media)
      throw error
    }
  }

  /**
   * Save a thread as one post per segment, sharing a time, targets and
   * thread key. A draft can be opened again before it gets a publishing time.
   */
  async saveThread(input: QueueThreadInput): Promise<SavedQueueThread> {
    return this.writeThread(input)
  }

  async updateThread(id: number, input: QueueThreadInput): Promise<SavedQueueThread> {
    const post = await this.findActionable(id)
    if (!post.thread_key) throw new UserFacingError(workspaceQueueErrors.notThread)
    return this.writeThread(input, post)
  }

  private threadPosts(threadKey: string, tx = database) {
    return tx.selectFrom('posts').selectAll().where('thread_key', '=', threadKey).where('status', '!=', 'archived')
      .orderBy('id', 'asc').execute()
  }

  private async writeThread(input: QueueThreadInput, original?: any): Promise<SavedQueueThread> {
    const segments = input.texts.map(text => String(text).trim()).filter(Boolean)
    if (segments.length < 2) throw new UserFacingError(workspaceQueueErrors.threadLength)
    const targets = await this.threadTargets(input.providers)
    const attachments = attachmentsOf(input)
    const providers = targetProviders(targets)

    const scheduledAt = input.scheduledAt?.trim() || null
    if (scheduledAt) {
      if (scheduledAt.length !== 19 || !isRealTimestamp(scheduledAt))
        throw new UserFacingError(workspaceQueueErrors.invalidTime)
      if (scheduledAt <= now()) throw new UserFacingError(workspaceQueueErrors.chooseFuture)
    }
    const status = scheduledAt ? 'scheduled' : 'draft'
    const accountId = original?.account_id ?? await ensureAccount()
    const threadKey = original?.thread_key ?? uuid()
    const options = sanitizePostOptions(input.options)
    const column = await contentColumn()
    const timezone = original?.timezone ?? await workspace.timezone()
    const storedLead = original ? parseStoredContent(await storedContentOf((await this.threadPosts(threadKey))[0] ?? original)) : null
    const effectiveOptions = input.options === undefined ? storedLead?.options : options
    if (attachments === undefined) assertSavedVideoAllowed(providers, storedLead, effectiveOptions)
    else assertMediaAllowed(providers, attachments, effectiveOptions)
    const media = attachments?.length ? await storeAttachments(threadKey, attachments) : undefined
    const write = (tx: typeof database) => {
      const existing: any[] = original ? this.threadPosts(threadKey, tx) : []
      if (original) {
        const current = existing.find(row => row.id === original.id)
        if (!current || current.updated_at !== original.updated_at || current.scheduled_at !== original.scheduled_at
          || existing.some(row => row.status !== 'draft' && row.status !== 'scheduled') || this.pendingThreadRemoval(threadKey, tx))
          throw new UserFacingError(workspaceQueueErrors.threadChanged, 'queue_post_changed')
      }

      const at = now()
      const postIds = segments.map((body, index) => {
        const row = existing[index]
        const stored: StoredContent = parseStoredContent(row?.[column]) ?? {}
        if (input.options !== undefined || !row) {
          const segmentOptions = threadPostOptions(index, options)
          if (segmentOptions) stored.options = segmentOptions
          else delete stored.options
        }
        if (index === 0) {
          if (input.title !== undefined) {
            if (input.title?.trim()) stored.title = input.title.trim()
            else delete stored.title
          }
          if (input.external !== undefined) {
            if (input.external?.uri && input.external.title) stored.external = input.external
            else delete stored.external
          }
          if (attachments !== undefined) {
            if (media?.length) stored.media = media
            else delete stored.media
          }
        }
        const values = {
          title: stored.title || body.slice(0, 80),
          body,
          status,
          [column]: Object.keys(stored).length ? JSON.stringify(stored) : null,
          scheduled_at: scheduledAt,
          updated_at: at,
        }
        let id: number
        if (row) {
          id = Number(row.id)
          tx.updateTable('posts').set(values).where('id', '=', id).execute()
          tx.deleteFrom('post_targets').where('post_id', '=', id).execute()
        }
        else {
          const postUuid = uuid()
          tx.insertInto('posts').values({
            ...values, uuid: postUuid, timezone, source: 'composer', thread_key: threadKey, account_id: accountId, created_at: at,
          }).execute()
          id = Number(tx.selectFrom('posts').select('id').where('uuid', '=', postUuid).executeTakeFirstOrThrow().id)
        }
        this.writePlaceholders(id, targets, status, scheduledAt, at, tx)
        return id
      })

      const removed = existing.slice(segments.length)
      for (const row of removed) this.deletePostRows(tx, Number(row.id))
      return { postIds, unlinked: attachments !== undefined && existing[0] ? [existing[0], ...removed] : removed }
    }
    let result: ReturnType<typeof write>
    try {
      result = await database.transaction(write)
    }
    catch (error) {
      await removeMediaFiles(media)
      throw error
    }
    for (const row of result.unlinked) await this.removeStoredMedia(row)
    return { postIds: result.postIds, status, scheduledAt }
  }

  /** Capture the whole thread and its actual account targets from one snapshot. */
  async repeatSource(id: number, accountId: number) {
    const column = await contentColumn()
    const source = await database.transaction((tx: typeof database) => {
      const post = tx.selectFrom('posts').selectAll().where('id', '=', id).where('account_id', '=', accountId).executeTakeFirst()
      if (!post || post.status === 'archived' || post.status === 'publishing')
        throw new UserFacingError(workspaceQueueValidation.repeatSourceUnavailable)
      const rows: any[] = post.thread_key ? this.threadPosts(post.thread_key, tx) : [post]
      if (rows.some(row => row.status === 'publishing') || (post.thread_key && this.pendingThreadRemoval(post.thread_key, tx)))
        throw new UserFacingError(workspaceQueueValidation.repeatThreadUnavailable)
      const sourceTargets: Array<{ id: number, provider: SocialProvider, social_identity_id: number | null, archived_account: string | null }> = tx
        .selectFrom('post_targets').select(['id', 'provider', 'social_identity_id', 'archived_account'])
        .where('post_id', 'in', rows.map(row => row.id)).execute()
      const targets = targetsOf(bindRestoredTargets(tx, sourceTargets))
      const segments: RecurringSegment[] = rows.map(row => ({ title: row.title || row.body.slice(0, 80), body: row.body, content: row[column] || null }))
      return { segments, targets }
    }, sqliteWriteOptions())
    const targets = await this.validTargets(source.targets.map(targetKey))
    return { segments: source.segments as RecurringSegment[], targets }
  }

  /** Write an occurrence and its placeholders in the rule's transaction. */
  writeRecurringOccurrence(tx: typeof database, accountId: number, timezone: string, scheduledAt: string, segments: RecurringSegment[], targets: PublishTarget[]): void {
    const at = now()
    const threadKey = segments.length > 1 ? uuid() : null
    for (const segment of segments) {
      const postUuid = uuid()
      tx.insertInto('posts').values({
        ...segment, uuid: postUuid, account_id: accountId, timezone, scheduled_at: scheduledAt,
        thread_key: threadKey, status: 'scheduled', source: 'composer', created_at: at, updated_at: at,
      }).execute()
      const post = tx.selectFrom('posts').select('id').where('uuid', '=', postUuid).executeTakeFirstOrThrow()
      this.writePlaceholders(Number(post.id), targets, 'scheduled', scheduledAt, at, tx)
    }
  }

  /** Recent posts with their per-provider targets, newest first. */
  async list(limit = QUEUE_PAGE_SIZE): Promise<QueueItemView[]> {
    return (await this.listPage({ limit })).items
  }

  /**
   * One page of the queue, newest first, and the cursor for the page after
   * it. The list used to stop at fifty posts with nothing to say there were
   * more. Paged by id, which never changes and is in creation order, so a
   * post added while the owner scrolls cannot shift or repeat a row.
   */
  async listPage(options: { before?: number | null, limit?: number, search?: string, calendar?: { from: string, to: string } } = {}): Promise<{ items: QueueItemView[], nextCursor: number | null }> {
    const limit = Math.min(MAX_QUEUE_PAGE_SIZE, Math.max(1, Math.floor(Number(options.limit) || QUEUE_PAGE_SIZE)))
    // Before any row is read: content an older version parked in `notes`
    // has to be in place first.
    await contentColumn()
    let query = database
      .selectFrom('posts')
      .selectAll()
      .where('status', '!=', 'archived')
    if (options.before) query = query.where('id', '<', Number(options.before))
    if (options.calendar) {
      // The caller groups by its workspace time zone. Include the adjacent
      // UTC dates so the range covers local days at either end of the offset.
      const from = new Date(Date.parse(options.calendar.from) - 86_400_000).toISOString().slice(0, 10) + ' 00:00:00'
      const to = new Date(Date.parse(options.calendar.to) + 86_400_000).toISOString().slice(0, 10) + ' 00:00:00'
      query = query.whereRaw(raw`COALESCE(scheduled_at, published_at) >= ${from} AND COALESCE(scheduled_at, published_at) < ${to}`)
    }
    const search = options.search?.trim().slice(0, 200)
    if (search) {
      const pattern = `%${search.replace(/[!%_]/g, character => `!${character}`)}%`
      query = query.whereRaw(raw`(
        lower(body) LIKE lower(${pattern}) ESCAPE '!'
        OR lower(title) LIKE lower(${pattern}) ESCAPE '!'
        OR EXISTS (
          SELECT 1 FROM json_each(CASE WHEN json_valid(content) THEN json_extract(content, '$.variants') END)
          WHERE type = 'text' AND lower(value) LIKE lower(${pattern}) ESCAPE '!'
        )
      )`)
    }

    // One more than asked for: its presence is how we know there is a next page.
    const fetched = await query.orderBy('id', 'desc').limit(limit + 1).execute()
    const posts = fetched.slice(0, limit)
    const nextCursor = fetched.length > limit ? Number(posts[posts.length - 1].id) : null

    if (posts.length === 0)
      return { items: [], nextCursor: null }

    const postIds = posts.map((post: any) => post.id)
    const threadKeys = [...new Set(posts.map((post: any) => post.thread_key).filter(Boolean))]
    const [targets, segments] = await Promise.all([
      database
        .selectFrom('post_targets')
        .selectAll()
        .where('post_id', 'in', postIds)
        .execute(),
      threadKeys.length
        ? database.selectFrom('posts').select(['id', 'thread_key']).where('thread_key', 'in', threadKeys)
            .where('status', '!=', 'archived').orderBy('id', 'asc').execute()
        : Promise.resolve([]),
    ])

    // Handles for the accounts these targets name — disconnected ones included,
    // since a published post still went out through them.
    const identityIds = [...new Set(targets.map((target: any) => Number(target.social_identity_id)).filter(Boolean))]
    const [identities, segmentTargets] = await Promise.all([
      identityIds.length
        ? database.selectFrom('social_identities').select(['id', 'handle', 'auth_transport']).where('id', 'in', identityIds).execute()
        : Promise.resolve([]),
      segments.length
        ? database.selectFrom('post_targets').select(['post_id', 'status']).where('post_id', 'in', segments.map((row: any) => row.id)).execute()
        : Promise.resolve([]),
    ])
    const handles = new Map<number, string>(identities.map((row: any) => [Number(row.id), String(row.handle)]))
    const browserIdentities = new Set(identities.filter((row: any) => row.auth_transport === 'browser').map((row: any) => Number(row.id)))
    const nativeX = supportsLocalTwitterBrowser()
    const checkable = targets.some((target: any) => target.provider === 'twitter'
      && (target.status === 'published' || (nativeX && target.status === 'failed'))
      && (target.archived_account || browserIdentities.has(Number(target.social_identity_id))))
    const receipts: Array<{ post_id: number, handle: string, state: string, remote_id: string | null, deleted_at: string | null, delete_token: string | null }> =
      checkable ? await database.selectFrom('twitter_browser_dispatches').select(['post_id', 'handle', 'state', 'remote_id', 'deleted_at', 'delete_token'])
        .where('post_id', 'in', postIds).where('state', 'in', ['submitting', 'published']).execute() : []
    const browserReceipts = new Map(receipts.map(receipt => [`${receipt.post_id}:${receipt.handle}`, receipt]))

    // Threads on this page: each segment's position, and where a resume
    // would start, from every segment of the thread (not only this page's).
    const threadInfo = new Map<string, { ids: number[], resumeFrom: number | null }>()
    if (threadKeys.length) {
      const failedPostIds = new Set(segmentTargets.filter((target: any) => target.status === 'failed').map((target: any) => Number(target.post_id)))
      const idsByKey = new Map<string, number[]>()
      for (const row of segments) {
        const key = String(row.thread_key)
        const list = idsByKey.get(key)
        if (list) list.push(Number(row.id))
        else idsByKey.set(key, [Number(row.id)])
      }
      for (const key of threadKeys) {
        const ids = idsByKey.get(String(key)) ?? []
        const first = ids.findIndex(id => failedPostIds.has(id))
        threadInfo.set(String(key), { ids, resumeFrom: first === -1 ? null : first + 1 })
      }
    }

    const column = await contentColumn()
    const items = posts.map((post: any): QueueItemView => {
      const stored = parseStoredContent(post[column])
      return {
        id: Number(post.id),
        title: post.title || null,
        body: String(post.body || ''),
        status: String(post.status),
        scheduledAt: post.scheduled_at || null,
        publishedAt: post.published_at || null,
        createdAt: String(post.created_at),
        hasImage: Boolean(stored?.media?.some(item => item.mimeType !== 'video/mp4')),
        hasVideo: Boolean(stored?.media?.some(item => item.mimeType === 'video/mp4')),
        hasLink: Boolean(stored?.external),
        partial: String(post.status) === 'published'
          && targets.some((target: any) => Number(target.post_id) === Number(post.id) && target.status === 'failed'),
        thread: post.thread_key && threadInfo.has(String(post.thread_key))
          ? {
              position: threadInfo.get(String(post.thread_key))!.ids.indexOf(Number(post.id)) + 1,
              length: threadInfo.get(String(post.thread_key))!.ids.length,
              resumeFrom: threadInfo.get(String(post.thread_key))!.resumeFrom,
            }
          : null,
        providers: targets
          .filter((target: any) => Number(target.post_id) === Number(post.id))
          .map((target: any): QueueTargetView => {
            const identityId = Number(target.social_identity_id) || null
            const archived = target.archived_account ? JSON.parse(target.archived_account) : null
            const handle = identityId ? handles.get(identityId) || null : archived?.handle ?? null
            const browser = target.provider === 'twitter'
              && (identityId ? browserIdentities.has(identityId) : archived?.transport === 'browser')
            const receipt = browser ? browserReceipts.get(`${post.id}:${handle?.toLowerCase()}`) : undefined
            const review = nativeX && target.status === 'failed' && receipt?.state === 'submitting'
            const published = target.status === 'published' && receipt?.state === 'published' && receipt.remote_id === target.remote_uri
            const deleted = published && Boolean(receipt.deleted_at)
            const deletePending = published && !deleted && Boolean(receipt.delete_token)
            return {
              provider: target.provider,
              identityId,
              handle,
              ...(review && { xBrowserReview: Number(target.id) }),
              ...(nativeX && published && !deleted && !deletePending && { xBrowserDelete: Number(target.id) }),
              ...(deleted && { xBrowserDeleted: true }),
              ...(deletePending && { xBrowserDeletionPending: true }),
              target: targetKey({ provider: target.provider, identityId }),
              status: String(target.status),
              remoteUri: target.remote_uri || null,
              remoteUrl: deleted ? null : target.remote_url || (published ? `https://x.com/${handle}/status/${target.remote_uri}` : null),
              failureReason: archived && target.status !== 'published' ? restoredTargetRecoveryText(archived.handle) : publicationFailureText(target.failure_reason),
              attempts: Number(target.attempts) || 0,
              ...(target.first_comment_status && { firstComment: {
                targetId: Number(target.id),
                status: target.first_comment_status,
                error: target.first_comment_status === 'uncertain' ? workspaceFirstCommentErrors.unconfirmed : target.first_comment_error || null,
              } }),
              nextAttemptAt: target.status === 'failed' && target.next_attempt_at ? `${String(target.next_attempt_at).replace(' ', 'T')}Z` : null,
            }
          }),
      }
    })

    return { items, nextCursor }
  }

  /** Delete a draft, scheduled, or failed post along with its targets. */
  async remove(id: number): Promise<void> {
    const post = await this.findActionable(id)
    await database.transaction((tx: typeof database) => {
      const unchanged = tx.selectFrom('posts').select('id').where('id', '=', post.id).where('status', '=', post.status).executeTakeFirst()
      if (!unchanged) throw new UserFacingError(workspaceQueueErrors.removalChanged, 'queue_removal_changed')
      if (post.thread_key && tx.selectFrom('thread_publish_claims').select('id').where('thread_key', '=', post.thread_key).executeTakeFirst())
        throw new AlreadyPublishingError()
      this.deletePostRows(tx, Number(post.id))
    })
    await this.removeStoredMedia(post)
  }

  /** Remove posts from the active queue while keeping the original records for Undo. */
  async removeWithUndo(ids: readonly number[]): Promise<QueueRemovalReceipt> {
    return database.transaction((tx: typeof database) => {
      const posts = tx.selectFrom('posts').select(['id', 'status', 'thread_key']).where('id', 'in', ids).execute() as Pick<ScheduledRow, 'id' | 'status' | 'thread_key'>[]
      if (posts.length !== ids.length || posts.some(post => !ACTIONABLE.has(post.status)))
        throw new UserFacingError(workspaceQueueErrors.removalStatus, 'queue_removal_changed')
      const threads = [...new Set(posts.map(post => post.thread_key).filter(Boolean))]
      if (threads.length && (tx.selectFrom('thread_publish_claims').select('id').where('thread_key', 'in', threads).executeTakeFirst()
        || tx.selectFrom('posts').select('id').where('thread_key', 'in', threads).where('status', '=', 'publishing').executeTakeFirst()))
        throw new UserFacingError(workspaceQueueErrors.removalPublishing, 'queue_removal_changed')
      const token = uuid()
      const until = expiresAt(QUEUE_UNDO_SECONDS)!
      const at = now()
      for (const post of posts) {
        tx.updateTable('posts').set({
          status: 'archived',
          queue_undo_token: token,
          queue_undo_until: until,
          queue_undo_status: post.status,
          updated_at: at,
        }).where('id', '=', post.id).execute()
      }
      return { token, count: posts.length, expiresAt: `${until.replace(' ', 'T')}Z` }
    })
  }

  async pendingRemovals(): Promise<QueueRemovalReceipt[]> {
    const rows: { queue_undo_token: string, queue_undo_until: string }[] = await database.selectFrom('posts')
      .select(['queue_undo_token', 'queue_undo_until']).where('status', '=', 'archived')
      .where('queue_undo_until', '>', now()).execute()
    const receipts = new Map<string, QueueRemovalReceipt>()
    for (const row of rows) {
      const token = row.queue_undo_token
      if (!token) continue
      const receipt = receipts.get(token)
      if (receipt) receipt.count += 1
      else receipts.set(token, { token, count: 1, expiresAt: `${row.queue_undo_until.replace(' ', 'T')}Z` })
    }
    return [...receipts.values()]
  }

  async restoreRemoval(token: string): Promise<{ count: number }> {
    return database.transaction((tx: typeof database) => {
      const at = now()
      const posts: { id: number, queue_undo_status: string | null }[] = tx.selectFrom('posts').select(['id', 'queue_undo_status'])
        .where('status', '=', 'archived').where('queue_undo_token', '=', token).where('queue_undo_until', '>', at).execute()
      if (!posts.length)
        throw new UserFacingError(workspaceQueueErrors.undoUnavailable, 'queue_undo_unavailable')
      for (const post of posts) {
        if (!post.queue_undo_status || !ACTIONABLE.has(post.queue_undo_status))
          throw new UserFacingError(workspaceQueueErrors.undoFailed, 'queue_undo_unavailable')
        tx.updateTable('posts').set({
          status: post.queue_undo_status,
          queue_undo_token: null,
          queue_undo_until: null,
          queue_undo_status: null,
          updated_at: at,
        }).where('id', '=', post.id).execute()
      }
      return { count: posts.length }
    })
  }

  /** Permanently delete expired removals. An ordinary archived post has no undo deadline. */
  async pruneExpiredRemovals(): Promise<number> {
    await contentColumn()
    const at = now()
    const posts = await database.selectFrom('posts').selectAll().where('status', '=', 'archived')
      .where('queue_undo_until', '<=', at).orderBy('queue_undo_until', 'asc').limit(200).execute()
    let removed = 0
    for (const post of posts) {
      try {
        await this.removeStoredMedia(post, true)
        removed += await database.transaction((tx: typeof database) => {
          const expired = tx.selectFrom('posts').select('id').where('id', '=', post.id).where('status', '=', 'archived')
            .where('queue_undo_until', '<=', at).executeTakeFirst()
          if (!expired) return 0
          this.deletePostRows(tx, Number(post.id))
          return 1
        })
      }
      catch (error) {
        log.warn(`[postline] could not finish deleting queue post ${post.id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return removed
  }

  private deletePostRows(tx: typeof database, id: number): void {
    tx.deleteFrom('post_targets').where('post_id', '=', id).execute()
    tx.deleteFrom('posts').where('id', '=', id).execute()
  }

  async status(id: number): Promise<string | null> {
    const post = await database.selectFrom('posts').select(['status']).where('id', '=', id).executeTakeFirst()
    return post?.status ?? null
  }

  async previewImage(id: number, index: number): Promise<Response | null> {
    const post = await this.findActionable(id)
    const image = parseStoredContent(await storedContentOf(post))?.media?.[index]
    return image?.path && image.mimeType !== 'video/mp4' ? storedImageResponse(image.path, 'private, no-store') : null
  }

  async previewVideo(id: number, range: string | null): Promise<Response | null> {
    const post = await this.findActionable(id)
    if (Number(post.account_id) !== await ensureAccount()) return null
    const [video, extra] = parseStoredContent(await storedContentOf(post))?.media ?? []
    return !extra && video?.path && video.mimeType === 'video/mp4' ? storedVideoResponse(video.path, range) : null
  }

  /**
   * Full editable state for one draft/scheduled/failed post, for prefilling
   * the composer. Media is described (present/kind), not returned as bytes —
   * the composer keeps the existing image unless the user replaces/removes it.
   */
  async get(id: number): Promise<QueueEditView> {
    const post = await this.findActionable(id)
    const rows = await database
      .selectFrom('post_targets')
      .select(['provider', 'social_identity_id'])
      .where('post_id', '=', post.id)
      .where('archived_account', 'is', null)
      .execute()
    const targets = targetsOf(rows)

    const segments: Array<{ id: number, body: string, status: string }> = post.thread_key ? await this.threadPosts(post.thread_key) : []
    const thread = segments.length > 1 && segments.every(segment => segment.status === 'draft' || segment.status === 'scheduled')
      ? { postIds: segments.map(segment => Number(segment.id)), texts: segments.map(segment => segment.body) }
      : null
    const lead = thread ? segments[0] : post
    const stored = parseStoredContent(await storedContentOf(lead))
    const media = stored?.media?.[0]
    const video = media?.mimeType === 'video/mp4' ? media : undefined
    return {
      id: Number(post.id),
      text: String(post.body || ''),
      title: stored?.title || null,
      status: String(post.status),
      scheduledAt: post.scheduled_at || null,
      providers: targetProviders(targets),
      targets: targets.map(targetKey),
      external: stored?.external || null,
      image: media && !video ? { kind: media.path ? 'file' : 'url', url: media.url || null } : null,
      images: (video ? [] : stored?.media ?? []).map((item, index) => ({
        kind: item.path ? 'file' as const : 'url' as const,
        url: item.url || null,
        altText: item.altText || null,
        previewUrl: item.path ? `/api/postline/queue/image?id=${lead.id}&index=${index}` : null,
      })),
      video: video?.path ? { altText: video.altText || null, previewUrl: `/api/postline/queue/video?id=${lead.id}` } : null,
      variants: sanitizeVariants(stored?.variants) || null,
      options: sanitizePostOptions(stored?.options) || null,
      thread,
    }
  }

  /**
   * Update a draft/scheduled/failed post in place: text, title, providers,
   * schedule, link card, and image. `image` semantics — undefined keeps the
   * existing media, null removes it, an object replaces it. Placeholder
   * targets are rebuilt to match the new target set.
   */
  async update(id: number, input: UpdateQueueInput): Promise<{ postId: number, status: 'draft' | 'scheduled' }> {
    const post = await this.findActionable(id)

    const body = input.text.trim()
    if (!body)
      throw new Error(workspaceQueueErrors.missingText)

    const targets = await this.validTargets(input.providers)
    const attachments = attachmentsOf(input)
    const providers = targetProviders(targets)

    const scheduledAt = input.scheduledAt?.trim() || null
    if (scheduledAt) {
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(scheduledAt))
        throw new Error(workspaceQueueErrors.utcTimestamp)
      if (!isRealTimestamp(scheduledAt))
        throw new UserFacingError(workspaceQueueErrors.invalidTime)
      if (scheduledAt <= now())
        throw new Error(workspaceQueueErrors.scheduledFuture)
    }

    const status = scheduledAt ? 'scheduled' as const : 'draft' as const
    const column = await contentColumn()
    const existing = parseStoredContent(post[column])
    assertReplyTarget(existing?.reply?.target, targets)
    const stored: StoredContent = {}
    if (existing?.reply) stored.reply = existing.reply
    if (input.title?.trim()) stored.title = input.title.trim()
    if (input.external?.uri && input.external.title) stored.external = input.external

    // Variants: replace / clear / keep, mirroring the media tri-state below.
    const updatedVariants = resolveStoredVariants(input.variants, existing?.variants)
    if (updatedVariants) stored.variants = updatedVariants
    const updatedOptions = input.options === undefined ? sanitizePostOptions(existing?.options) : sanitizePostOptions(input.options)
    if (updatedOptions) stored.options = updatedOptions
    assertMediaAllowed(providers, attachments, updatedOptions)

    // Media: replace / remove / keep. Replacing or removing drops the old files.
    if (attachments !== undefined) {
      if (attachments.length) stored.media = await storeAttachments(String(post.uuid), attachments)
    }
    else if (existing?.media?.length) {
      assertSavedVideoAllowed(providers, existing, updatedOptions)
      stored.media = existing.media
    }

    try {
      await database.transaction((tx: typeof database) => {
        const latest = tx.selectFrom('posts').select(['status', 'updated_at', 'scheduled_at']).where('id', '=', post.id).executeTakeFirst()
        if (!latest || latest.status !== post.status || latest.updated_at !== post.updated_at || latest.scheduled_at !== post.scheduled_at)
          throw new UserFacingError(workspaceQueueErrors.postChanged, 'queue_post_changed')
        const updatedAt = now()
        tx.updateTable('posts').set({
          title: input.title?.trim() || body.slice(0, 80),
          body,
          status,
          [column]: Object.keys(stored).length ? JSON.stringify(stored) : null,
          scheduled_at: scheduledAt,
          updated_at: updatedAt,
        }).where('id', '=', post.id).execute()
        tx.deleteFrom('post_targets').where('post_id', '=', post.id).execute()
        this.writePlaceholders(Number(post.id), targets, status, scheduledAt, updatedAt, tx)
      })
    }
    catch (error) {
      if (attachments !== undefined && stored.media?.length)
        await this.removeStoredMedia({ [column]: JSON.stringify({ media: stored.media }) })
      throw error
    }
    if (attachments !== undefined) await this.removeStoredMedia(post)

    return { postId: Number(post.id), status }
  }

  /** Apply the entire selection or leave its schedule untouched. */
  async reschedule(selection: readonly ScheduledSelection[], destination: ScheduleDestination): Promise<{ count: number }> {
    const timeZone = await workspace.timezone()
    return database.transaction((tx: typeof database) => {
      const at = now()
      const selected = tx.selectFrom('posts').select(['id', 'status', 'scheduled_at', 'thread_key'])
        .where('id', 'in', selection.map(post => post.id)).execute() as ScheduledRow[]
      const byId = new Map(selected.map(post => [Number(post.id), post]))
      const moves = new Map<number, string>()
      const threads = new Map<string, string>()
      const scheduleChanged = () => new UserFacingError(workspaceQueueErrors.scheduleChanged, 'queue_schedule_changed')

      for (const { id, scheduledAt } of selection) {
        const post = byId.get(id)
        if (!post || post.status !== 'scheduled' || !post.scheduled_at) throw scheduleChanged()
        const next = moveScheduledTime(scheduledAt, destination, timeZone)
        if (next <= at) throw new UserFacingError(workspaceQueueErrors.allTimesFuture)
        if (post.scheduled_at !== scheduledAt && post.scheduled_at !== next) throw scheduleChanged()

        if (!post.thread_key) {
          moves.set(id, next)
          continue
        }
        const threadTime = threads.get(post.thread_key)
        if (threadTime && threadTime !== next)
          throw new UserFacingError(workspaceQueueErrors.mixedThreadSchedule)
        if (threadTime) continue
        threads.set(post.thread_key, next)
        const segments = tx.selectFrom('posts').select(['id', 'status', 'scheduled_at'])
          .where('thread_key', '=', post.thread_key).execute() as ScheduledRow[]
        if (segments.some(segment => segment.status !== 'scheduled' || !segment.scheduled_at)) throw scheduleChanged()
        for (const segment of segments) moves.set(Number(segment.id), next)
      }

      for (const [id, scheduledAt] of moves) {
        const values = { scheduled_at: scheduledAt, updated_at: at }
        tx.updateTable('posts').set(values).where('id', '=', id).execute()
        tx.updateTable('post_targets').set(values).where('post_id', '=', id).where('status', '=', 'scheduled').execute()
      }
      return { count: moves.size }
    })
  }

  private async threadTargets(raw: readonly string[]): Promise<PublishTarget[]> {
    const parsed = await this.validTargets(raw)
    const x = parsed.filter(target => target.provider === 'twitter')
    const named = x.filter(target => target.identityId)
    // Pin the API default when it would otherwise run beside another
    // connection on X. A later default change must not send the thread twice.
    const targets = named.length && x.length > named.length && browserThreadAccounts(named).size
      ? [...parsed.filter(target => target.provider !== 'twitter'), ...await crosspost.resolve(x)]
      : parsed
    browserThreadAccounts(targets)
    return targets
  }

  /**
   * Narrow submitted targets to ones that can be queued: known networks, and
   * accounts that exist on that network and are still connected.
   *
   * A disconnected account is refused here rather than at publish time so the
   * user hears about it while they are still looking at the post — a schedule
   * that silently fails next Tuesday is the worse outcome. An account that only
   * needs reconnecting is accepted: there is time to fix it before it is due.
   */
  private async validTargets(raw: readonly string[]): Promise<PublishTarget[]> {
    const targets = parseTargets([...raw], crosspostProviders())
    if (targets.length === 0)
      throw new Error(workspaceQueueErrors.connectedNetwork)

    for (const target of targets) {
      if (!target.identityId) continue
      const row = await findIdentityRow(target.provider, target.identityId)
      if (!row || row.auth_status === 'revoked')
        throw unavailableAccountError(providerName(target.provider), row)
    }

    return targets
  }

  /** One placeholder `post_targets` row per target, carrying its account. */
  private writePlaceholders(
    postId: number,
    targets: readonly PublishTarget[],
    status: 'draft' | 'scheduled',
    scheduledAt: string | null,
    at: string,
    tx = database,
  ): void {
    for (const target of targets) {
      tx.insertInto('post_targets').values({
        uuid: uuid(),
        provider: target.provider,
        social_identity_id: target.identityId,
        status,
        scheduled_at: scheduledAt,
        post_id: postId,
        created_at: at,
        updated_at: at,
      }).execute()
    }
  }

  /**
   * Take a post for publishing, or fail if another run already has.
   *
   * Reading the status and then writing `publishing` is two steps, and two
   * runs can both pass the first before either does the second: the
   * scheduler's next tick, a "publish now" click, a second process. Both then
   * publish. So the claim is one statement that only changes a row still in
   * an actionable state, and the answer to "did I get it" is whether that
   * statement changed a row. SQLite runs one write at a time, so exactly one
   * caller sees 1.
   */
  private claim(tx: typeof database, post: { id: number | string, status: string }, expectedScheduledAt?: string): void {
    // From the exact state that was read: anything else means another run
    // moved the post in between.
    let claim = tx.updateTable('posts').set({
      status: 'publishing',
      updated_at: now(),
    }).where('id', '=', post.id).where('status', '=', post.status)
    if (expectedScheduledAt) claim = claim.where('scheduled_at', '=', expectedScheduledAt)
    const changed = affected(claim.execute())

    if (changed !== 1)
      throw new AlreadyPublishingError()
  }

  private pendingThreadRemoval(threadKey: string, tx = database) {
    return tx.selectFrom('posts').select('id').where('thread_key', '=', threadKey).where('status', '=', 'archived')
      .where('queue_undo_until', '>', now()).executeTakeFirst()
  }

  /**
   * Publish a draft, scheduled or failed post immediately. Also sends the
   * failed networks of a post that went out elsewhere: only targets still
   * pending or failed are published, so a network that already has the post
   * never gets it twice.
   */
  async publishNow(id: number, options: { retriesOnly?: boolean, expectedScheduledAt?: string } = {}): Promise<{ postId: number, results: CrosspostTargetResult[] }> {
    const expected = options.expectedScheduledAt
    const post = await this.findPublishable(id, expected)
    // A segment of a thread is never sent on its own: it would land outside
    // the thread. A scheduled thread is claimed whole and sent in order; one
    // that went out in part resumes from where each account stopped (#100, #255).
    if (post.thread_key) {
      const threadKey = String(post.thread_key)
      const { results } = await this.publisher.resumeThread(threadKey,
        expected ? { postId: Number(post.id), scheduledAt: expected } : undefined)
      if (results.length && results.every(result => result.ok)) {
        const [lead] = await this.threadPosts(threadKey)
        if (lead) await this.removePublishedImages(lead)
      }
      return { postId: Number(post.id), results }
    }
    const wasPublished = String(post.status) === 'published'
    // Read before the claim: a post whose image is gone is refused here, with
    // nothing changed, instead of being claimed and then failing halfway.
    const hydrated = await hydrateStoredContent(await storedContentOf(post)).catch((error: unknown) => {
      if (!options.retriesOnly || !isUnavailableStoredContent(error)) throw error
      return error
    })
    const prepared = await database.transaction((tx: typeof database) => {
      const pending: any[] = tx.selectFrom('post_targets').selectAll().where('post_id', '=', post.id)
        .where('status', 'in', ['draft', 'scheduled', 'failed']).execute()
      // Automatic retries only consider failed targets whose wait is over.
      const selected = options.retriesOnly ? pending.filter(row => row.status === 'failed' && isDue(row.next_attempt_at)) : pending
      if (options.retriesOnly && !selected.length) return null
      if (isUnavailableStoredContent(hydrated)) {
        this.holdUnavailableRetries(tx, post, selected, hydrated.message)
        return null
      }

      const content = hydrated
      const placeholders = bindRestoredTargets(tx, selected)
      const targets = targetsOf(placeholders)
      try {
        if (content?.replyTarget) assertReplyTarget(content.replyTarget, targets)
      }
      catch (error) {
        if (!options.retriesOnly || !(error instanceof InvalidQueuedReplyError)) throw error
        this.holdUnavailableRetries(tx, post, selected, error.message)
        return null
      }
      if (!targets.length) throw new UserFacingError(workspaceQueueErrors.noPendingTargets)
      if (content?.video) assertVideoAllowed(targetProviders(targets), Boolean(content.media?.length), content.options)

      // Send attempts belong to a specific account, even on the same network.
      const attemptsBefore = new Map<string, number>(
        placeholders.map(row => [recordKey(row.provider, row.social_identity_id), Number(row.attempts) || 0]),
      )
      this.claim(tx, post, expected)
      return { placeholders, targets, attemptsBefore, content }
    }, sqliteWriteOptions())
    if (!prepared) return { postId: id, results: [] }
    const { placeholders, targets, attemptsBefore, content } = prepared

    // The placeholders are kept, marked `publishing`, until the results are
    // in. They used to be deleted here, which meant a process that stopped
    // mid-publish left a post with no record of where it had been going and
    // no way to retry it. `recoverStranded` reads them.
    const placeholderIds = new Set<number>(placeholders.map((target: any) => Number(target.id)))
    for (const target of placeholders) {
      await database.updateTable('post_targets').set({ status: 'publishing', updated_at: now() }).where('id', '=', target.id).execute()
    }

    const results = await this.publisher.publishExisting(
      { id: Number(post.id), body: String(post.body) },
      targets,
      content,
    )

    const anyOk = results.some(result => result.ok)
    const finishedAt = now()

    // Providers that reject before reaching their own insert — an over-limit
    // body is checked first in every service — write no result row. Their
    // placeholder is already gone, so without this the target would vanish from
    // the queue entirely: no row, no failure reason, and the post still marked
    // published because some other network succeeded. Matched per account, so
    // one Bluesky account's row does not hide another's missing one.
    // The provider services insert fresh result rows, so the placeholders have
    // done their job.
    if (placeholderIds.size)
      await database.deleteFrom('post_targets').where('id', 'in', [...placeholderIds]).execute()

    const written = await database
      .selectFrom('post_targets')
      .select(['provider', 'social_identity_id'])
      .where('post_id', '=', post.id)
      .execute()
    const recorded = new Set(written.map((row: any) => recordKey(row.provider, row.social_identity_id)))
    for (const result of results) {
      if (recorded.has(recordKey(result.provider, result.identityId))) continue
      await database.insertInto('post_targets').values({
        uuid: uuid(),
        provider: result.provider,
        social_identity_id: result.identityId || null,
        status: 'failed',
        failure_reason: result.error || PUBLISHING_FAILED,
        post_id: post.id,
        created_at: finishedAt,
        updated_at: finishedAt,
      }).execute()
    }

    const retries = new Map<CrosspostTargetResult, string>()
    // Count the send on every network that failed, and say when it goes again.
    // A manual "publish now" counts too, so a network that keeps failing
    // stops being retried whoever was pressing the button.
    for (const result of results) {
      if (result.ok) continue
      const attempts = (attemptsBefore.get(recordKey(result.provider, result.identityId)) ?? 0) + 1
      const next = nextAttemptAt(result.retry, attempts)
      let failedRows = database.updateTable('post_targets')
        .set({ attempts, next_attempt_at: next })
        .where('post_id', '=', post.id)
        .where('provider', '=', result.provider)
        .where('status', '=', 'failed')
      failedRows = result.identityId
        ? failedRows.where('social_identity_id', '=', result.identityId)
        : failedRows.where('social_identity_id', 'is', null)
      await failedRows.execute()
      if (next) {
        retries.set(result, next)
        log.info(`[postline] post ${post.id} will be sent to ${result.target || result.provider} again at ${next} UTC (attempt ${attempts + 1} of ${MAX_ATTEMPTS})`)
      }
      else {
        // Nothing will send this again: it is the owner's now, so tell them.
        const name = result.provider === 'blog' ? workspaceText('workspace.alerts.blogTarget') : providerName(result.provider)
        const target = result.handle ? `${name} (${result.handle})` : name
        await alerts.raise({
          kind: 'post-failed',
          title: workspaceText('workspace.alerts.postFailed', { target }),
          body: workspaceText('workspace.alerts.postFailedBody', {
            reason: result.error || workspaceText('workspace.alerts.noFailureReason'),
            post: String(post.body).replace(/\s+/g, ' ').trim().slice(0, 120),
          }),
          link: '/queue',
          key: `post-failed:${post.id}:${recordKey(result.provider, result.identityId)}:${attempts}`,
        })
      }
    }

    for (const result of results) {
      if (result.ok)
        log.info(`[postline] post ${post.id} published to ${result.target || result.provider}`)
      else
        log.warn(`[postline] post ${post.id} failed on ${result.target || result.provider}: ${result.error || 'no reason given'}`)
    }

    // A retry of a post that already went out somewhere leaves it published
    // whatever the retry did, and keeps the time it first went out.
    const published = anyOk || wasPublished
    await database.transaction((tx: typeof database) => {
      tx.updateTable('posts').set({
        status: published ? 'published' : 'failed',
        ...(published && !post.published_at ? { published_at: finishedAt } : {}),
        updated_at: finishedAt,
      }).where('id', '=', post.id).execute()
      postWebhooks.enqueueAttempt(tx, Number(post.id), results, retries)
    })

    // The image is kept while any network still needs it. It used to be
    // removed as soon as one network succeeded, which left a failed network
    // with nothing to retry with.
    const stillFailed = await database
      .selectFrom('post_targets')
      .select(['id'])
      .where('post_id', '=', post.id)
      .where('status', '=', 'failed')
      .execute()
    if (published && stillFailed.length === 0) await this.removePublishedImages(post)

    return { postId: Number(post.id), results }
  }

  async linkXBrowserPost(targetId: number, observation: unknown): Promise<{ url: string }> {
    const observed = observation as { id?: unknown, authorHandle?: unknown, body?: unknown, postedAt?: unknown } | null
    if (!Number.isSafeInteger(targetId) || targetId < 1 || !observed || !xBrowserPostId(observed.id)
      || typeof observed.authorHandle !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(observed.authorHandle)
      || typeof observed.body !== 'string' || observed.body.length > 10000 || typeof observed.postedAt !== 'string')
      throw new UserFacingError(workspaceQueueErrors.xOpenOriginal)
    const { id, authorHandle, body, postedAt } = observed
    const time = Date.parse(postedAt)
    if (!Number.isFinite(time) || time > Date.now() + 60_000)
      throw new UserFacingError(workspaceQueueErrors.xUnverifiedDate)
    const handle = authorHandle.toLowerCase()
    const url = `https://x.com/${handle}/status/${id}`
    const accountId = await ensureAccount()
    await contentColumn()

    const settled = await database.transaction((tx: typeof database) => {
      const sessions = tx.selectFrom('twitter_browser_sessions')
        .select(['handle', 'needs_check', 'needs_layout_check'])
        .where('account_id', '=', accountId)
        .execute() as Array<{ handle: string | null, needs_check: boolean | number | null, needs_layout_check: boolean | number | null }>
      const matchedSession = sessions.find(row => row.handle?.toLowerCase() === handle)
      if (matchedSession) {
        if (matchedSession.needs_check || matchedSession.needs_layout_check)
          throw new UserFacingError(workspaceQueueErrors.xOriginalAccount)
      }
      else {
        const account = tx.selectFrom('accounts').select(['twitter_browser_handle', 'twitter_browser_needs_check', 'twitter_browser_needs_layout_check'])
          .where('id', '=', accountId).executeTakeFirst()
        if (account?.twitter_browser_handle?.toLowerCase() !== handle || account.twitter_browser_needs_check || account.twitter_browser_needs_layout_check)
          throw new UserFacingError(workspaceQueueErrors.xOriginalAccount)
      }
      const row = tx.selectFrom('post_targets').selectAll().where('id', '=', targetId)
        .where('provider', '=', 'twitter').where('status', '=', 'failed').executeTakeFirst()
      const [target] = row ? bindRestoredTargets(tx, [row]) : []
      const identityId = target?.social_identity_id
      const identity = identityId && tx.selectFrom('social_identities').select('id').where('id', '=', identityId)
        .where('provider', '=', 'twitter').where('auth_transport', '=', 'browser').where('handle', '=', handle).executeTakeFirst()
      const post = identity && tx.selectFrom('posts').selectAll().where('id', '=', target.post_id).where('account_id', '=', accountId)
        .where('status', 'in', ['failed', 'published']).executeTakeFirst()
      if (post?.thread_key && tx.selectFrom('thread_publish_claims').select('id').where('thread_key', '=', post.thread_key).executeTakeFirst())
        throw new AlreadyPublishingError()
      const receipt = post && tx.selectFrom('twitter_browser_dispatches').select(['uuid'])
        .where('post_id', '=', post.id).where('handle', '=', handle).where('state', '=', 'submitting').executeTakeFirst()
      if (!receipt) throw new UserFacingError(workspaceQueueErrors.xTargetChanged)

      const variants = parseStoredContent(post.content)?.variants
      const original = resolveVariantBody(String(post.body), 'twitter', { variants })
      const created = String(post.created_at).replace(' ', 'T')
      const earliest = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(created) ? created : `${created}Z`)
      if (body.normalize('NFC').replace(/\s+/g, ' ').trim() !== original.normalize('NFC').replace(/\s+/g, ' ').trim()
        || !Number.isFinite(earliest) || time + 1000 < earliest)
        throw new UserFacingError(workspaceQueueErrors.xWrongPost)
      const linked = tx.selectFrom('post_targets').select('id').where('provider', '=', 'twitter')
        .where('remote_uri', '=', id).where('post_id', '!=', post.id).executeTakeFirst()
      const recorded = tx.selectFrom('twitter_browser_dispatches').select('id')
        .where('remote_id', '=', id).where('post_id', '!=', post.id).executeTakeFirst()
      if (linked || recorded) throw new UserFacingError(workspaceQueueErrors.xAlreadyLinked)

      const at = now()
      tx.updateTable('twitter_browser_dispatches').set({ state: 'published', remote_id: id, updated_at: at })
        .where('uuid', '=', receipt.uuid).execute()
      const publishedAt = new Date(time).toISOString().slice(0, 19).replace('T', ' ')
      tx.updateTable('post_targets').set({
        status: 'published', published_at: publishedAt, remote_uri: id, remote_url: url,
        failure_reason: null, next_attempt_at: null, updated_at: at,
      })
        .where('id', '=', targetId).execute()
      tx.updateTable('posts').set({
        status: 'published', published_at: post.published_at ?? publishedAt, updated_at: at,
      }).where('id', '=', post.id).execute()
      postWebhooks.enqueueAttempt(tx, Number(post.id), [{
        ok: true, provider: 'twitter', target: targetKey({ provider: 'twitter', identityId: Number(identityId) }),
        identityId: Number(identityId), uri: id, url,
      }])
      return post
    }, sqliteWriteOptions())
    const pending = await database.selectFrom('post_targets').select('id').where('post_id', '=', settled.id)
      .where('status', 'in', ['draft', 'scheduled', 'publishing', 'failed']).executeTakeFirst()
    if (!pending) await this.removePublishedImages(settled)
    return { url }
  }

  private async removePublishedImages(post: any): Promise<void> {
    const stored = parseStoredContent(await storedContentOf(post))
    // Keep the source video available for repeats and workspace backups.
    await removeMediaFiles(stored?.media?.filter(item => item.mimeType !== 'video/mp4'))
  }

  private async removeStoredMedia(post: any, failOnError = false): Promise<void> {
    const stored = parseStoredContent(await storedContentOf(post))
    await removeMediaFiles(stored?.media, failOnError)
  }

  /**
   * Give back posts whose publish never finished.
   *
   * A post is claimed by setting it to `publishing`. If the process stops
   * before the results are written, nothing ever moves it on, and that state
   * can be neither retried, edited nor deleted. This finds posts that have
   * been `publishing` for longer than any publish takes and settles them.
   *
   * It never re-sends. A target with a result row went out, so its
   * placeholder is simply removed. A target with none may or may not have
   * reached the network, so it is marked failed with a reason that says to
   * check before retrying. Sending it again is the owner's decision.
   */
  async recoverStranded(olderThanMinutes = STRANDED_AFTER_MINUTES): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')
    let recovered = await recoverThreadClaims(cutoff)
    const stranded = await database
      .selectFrom('posts')
      .select(['id'])
      .where('status', '=', 'publishing')
      .where('updated_at', '<=', cutoff)
      .whereRaw(raw`NOT EXISTS (SELECT 1 FROM thread_publish_claims WHERE thread_publish_claims.thread_key = posts.thread_key)`)
      .execute()

    for (const post of stranded) {
      const rows = await database.selectFrom('post_targets').selectAll().where('post_id', '=', post.id).execute()
      const sent = new Set(rows
        .filter((row: any) => row.status === 'published')
        .map((row: any) => recordKey(row.provider, row.social_identity_id)))
      const at = now()

      for (const row of rows) {
        if (row.status !== 'publishing')
          continue
        if (sent.has(recordKey(row.provider, row.social_identity_id))) {
          await database.deleteFrom('post_targets').where('id', '=', row.id).execute()
          continue
        }
        await database.updateTable('post_targets').set({
          status: 'failed',
          failure_reason: STRANDED_REASON,
          updated_at: at,
        }).where('id', '=', row.id).execute()
      }

      // Only if it is still stranded: a run that was merely slow may have
      // finished between the read above and this write.
      const full = await database.selectFrom('posts').select(['published_at']).where('id', '=', post.id).executeTakeFirst()
      const settled = await database.transaction((tx: typeof database) => {
        const status = sent.size ? 'published' : 'failed'
        const changed = affected(tx.updateTable('posts').set({
          status,
          ...(sent.size && !full?.published_at ? { published_at: at } : {}),
          updated_at: at,
        }).where('id', '=', post.id).where('status', '=', 'publishing').execute())
        if (changed)
          postWebhooks.enqueue(tx, status === 'published' ? 'post.published' : 'post.failed', { postId: Number(post.id), status, reason: 'interrupted' })
        return changed
      })

      recovered += settled
      if (settled)
        log.warn(`[postline] post ${post.id} was stranded mid-publish and has been handed back (${sent.size} target(s) had gone out)`)
    }

    return recovered
  }

  /**
   * Publish every scheduled post whose time has come. Called by the
   * PublishScheduledPosts job every minute; failures on one post never block
   * the rest.
   */
  async publishDue(graceMinutes = LATE_GRACE_MINUTES): Promise<{ published: number, failed: number, missed: number }> {
    // Paused by the owner (#195): due posts stay queued until resumed.
    if ((await workspace.profile()).publishingPaused) return { published: 0, failed: 0, missed: 0 }
    await contentColumn()
    await this.recoverStranded()

    const due: Pick<ScheduledRow, 'id' | 'scheduled_at' | 'thread_key'>[] = await database
      .selectFrom('posts')
      .select(['id', 'scheduled_at', 'thread_key'])
      .where('status', '=', 'scheduled')
      .where('scheduled_at', '<=', now())
      .orderBy('id', 'asc')
      .execute()
    // A thread is sent once, through its first due segment, which sends all of it.
    const threadsSent = new Set<string>()

    const tooLate = new Date(Date.now() - graceMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')

    let published = 0
    let failed = 0
    let missed = 0
    for (const post of due) {
      const scheduledAt = post.scheduled_at
      if (!scheduledAt) continue
      if (post.thread_key) {
        if (threadsSent.has(post.thread_key)) continue
        threadsSent.add(post.thread_key)
        if (await this.pendingThreadRemoval(post.thread_key)) continue
      }
      if (scheduledAt < tooLate) {
        // Too late for a thread is too late for every segment of it.
        const segments: Pick<ScheduledRow, 'id' | 'scheduled_at'>[] = post.thread_key
          ? await database.selectFrom('posts').select(['id', 'scheduled_at']).where('thread_key', '=', post.thread_key).where('status', '=', 'scheduled').execute()
          : [post]
        if (!segments.some(segment => segment.id === post.id && segment.scheduled_at === scheduledAt)) continue
        const reason = workspaceText('workspace.alerts.missedReason', { date: scheduledAt })
        for (const segment of segments) {
          if (segment.scheduled_at)
            missed += await this.setAside(Number(segment.id), { kind: 'missed', reason }, segment.scheduled_at)
        }
        continue
      }

      try {
        const { results } = await this.publishNow(Number(post.id), { expectedScheduledAt: scheduledAt })
        if (results.some(result => result.ok)) published += 1
        else failed += 1
      }
      catch (error) {
        // Another run has it: neither a publish nor a failure of this one.
        if (error instanceof AlreadyPublishingError || error instanceof ThreadRemovalPendingError)
          continue
        // Refused before anything was claimed or sent. Left as it was it
        // would be picked up and refused again every minute, so it is set
        // aside with the reason for the owner to fix.
        if (error instanceof RestoredTargetAccountError) {
          const scheduled = post.thread_key
            ? await database.selectFrom('posts').select(['id', 'scheduled_at']).where('thread_key', '=', post.thread_key)
                .where('status', '=', 'scheduled').where('scheduled_at', '=', scheduledAt).execute() as Pick<ScheduledRow, 'id' | 'scheduled_at'>[]
            : [post]
          let held = 0
          for (const segment of scheduled) {
            if (segment.scheduled_at) held += await this.setAside(Number(segment.id), { kind: 'unavailable', reason: error.message }, segment.scheduled_at)
          }
          if (held) failed += 1
          continue
        }
        if (isUnavailableStoredContent(error)) {
          failed += await this.setAside(Number(post.id), { kind: 'unavailable', reason: error.message }, scheduledAt)
          continue
        }
        // Swallowed so one post cannot stop the rest, but never silently.
        log.error(`[postline] scheduled post ${post.id} could not be published: ${error instanceof Error ? error.message : String(error)}`)
        failed += 1
      }
    }

    // Networks that failed for a reason sending again can fix, whose wait is
    // over. Each is sent on its own: the networks that have the post are not
    // touched.
    const retryable = await database
      .selectFrom('post_targets')
      .innerJoin('posts', 'posts.id', '=', 'post_targets.post_id')
      .select('post_targets.post_id')
      .where('posts.status', 'in', ['failed', 'published'])
      .where('post_targets.status', '=', 'failed')
      .where('post_targets.next_attempt_at', '<=', now())
      .execute()
    const retryPosts = [...new Set<number>(retryable.map((row: any) => Number(row.post_id)))]
    for (const postId of retryPosts) {
      try {
        const { results } = await this.publishNow(postId, { retriesOnly: true })
        if (results.some(result => result.ok)) published += 1
      }
      catch (error) {
        if (error instanceof AlreadyPublishingError || error instanceof ThreadRemovalPendingError)
          continue
        log.error(`[postline] retry of post ${postId} could not run: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    await postFirstComments.recoverPending()
    return { published, failed, missed }
  }

  private holdUnavailableRetries(
    tx: typeof database,
    post: { id: number, status: string, content: string | null },
    targets: readonly { id: number }[],
    reason: string,
  ): void {
    // Hold sends only for the saved content that failed validation. The owner
    // may have edited or moved the post while its content was being read.
    const current = tx.selectFrom('posts').select(['status', 'content', 'thread_key']).where('id', '=', post.id).executeTakeFirst()
    if ((current?.status !== 'failed' && current?.status !== 'published')
      || current.status !== post.status || current.content !== post.content || current.thread_key)
      throw new AlreadyPublishingError()
    tx.updateTable('post_targets').set({ failure_reason: reason, next_attempt_at: null, updated_at: now() })
      .where('id', 'in', targets.map(target => target.id)).where('status', '=', 'failed').execute()
  }

  /**
   * Set aside a scheduled post that will not be sent by itself: one that is
   * too late, or one that cannot be sent as it stands. It becomes `failed`,
   * which the owner can publish now, edit, or delete; its targets carry the
   * reason. Nothing is sent.
   */
  private async setAside(postId: number, { kind, reason }: { kind: 'missed' | 'unavailable', reason: string }, scheduledAt: string): Promise<number> {
    const at = now()
    // A publish or reschedule may have moved the post since the due list was read.
    const held = await database.transaction((tx: typeof database) => {
      const changed = affected(tx.updateTable('posts').set({
        status: 'failed',
        updated_at: at,
      }).where('id', '=', postId).where('status', '=', 'scheduled').where('scheduled_at', '=', scheduledAt).execute())
      if (changed !== 1) return false

      tx.updateTable('post_targets').set({
        status: 'failed',
        failure_reason: reason,
        next_attempt_at: null,
        updated_at: at,
      }).where('post_id', '=', postId).where('status', '=', 'scheduled').execute()
      postWebhooks.enqueue(tx, 'post.failed', { postId, status: 'failed', scheduledAt, reason: kind })
      return true
    })
    if (!held) return 0

    await alerts.raise({
      kind: kind === 'missed' ? 'post-missed' : 'post-failed',
      title: workspaceText(`workspace.alerts.${kind}`),
      body: reason,
      link: '/queue',
      key: `post-set-aside:${postId}`,
    })

    return 1
  }

  /**
   * A post that can be sent: one that is still actionable, or one that is
   * published but has networks that failed.
   */
  private async findPublishable(id: number, expectedScheduledAt?: string): Promise<any> {
    // Before any row is read: content an older version parked in `notes`
    // has to be in place first.
    await contentColumn()
    const post = await database
      .selectFrom('posts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst()

    if (expectedScheduledAt && (post?.status !== 'scheduled' || post.scheduled_at !== expectedScheduledAt))
      throw new AlreadyPublishingError()
    if (!post)
      throw new Error(workspaceComposerErrors.postNotFound)
    if (post.thread_key && await database.selectFrom('thread_publish_claims').select('id').where('thread_key', '=', post.thread_key).executeTakeFirst())
      throw new AlreadyPublishingError()
    if (ACTIONABLE.has(String(post.status)))
      return post

    if (String(post.status) === 'published') {
      const failed = await database
        .selectFrom('post_targets')
        .select(['id'])
        .where('post_id', '=', post.id)
        .where('status', '=', 'failed')
        .execute()
      if (failed.length > 0)
        return post
    }

    if (String(post.status) === 'publishing')
      throw new AlreadyPublishingError()
    throw new Error(workspaceQueueErrors.noTargetsLeft)
  }

  private async findActionable(id: number): Promise<any> {
    // Before any row is read: content an older version parked in `notes`
    // has to be in place first.
    await contentColumn()
    const post = await database
      .selectFrom('posts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst()

    if (!post)
      throw new UserFacingError(workspaceComposerErrors.postNotFound)
    if (!ACTIONABLE.has(String(post.status)))
      throw new UserFacingError(workspaceComposerErrors.postNotEditable)

    return post
  }
}

/** Targets from `post_targets` rows, de-duplicated per account. */
function targetsOf(rows: Array<{ provider: SocialProvider, social_identity_id?: number | null }>): PublishTarget[] {
  return dedupeTargets(rows.map(row => ({
    provider: row.provider,
    identityId: isAccountProvider(row.provider) ? Number(row.social_identity_id) || null : null,
  })))
}

function recordKey(provider: string, identityId: number | null | undefined): string {
  return `${provider}:${Number(identityId) || ''}`
}

function providerName(provider: SocialProvider): string {
  const names: Partial<Record<SocialProvider, string>> = {
    bluesky: 'Bluesky',
    twitter: 'X',
    mastodon: 'Mastodon',
    linkedin: 'LinkedIn',
    instagram: 'Instagram',
    threads: 'Threads',
    reddit: 'Reddit',
    opentimes: 'The Open Times',
    blog: 'Blog',
  }
  return names[provider] || provider
}

export const postQueue = new QueueService()
