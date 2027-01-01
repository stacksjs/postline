import type { BlueskySession, CrosspostTargetResult, ProviderPurgeAdapter, PublishContent, PublishedPost, SocialIdentityCredentials, TimelineResult } from '../../Support/Social/types'
import { db } from '@stacksjs/database'
import { env } from '@stacksjs/env'
import { log } from '@stacksjs/logging'
import type { PublicAccount } from '../../Support/Social/accounts'
import { pickDefaultIdentity, toPublicAccount } from '../../Support/Social/accounts'
import { fetchRemoteImage } from '../../Support/Social/image-input'
import type { BlueskyPublishInput } from './Drivers/BlueskyDriver'
import { BlueskyDriver, isBlueskySessionError } from './Drivers/BlueskyDriver'
import { DEFAULT_BLUESKY_SERVER, fetchBluesky, resolveBlueskyServer } from '../../Support/Social/bluesky-server'
import { fetchLinkCardThumbnail, resolveExternalLinkCard } from '../../Support/Social/link-preview'
import { blueskyRecordKey } from '../../Support/Social/bluesky-rkey'
import { exceedsLimit } from '../../Support/Social/count-text'
import { findIdentityRow, listIdentityRows, markIdentityExpired, revokeIdentityRow, saveIdentityTokens, unavailableAccountError, upsertIdentityRow } from './identities'
import { workspace } from '../WorkspaceService'
import { postWebhooks } from '../PostWebhookService'
import { ensureAccount as ensureWorkspaceAccount } from './support'
import { classifyFailure } from '../../Support/Social/retry'
import { workspaceText } from '../../Support/Localization/workspace'
import { describeNetworkError } from '../../Support/Social/network-errors'
import { saveTargetEngagement } from './save-target-engagement'
import { publishedMetricTargets } from './sync-connected-metrics'
import type { PublishedMetricTarget } from './sync-connected-metrics'

const database = db as any

type SocialIdentityRow = {
  id: number
  handle: string
  display_name?: string | null
  provider: 'bluesky'
  external_id?: string | null
  auth_status: 'connected' | 'expired' | 'revoked' | 'missing'
  access_token?: string | null
  refresh_token?: string | null
  account_id?: number | null
  social_driver_id?: number | null
}

type SocialDriverRow = {
  id: number
  provider: 'bluesky'
  display_name: string
  status: 'active' | 'planned' | 'disabled'
  character_limit: number
}

function now(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

function uuid(): string {
  return crypto.randomUUID()
}

function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@/, '').toLowerCase()
}

function publicIdentity(row: SocialIdentityRow | undefined) {
  if (!row) {
    return {
      connected: false,
      provider: 'bluesky',
      id: null,
      handle: null,
      displayName: null,
      did: null,
      authStatus: 'missing',
    }
  }

  const connected = row.auth_status === 'connected' && Boolean(row.access_token)

  return {
    connected,
    provider: 'bluesky',
    id: Number(row.id),
    handle: row.handle,
    displayName: row.display_name || null,
    did: row.external_id || null,
    authStatus: connected ? row.auth_status : 'missing',
  }
}

/**
 * An account Bluesky can publish with. Looser than the other networks: an
 * expired access JWT is fine as long as a token is on file, because
 * `withFreshSession` refreshes it mid-request.
 */
function hasSession(row: SocialIdentityRow): boolean {
  return row.auth_status !== 'revoked' && Boolean(row.access_token)
}

export class BlueskyService {
  /** The driver for the default server; `driverFor` hands out the others. */
  private readonly driver = new BlueskyDriver({ service: DEFAULT_BLUESKY_SERVER, fetcher: fetchBluesky })
  private readonly drivers = new Map<string, BlueskyDriver>([[DEFAULT_BLUESKY_SERVER, this.driver]])

  /** One driver per account server, made the first time that server is needed. */
  private driverAt(server: string): BlueskyDriver {
    let driver = this.drivers.get(server)
    if (!driver) {
      driver = new BlueskyDriver({ service: server, fetcher: fetchBluesky })
      this.drivers.set(server, driver)
    }
    return driver
  }

  /** The driver that talks to the server this account lives on. */
  private async driverFor(identity: { external_id?: string | null, handle?: string | null }): Promise<BlueskyDriver> {
    return this.driverAt(await resolveBlueskyServer(identity.external_id || identity.handle))
  }

  /**
   * The network card's state. The top-level fields describe the default
   * account, exactly as they did when Bluesky held one account, so existing
   * callers keep working; `accounts` lists every connected one.
   */
  async status(preloaded?: { rows?: SocialIdentityRow[] }) {
    const [rows, driver] = await Promise.all([
      preloaded?.rows ? Promise.resolve(preloaded.rows) : listIdentityRows<SocialIdentityRow>('bluesky', { statusOnly: true }),
      this.ensureDriver(),
    ])
    const identity = pickDefaultIdentity(rows)

    return {
      ...publicIdentity(identity),
      characterLimit: driver.character_limit,
      canPublish: Boolean(identity?.access_token) && identity?.auth_status === 'connected',
      configuredFromEnv: Boolean(env.BLUESKY_IDENTIFIER && env.BLUESKY_APP_PASSWORD),
      accounts: this.toAccounts(rows, identity),
    }
  }

  /** Every connected (not disconnected) Bluesky account, default first-class. */
  async listAccounts(): Promise<PublicAccount[]> {
    const rows = await listIdentityRows<SocialIdentityRow>('bluesky')
    return this.toAccounts(rows, pickDefaultIdentity(rows))
  }

  /** The account a bare `bluesky` target publishes through, without connecting anything. */
  async defaultIdentityId(): Promise<number | null> {
    const identity = await findIdentityRow<SocialIdentityRow>('bluesky')
    return identity && hasSession(identity) ? Number(identity.id) : null
  }

  /**
   * Log in and save the account. A handle that is already connected has its
   * session refreshed; any other handle is added alongside the existing ones.
   */
  async connect(identifier: string, password: string, options: { revive?: boolean } = {}) {
    const driver = await this.ensureDriver()
    const login = normalizeHandle(identifier)
    // A handle or DID identifies a server. Email sign-in belongs to bsky.social.
    const server = /^[^\s@]+@[^\s@]+$/.test(login) ? DEFAULT_BLUESKY_SERVER : await resolveBlueskyServer(login)
    const session = await this.driverAt(server).createSession({ identifier: login, password: password.trim() })

    const identity = await this.saveSession(session, driver, { revive: options.revive ?? true })
    return publicIdentity(identity)
  }

  async connectFromEnv(options: { revive?: boolean } = {}) {
    const identifier = String(env.BLUESKY_IDENTIFIER || '').trim()
    const password = String(env.BLUESKY_APP_PASSWORD || '').trim()
    if (!identifier || !password) {
      throw new Error(workspaceText('workspace.networkErrors.connectFirst', { provider: 'Bluesky' }))
    }

    return await this.connect(identifier, password, options)
  }

  /**
   * Disconnect one account. Its tokens are dropped and it disappears from
   * every list and default lookup; the row stays so its published posts keep
   * their attribution (and a later purge can still find them).
   */
  async disconnect(identityId: number): Promise<PublicAccount> {
    return toPublicAccount(await revokeIdentityRow('bluesky', identityId))
  }

  async publishNow(
    text: string,
    external?: { uri: string, title: string, description?: string },
  ): Promise<{ post: PublishedPost, targetId: number, postId: number }> {
    const body = text.trim()
    if (!body) throw new Error(workspaceText('workspace.networkErrors.postTextRequired'))
    if (exceedsLimit('bluesky', body, this.driver.characterLimit)) {
      throw new Error(workspaceText('workspace.networkErrors.postLength', { provider: 'Bluesky', limit: this.driver.characterLimit }))
    }

    const accountId = await this.ensureAccount()
    const postUuid = uuid()
    const createdAt = now()

    await database.insertInto('posts').values({
      uuid: postUuid,
      title: body.slice(0, 80),
      body,
      status: 'publishing',
      timezone: await workspace.timezone(),
      source: 'composer',
      account_id: accountId,
      created_at: createdAt,
      updated_at: createdAt,
    }).execute()

    const post = await database
      .selectFrom('posts')
      .selectAll()
      .where('uuid', '=', postUuid)
      .executeTakeFirstOrThrow()

    const result = await this.publishToPost({ id: Number(post.id), body }, external ? { external } : undefined)
    const finishedAt = now()

    await database.transaction((tx: typeof database) => {
      tx.updateTable('posts').set({
        status: result.ok ? 'published' : 'failed',
        ...(result.ok ? { published_at: finishedAt } : {}),
        updated_at: finishedAt,
      }).where('id', '=', post.id).execute()
      postWebhooks.enqueueAttempt(tx, Number(post.id), [result])
    })

    if (!result.ok) throw new Error(result.error || 'Bluesky publish failed.')

    return {
      post: { provider: 'bluesky', uri: result.uri || '', url: result.url },
      postId: Number(post.id),
      targetId: Number(result.targetId),
    }
  }

  /**
   * Publish an already-created post row to Bluesky as a new target. Never
   * throws — failures are recorded on the target and returned so a crosspost
   * to other providers can still proceed.
   */
  async publishToPost(
    post: { id: number, body: string },
    content?: PublishContent,
    identityId?: number | null,
  ): Promise<CrosspostTargetResult> {
    const driver = await this.ensureDriver()

    let identity: SocialIdentityRow
    try {
      identity = await this.requireIdentity(identityId)
    }
    catch (error) {
      return { provider: 'bluesky', ok: false, error: error instanceof Error ? error.message : String(error), identityId: identityId || undefined }
    }
    const account = { identityId: Number(identity.id), handle: identity.handle }

    if (exceedsLimit('bluesky', post.body, this.driver.characterLimit)) {
      return {
        provider: 'bluesky',
        ok: false,
        error: workspaceText('workspace.networkErrors.postLength', { provider: 'Bluesky', limit: this.driver.characterLimit }),
        ...account,
      }
    }

    const targetUuid = uuid()
    const createdAt = now()
    const publishInput: BlueskyPublishInput = { text: post.body, video: content?.video }
    // Bluesky takes a list; Postline records one language per post.
    if (content?.options?.language) publishInput.langs = [content.options.language]
    const hasMedia = Boolean(content?.media?.length || content?.video)
    const resolvedExternal = await resolveExternalLinkCard(post.body, content?.external, hasMedia)
    if (resolvedExternal) {
      publishInput.external = {
        uri: resolvedExternal.uri,
        title: resolvedExternal.title,
        description: resolvedExternal.description,
      }
      // A card without its picture is a grey box. Only when no image is
      // attached: Bluesky shows images or a card, never both.
      const thumb = await this.cardThumbnail(resolvedExternal.uri, resolvedExternal.image)
      if (thumb) publishInput.external.thumb = thumb
    }
    if (content?.reply) publishInput.reply = content.reply
    if (content?.media?.length) {
      // The driver embeds raw bytes; fetch URL-only media server-side.
      const media: Array<{ bytes: Uint8Array, mimeType?: string, altText?: string }> = []
      for (const item of content.media.slice(0, 4)) {
        if (item.bytes?.length) {
          media.push({ bytes: item.bytes, mimeType: item.mimeType, altText: item.altText })
        }
        else if (item.url) {
          // An image that cannot be fetched fails the post rather than letting
          // it go out without the picture its author attached.
          const fetched = await fetchRemoteImage(item.url)
          if (!fetched) {
            return {
              provider: 'bluesky',
              ok: false,
              error: workspaceText('workspace.networkErrors.blueskyImageUnavailable', { url: item.url }),
              ...account,
              retry: { kind: 'transient' as const },
            }
          }
          media.push({ bytes: fetched.bytes, mimeType: fetched.mimeType, altText: item.altText })
        }
      }
      if (media.length) publishInput.media = media
    }

    await database.insertInto('post_targets').values({
      uuid: targetUuid,
      provider: 'bluesky',
      status: 'publishing',
      post_id: post.id,
      social_driver_id: driver.id,
      social_identity_id: identity.id,
      created_at: createdAt,
      updated_at: createdAt,
    }).execute()

    const target = await database
      .selectFrom('post_targets')
      .selectAll()
      .where('uuid', '=', targetUuid)
      .executeTakeFirstOrThrow()

    try {
      // The same key on every attempt, so a retry after a publish that did
      // land reads it back instead of posting twice (#132).
      const rkey = blueskyRecordKey(Number(post.id), Number(identity.id))
      const bluesky = content?.options?.bluesky
      const published = await this.withFreshSession(identity, async (freshIdentity) => {
        const accountDriver = await this.driverFor(freshIdentity)
        const credentials = {
          handle: freshIdentity.handle,
          did: freshIdentity.external_id || undefined,
          accessToken: freshIdentity.access_token || undefined,
          refreshToken: freshIdentity.refresh_token || undefined,
        }
        const quote = bluesky?.quote ? await accountDriver.resolveQuote(credentials, bluesky.quote) : undefined
        return accountDriver.publish(credentials, publishInput, {
          rkey,
          ...(quote && { quote }),
          ...(bluesky?.selfLabels && { selfLabels: bluesky.selfLabels }),
        })
      })

      const publishedAt = now()
      if (published.warnings?.length)
        log.warn(`[postline] bluesky publish warnings post=${post.id} account=${identity.handle}: ${published.warnings.join(' ')}`)
      await database.updateTable('post_targets').set({
        status: 'published',
        published_at: publishedAt,
        remote_uri: published.uri,
        remote_cid: published.cid || null,
        failure_reason: null,
        updated_at: publishedAt,
      }).where('id', '=', target.id).execute()

      return {
        provider: 'bluesky',
        ok: true,
        url: published.url,
        uri: published.uri,
        cid: published.cid,
        targetId: Number(target.id),
        ...account,
      }
    }
    catch (error) {
      const message = describeNetworkError('bluesky', error)
      const failedAt = now()
      await database.updateTable('post_targets').set({
        status: 'failed',
        failure_reason: message,
        updated_at: failedAt,
      }).where('id', '=', target.id).execute()

      return { provider: 'bluesky', ok: false, error: message, targetId: Number(target.id), retry: classifyFailure(error), ...account }
    }
  }

  /**
   * Refresh engagement counts (likes/reposts/replies) for recently
   * published Bluesky targets into `post_targets.metrics`. Batched 25
   * URIs per API call; missing posts (deleted upstream) are skipped.
   *
   * Each target is read through the account that published it, so one
   * account's dead session only stalls its own posts. Targets from before
   * accounts were tracked (no `social_identity_id`), or from an account since
   * disconnected, go through the default account — post metrics are public, so
   * any live session can read them.
   */
  async syncMetrics(limit = 100): Promise<{ synced: number }> {
    const connected = (await listIdentityRows<SocialIdentityRow>('bluesky')).filter(hasSession)
    const published = () => publishedMetricTargets('bluesky').where('post_targets.remote_uri', 'like', 'at://%')

    // Nothing published to Bluesky means nothing to sync, whether or not an
    // account is connected: a fresh install is not a failure (#202).
    if (connected.length === 0 && (await published().limit(1).execute()).length === 0) return { synced: 0 }

    const identities = connected.length ? connected : [await this.requireIdentity()]
    const fallback = pickDefaultIdentity(identities, hasSession) || identities[0]!
    const identityIds = identities.map(identity => Number(identity.id))
    await this.ensureDriver()

    let synced = 0
    let firstError: unknown
    let anySucceeded = false
    for (const identity of identities) {
      const accountId = Number(identity.id)
      const query = published()
      const scoped = accountId === Number(fallback.id)
        ? query.whereGroup((group: typeof query) => group.where('post_targets.social_identity_id', '=', accountId)
          .orWhereNull('post_targets.social_identity_id')
          .orWhereNotIn('post_targets.social_identity_id', identityIds))
        : query.where('post_targets.social_identity_id', '=', accountId)
      const owned = await scoped.limit(limit).execute() as PublishedMetricTarget[]
      if (!owned.length) continue

      try {
        synced += await this.syncMetricsFor(identity, owned)
        anySucceeded = true
      }
      catch (error) {
        firstError ??= error
      }
    }

    // One expired account must not hide the others' progress, but if nothing
    // synced at all the caller (the job, the metrics action) should hear why.
    if (!anySucceeded && firstError) throw firstError
    return { synced }
  }

  private async syncMetricsFor(identity: SocialIdentityRow, targets: PublishedMetricTarget[]): Promise<number> {
    let current = identity
    let synced = 0
    for (let offset = 0; offset < targets.length; offset += 25) {
      const chunk = targets.slice(offset, offset + 25)
      const metrics = await this.withFreshSession(current, async (freshIdentity) => {
        const accountDriver = await this.driverFor(freshIdentity)
        return accountDriver.postMetrics({
          handle: freshIdentity.handle,
          did: freshIdentity.external_id || undefined,
          accessToken: freshIdentity.access_token || undefined,
          refreshToken: freshIdentity.refresh_token || undefined,
        }, chunk.map(target => String(target.remote_uri)))
      }, (refreshed) => { current = refreshed })

      const byUri = new Map(metrics.map(item => [item.uri, item]))
      for (const target of chunk) {
        const counts = byUri.get(String(target.remote_uri))
        // A missing post leaves the totals when the saved snapshot still
        // matches the one this request checked (#116).
        if (!counts) {
          if (target.metrics) {
            await database.updateTable('post_targets').set({ metrics: null })
              .where('id', '=', target.id)
              .where('status', '=', 'published')
              .where('social_identity_id', target.social_identity_id === null ? 'is' : '=', target.social_identity_id)
              .where('remote_uri', '=', target.remote_uri)
              .where('remote_cid', target.remote_cid === null ? 'is' : '=', target.remote_cid)
              .where('metrics', '=', target.metrics)
              .execute()
          }
          continue
        }
        if (await saveTargetEngagement({
          id: target.id,
          identityId: target.social_identity_id,
          uri: target.remote_uri,
          cid: target.remote_cid,
        }, {
          likes: counts.likeCount,
          reposts: counts.repostCount,
          replies: counts.replyCount,
        }, now())) synced++
      }
    }

    return synced
  }

  /** Pull one account's home timeline (the default account when none is named). */
  async syncTimeline(limit = 30, identityId?: number | null): Promise<TimelineResult & { saved: number }> {
    const identity = await this.requireIdentity(identityId)
    const driver = await this.ensureDriver()
    const timeline = await this.withFreshSession(identity, async (freshIdentity) => {
      const accountDriver = await this.driverFor(freshIdentity)
      return accountDriver.timeline({
        handle: freshIdentity.handle,
        did: freshIdentity.external_id || undefined,
        accessToken: freshIdentity.access_token || undefined,
        refreshToken: freshIdentity.refresh_token || undefined,
      }, { limit })
    })

    let saved = 0
    for (const item of timeline.items) {
      const existing = await database
        .selectFrom('timeline_items')
        .select(['id'])
        .where('remote_uri', '=', item.uri)
        .executeTakeFirst()

      const values = {
        provider: 'bluesky',
        remote_uri: item.uri,
        author_handle: item.authorHandle,
        author_name: item.authorName || null,
        body: item.body,
        posted_at: item.postedAt.slice(0, 19).replace('T', ' '),
        like_count: item.likeCount,
        repost_count: item.repostCount,
        reply_count: item.replyCount,
        social_driver_id: driver.id,
        social_identity_id: identity.id,
        updated_at: now(),
      }

      if (existing) {
        await database.updateTable('timeline_items').set(values).where('id', '=', existing.id).execute()
      }
      else {
        await database.insertInto('timeline_items').values({
          uuid: uuid(),
          ...values,
          created_at: now(),
        }).execute()
      }
      saved++
    }

    return { ...timeline, saved }
  }

  /**
   * The purge surface for Bluesky. Every call runs through `withFreshSession`
   * so a long-running purge survives the ~2h access-JWT lifetime, and the
   * refreshed identity is carried forward instead of re-refreshed each time.
   *
   * Pass an identity id to purge one specific account; without one this is the
   * default account, as before.
   */
  async purgeAdapter(identityId?: number | null): Promise<ProviderPurgeAdapter> {
    let current = await this.requireIdentity(identityId)
    const credentials = (identity: SocialIdentityRow) => ({
      handle: identity.handle,
      did: identity.external_id || undefined,
      accessToken: identity.access_token || undefined,
      refreshToken: identity.refresh_token || undefined,
    })
    const run = <T>(callback: (identity: SocialIdentityRow) => Promise<T>): Promise<T> =>
      this.withFreshSession(current, callback, (refreshed) => { current = refreshed })

    return {
      provider: 'bluesky',
      identityId: Number(current.id),
      handle: current.handle,
      listPage: cursor => run(async identity => (await this.driverFor(identity)).listAuthoredPosts(credentials(identity), { cursor })),
      deletePost: ref => run(async identity => (await this.driverFor(identity)).deletePost(credentials(identity), ref)),
      deletePosts: refs => run(async (identity) => {
        const driver = await this.driverFor(identity) as BlueskyDriver & {
          deletePosts?: (cred: ReturnType<typeof credentials>, items: typeof refs) => Promise<void>
        }
        if (typeof driver.deletePosts === 'function') {
          await driver.deletePosts(credentials(identity), refs)
          return
        }
        for (const ref of refs) await driver.deletePost(credentials(identity), ref)
      }),
    }
  }

  /**
   * Run `callback` against a live Bluesky session, refreshing the access JWT
   * once if it has expired.
   *
   * The DM transport talks to `chat.bsky.convo.*`, which the publishing driver
   * knows nothing about, but it needs exactly the session handling publishing
   * already has. Rather than give it a second copy of connect/refresh/expire,
   * this exposes the existing one.
   */
  async withSession<T>(
    callback: (credentials: SocialIdentityCredentials) => Promise<T>,
    identityId?: number | null,
  ): Promise<T> {
    const identity = await this.requireIdentity(identityId)

    return await this.withFreshSession(identity, current => callback({
      handle: current.handle,
      did: current.external_id || undefined,
      accessToken: current.access_token || undefined,
      refreshToken: current.refresh_token || undefined,
    }))
  }

  private async withFreshSession<T>(
    identity: SocialIdentityRow,
    callback: (identity: SocialIdentityRow) => Promise<T>,
    onRefresh?: (identity: SocialIdentityRow) => void,
  ): Promise<T> {
    try {
      return await callback(identity)
    }
    catch (error) {
      if (!isBlueskySessionError(error) || !identity.refresh_token) {
        throw error
      }

      const driver = await this.driverFor(identity)
      let session: BlueskySession | undefined
      try {
        session = await driver.refreshSession(identity.refresh_token)
      }
      catch (refreshError) {
        if (!isBlueskySessionError(refreshError)) throw refreshError
        await markIdentityExpired(identity)
      }

      let refreshed: SocialIdentityRow
      if (session) {
        refreshed = await this.saveSession(session, await this.ensureDriver(), { expected: identity })
      }
      else {
        // An explicit reconnect can replace the rejected credentials while
        // renewal is in flight. Its session wins for this account.
        const current = await findIdentityRow<SocialIdentityRow>('bluesky', identity.id)
        if (current?.auth_status !== 'connected' || !hasSession(current))
          throw unavailableAccountError('Bluesky', current)
        refreshed = current
      }
      onRefresh?.(refreshed)
      return await callback(refreshed)
    }
  }

  /**
   * The account to act as. A named account must be usable as-is — publishing
   * through a different one than the user picked would be worse than failing.
   * Without a name this is the default account, falling back to the
   * `.env` credentials exactly as it did before accounts were plural.
   */
  private async requireIdentity(identityId?: number | null): Promise<SocialIdentityRow> {
    if (identityId) {
      const chosen = await findIdentityRow<SocialIdentityRow>('bluesky', identityId)
      if (chosen && hasSession(chosen)) return chosen
      throw unavailableAccountError('Bluesky', chosen)
    }

    const existing = await findIdentityRow<SocialIdentityRow>('bluesky')
    if (existing && hasSession(existing)) return existing

    // Implicit, so it must not resurrect an account the user disconnected.
    const connected = await this.connectFromEnv({ revive: false })
    const identity = connected.id ? await findIdentityRow<SocialIdentityRow>('bluesky', connected.id) : undefined
    if (identity && hasSession(identity)) return identity

    throw new Error(workspaceText('workspace.networkErrors.connectBeforePublishing', { provider: 'Bluesky' }))
  }

  /**
   * Save a session against the account it belongs to. Keyed on the DID, which
   * survives handle changes; the handle only matches legacy rows saved without
   * one. A different DID is a different account and gets its own row.
   */
  private async saveSession(
    session: BlueskySession,
    driver: SocialDriverRow,
    options: { revive?: boolean, expected?: SocialIdentityRow } = {},
  ): Promise<SocialIdentityRow> {
    const accountId = await this.ensureAccount()
    const handle = normalizeHandle(session.handle)

    const values = {
      handle,
      display_name: session.displayName ?? options.expected?.display_name ?? null,
      provider: 'bluesky',
      external_id: session.did,
      auth_status: 'connected',
      access_token: session.accessJwt,
      refresh_token: session.refreshJwt,
      account_id: accountId,
      social_driver_id: driver.id,
    }
    if (options.expected) {
      const updated = await saveIdentityTokens(options.expected, { ...values, updated_at: now() })
      if (updated) return updated
      const current = await findIdentityRow<SocialIdentityRow>('bluesky', options.expected.id)
      if (current && hasSession(current)) return current
      throw unavailableAccountError('Bluesky', current)
    }
    return await upsertIdentityRow<SocialIdentityRow>('bluesky', { externalId: session.did, handle }, values, { revive: options.revive })
  }

  /**
   * The picture for a link card, read from the page it links to and fitted to
   * Bluesky's 1 MB blob limit. Best effort: an unreadable page leaves the card
   * without a thumbnail and never stops the post.
   */
  private async cardThumbnail(uri: string, imageUrl?: string): Promise<{ bytes: Uint8Array, mimeType: string } | null> {
    return await fetchLinkCardThumbnail(uri, 'bluesky', imageUrl)
  }

  private toAccounts(rows: SocialIdentityRow[], fallback: SocialIdentityRow | undefined): PublicAccount[] {
    return rows.map(row => toPublicAccount(row, { isDefault: Number(row.id) === Number(fallback?.id) }))
  }

  private async ensureDriver(): Promise<SocialDriverRow> {
    const existing = await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('provider', '=', 'bluesky')
      .executeTakeFirst()

    if (existing) {
      if (existing.status !== 'active') {
        await database.updateTable('social_drivers').set({
          status: 'active',
          character_limit: this.driver.characterLimit,
          updated_at: now(),
        }).where('id', '=', existing.id).execute()
      }

      return await database
        .selectFrom('social_drivers')
        .selectAll()
        .where('id', '=', existing.id)
        .executeTakeFirstOrThrow()
    }

    const driverUuid = uuid()
    await database.insertInto('social_drivers').values({
      uuid: driverUuid,
      provider: 'bluesky',
      display_name: 'Bluesky',
      status: 'active',
      character_limit: this.driver.characterLimit,
      capabilities: JSON.stringify({ posts: true, timelines: true, appPassword: true }),
      created_at: now(),
      updated_at: now(),
    }).execute()

    return await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('uuid', '=', driverUuid)
      .executeTakeFirstOrThrow()
  }

  private async ensureAccount(): Promise<number> {
    return await ensureWorkspaceAccount()
  }
}

export const bluesky = new BlueskyService()
