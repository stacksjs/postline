import type { PostMetrics } from '@stacksjs/socials'
import type { PublicAccount } from '../../Support/Social/accounts'
import type { CrosspostTargetResult, ProviderPurgeAdapter, PublishContent } from '../../Support/Social/types'
import { db } from '@stacksjs/database'
import { env } from '@stacksjs/env'
import { raw } from '@stacksjs/query-builder'
import { assertPublicHttpUrl } from '../../Support/Http/safe-fetch'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceText } from '../../Support/Localization/workspace'
import { isUsableIdentity, pickDefaultIdentity, toPublicAccount } from '../../Support/Social/accounts'
import { MastodonDriver, mastodonIdempotencyKey, normalizeInstance } from './Drivers/MastodonDriver'
import { findIdentityRow, listIdentityRows, markIdentityExpired, revokeIdentityRow, unavailableAccountError, upsertIdentityRow } from './identities'
import { exceedsLimit } from '../../Support/Social/count-text'
import { engagementCounts } from '../../Support/Social/engagement-analytics'
import { ensureAccount, now, uuid } from './support'
import { describeNetworkError, explainNetworkError } from '../../Support/Social/network-errors'
import { classifyFailure } from '../../Support/Social/retry'
import { saveTargetEngagement } from './save-target-engagement'
import { publishedMetricTargets } from './sync-connected-metrics'
import type { PublishedMetricTarget } from './sync-connected-metrics'

const database = db as any

type SocialIdentityRow = {
  id: number
  handle: string
  display_name?: string | null
  provider: 'mastodon'
  external_id?: string | null // the instance base URL
  auth_status: 'connected' | 'expired' | 'revoked' | 'missing'
  access_token?: string | null
  account_id?: number | null
  social_driver_id?: number | null
}

type SocialDriverRow = {
  id: number
  provider: 'mastodon'
  display_name: string
  status: 'active' | 'planned' | 'disabled'
  character_limit: number
}

function storedInstance(identity: SocialIdentityRow): string | null {
  const instance = identity.external_id
  if (!instance) return null
  try { normalizeInstance(instance) }
  catch { return null }
  return instance
}

function identityStatus(row: SocialIdentityRow): SocialIdentityRow {
  if (isUsableIdentity(row) && !storedInstance(row))
    return { ...row, auth_status: 'expired', external_id: null }
  return row
}

function requireStoredInstance(identity: SocialIdentityRow): SocialIdentityRow & { external_id: string } {
  const instance = storedInstance(identity)
  if (!instance)
    throw new UserFacingError(workspaceText('workspace.networkErrors.mastodonInboxReconnect'))
  return { ...identity, external_id: instance }
}

export class MastodonService {
  private driver = new MastodonDriver()

  private config() {
    return {
      instance: String(env.MASTODON_INSTANCE_URL || '').trim(),
      accessToken: String(env.MASTODON_ACCESS_TOKEN || '').trim(),
    }
  }

  /**
   * The network card's state: top-level fields describe the default account
   * (unchanged for existing callers), `accounts` lists every connected one —
   * which, on Mastodon, may span several instances.
   */
  async status(preloaded?: { rows?: SocialIdentityRow[] }) {
    const rows = preloaded?.rows ?? await listIdentityRows<SocialIdentityRow>('mastodon', { statusOnly: true })
    const selected = pickDefaultIdentity(rows)
    const identity = selected && identityStatus(selected)
    const cfg = this.config()
    const connected = identity?.auth_status === 'connected' && Boolean(identity.access_token)

    return {
      connected,
      provider: 'mastodon',
      id: identity ? Number(identity.id) : null,
      handle: identity?.handle || null,
      displayName: identity?.display_name || null,
      instance: identity?.external_id || null,
      authStatus: connected ? 'connected' : (identity?.handle ? identity.auth_status : 'missing'),
      characterLimit: identity && connected
        ? (await this.driver.instanceLimits(this.credentialsFor(identity)).catch(() => null))?.characters ?? this.driver.characterLimit
        : this.driver.characterLimit,
      canPublish: connected,
      requiresMedia: false,
      configuredFromEnv: Boolean(cfg.instance && cfg.accessToken),
      accounts: rows.map(row => toPublicAccount(identityStatus(row), { isDefault: Number(row.id) === Number(identity?.id) })),
    }
  }

  async listAccounts(): Promise<PublicAccount[]> {
    return (await this.status()).accounts
  }

  /** The account a bare `mastodon` target publishes through, without connecting anything. */
  async defaultIdentityId(): Promise<number | null> {
    const identity = await findIdentityRow<SocialIdentityRow>('mastodon')
    return identity && isUsableIdentity(identity) && storedInstance(identity) ? Number(identity.id) : null
  }

  /** Disconnect one account: token dropped, row kept for its posts' history. */
  async disconnect(identityId: number): Promise<PublicAccount> {
    return toPublicAccount(await revokeIdentityRow('mastodon', identityId))
  }

  /**
   * Connect with an instance URL + personal access token. The same account
   * again refreshes its token; another account — on this instance or any
   * other — is added alongside.
   */
  async connect(input: { instance: string, accessToken: string }, options: { revive?: boolean } = {}) {
    const address = String(input.instance || '').trim()
    if (!address)
      throw new UserFacingError(workspaceText('workspace.networkErrors.mastodonServerRequired'))
    let instance: string
    try {
      instance = normalizeInstance(address)
    }
    catch {
      throw new UserFacingError(workspaceText('workspace.networkErrors.mastodonServerInvalid'))
    }
    const accessToken = String(input.accessToken || '').trim()
    if (!accessToken)
      throw new UserFacingError(workspaceText('workspace.networkErrors.mastodonTokenRequired'))

    const account = await this.driver.verifyCredentials({ handle: '', did: instance, accessToken })
    const identity = await this.saveSession({ instance, accessToken, account }, { revive: options.revive ?? true })
    return this.publicIdentity(identity)
  }

  /**
   * Connect from `.env`. `revive: false` is the implicit path (a publish
   * falling back to it), which must not bring back a disconnected account.
   */
  async connectFromEnv(options: { revive?: boolean } = {}) {
    const cfg = this.config()
    if (!cfg.instance || !cfg.accessToken)
      throw new Error(workspaceText('workspace.networkErrors.connectFirst', { provider: 'Mastodon' }))
    return this.connect(cfg, options)
  }

  /**
   * Publish an already-created post row to Mastodon. Never throws — failures
   * are recorded on the target and returned so other crosspost providers
   * still succeed.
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
      return { provider: 'mastodon', ok: false, error: messageOf(error), identityId: identityId || undefined }
    }
    const account = { identityId: Number(identity.id), handle: identity.handle }

    // The instance's own limit: 500 is only Mastodon's default.
    const limits = await this.driver.instanceLimits(this.credentialsFor(identity))
    if (exceedsLimit('mastodon', post.body, limits.characters)) {
      return {
        provider: 'mastodon',
        ok: false,
        error: workspaceText('workspace.networkErrors.mastodonPostLength', { instance: instanceName(identity.external_id), limit: limits.characters }),
        ...account,
      }
    }

    const targetUuid = uuid()
    const createdAt = now()
    await database.insertInto('post_targets').values({
      uuid: targetUuid,
      provider: 'mastodon',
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
      const credentials = this.credentialsFor(identity)
      const mastodon = content?.options?.mastodon
      const quote = mastodon?.quote
      if (quote) await assertPublicHttpUrl(quote)
      const quotedStatusId = quote ? await this.driver.resolvePostId(credentials, quote) : undefined
      const published = await this.driver.publish(
        credentials,
        { text: post.body, media: content?.media, video: content?.video, reply: content?.reply },
        // A retry of the same text to the same account gets the status the
        // first attempt created, instead of creating a second.
        {
          idempotencyKey: mastodonIdempotencyKey(Number(post.id), Number(identity.id), post.body),
          visibility: mastodon?.visibility,
          spoilerText: mastodon?.spoilerText,
          ...(mastodon?.poll && { poll: mastodon.poll }),
          ...(quotedStatusId && { quotedStatusId }),
          language: content?.options?.language,
        },
      )

      const publishedAt = now()
      await database.updateTable('post_targets').set({
        status: 'published',
        published_at: publishedAt,
        remote_uri: published.url || published.uri || null,
        remote_cid: published.cid || null,
        failure_reason: null,
        updated_at: publishedAt,
      }).where('id', '=', target.id).execute()

      return {
        provider: 'mastodon',
        ok: true,
        url: published.url,
        uri: published.uri,
        cid: published.cid,
        targetId: Number(target.id),
        ...account,
      }
    }
    catch (error) {
      // In words the owner can act on, never the network's raw response. Only
      // a sign-in the network no longer accepts marks the account: a 403 is
      // usually one refused post (a duplicate, a missing permission), and
      // treating it as signed out disconnected accounts that were working.
      const explained = explainNetworkError('mastodon', error)
      const message = explained.message
      if (explained.kind === 'expired')
        await markIdentityExpired(identity)
      await database.updateTable('post_targets').set({
        status: 'failed',
        failure_reason: message,
        updated_at: now(),
      }).where('id', '=', target.id).execute()

      return { provider: 'mastodon', ok: false, error: message, targetId: Number(target.id), retry: classifyFailure(error), ...account }
    }
  }

  /** Read each post through the account and instance that published it. */
  async syncMetrics(limit = 100): Promise<{ synced: number, errors?: string[] }> {
    const identities = (await listIdentityRows<SocialIdentityRow>('mastodon'))
      .filter(identity => identity.external_id && isUsableIdentity(identity))
    if (!identities.length) return { synced: 0 }

    let synced = 0
    const errors: string[] = []

    for (const identity of identities) {
      const instance = String(identity.external_id)
      const targets = await publishedMetricTargets('mastodon')
        .where('post_targets.social_identity_id', '=', identity.id).limit(limit).execute() as PublishedMetricTarget[]
      const sameInstance = identities.filter(account => account.external_id === instance)
      if (targets.length < limit && pickDefaultIdentity(sameInstance)?.id === identity.id) {
        // A legacy status ID belongs to its instance. Scope before limiting so
        // unassigned posts from another server cannot consume this one's slots.
        const prefix = `${instance}/`
        const legacy = await publishedMetricTargets('mastodon')
          .where('post_targets.social_identity_id', 'is', null)
          .whereRaw(raw`SUBSTR(post_targets.remote_uri, 1, ${prefix.length}) = ${prefix}`)
          .limit(limit - targets.length).execute() as PublishedMetricTarget[]
        targets.push(...legacy)
      }

      const referenced = targets.flatMap((target) => {
        const remoteId = target.remote_cid || target.remote_uri
        return remoteId ? [{ target, remoteId }] : []
      })
      if (!referenced.length) continue

      let counts: PostMetrics[]
      try {
        counts = await this.driver.metrics(this.credentialsFor(identity), referenced.map(target => target.remoteId))
      }
      catch (error) {
        errors.push(describeNetworkError('mastodon', error, 'metrics'))
        continue
      }

      const byRemote = new Map(counts.map(count => [count.uri, count]))
      const syncedAt = now()
      for (const { target, remoteId } of referenced) {
        const count = byRemote.get(remoteId)
        // A private post can be omitted when a token lacks read access.
        // Keep its last measured counts until the server answers again.
        if (!count) continue
        if (await saveTargetEngagement({
          id: target.id,
          identityId: target.social_identity_id,
          uri: target.remote_uri,
          cid: target.remote_cid,
        }, engagementCounts(count), syncedAt)) synced++
      }
    }

    return { synced, ...(errors.length ? { errors } : {}) }
  }

  /**
   * The purge surface for Mastodon. Personal access tokens don't expire, so
   * the identity is resolved once. Deletes key on the status id — which is
   * stored in `remote_cid`, since `remote_uri` holds the public status URL.
   *
   * Pass an identity id to purge one specific account; without one this is the
   * default account, as before.
   */
  async purgeAdapter(identityId?: number | null): Promise<ProviderPurgeAdapter> {
    const identity = await this.requireIdentity(identityId)
    const credentials = this.credentialsFor(identity)

    return {
      provider: 'mastodon',
      identityId: Number(identity.id),
      handle: identity.handle,
      listPage: cursor => this.driver.listAuthoredPosts(credentials, { cursor }),
      // The driver falls back to the id in a stored status URL, which is what
      // `remote_uri` holds for Mastodon targets.
      deletePost: ref => this.driver.deletePost(credentials, ref),
    }
  }

  /**
   * The framework credential shape. Mastodon has no single host, so the
   * instance base URL travels in `did` — the slot LinkedIn uses for the member
   * URN and Instagram for the account id.
   */
  private credentialsFor(identity: SocialIdentityRow) {
    return {
      handle: identity.handle,
      did: identity.external_id || undefined,
      accessToken: identity.access_token || undefined,
    }
  }

  /**
   * The credentials the DM transport needs. `handle` is the full
   * `@user@instance` form, which is what a direct status has to be addressed
   * to for the reply to reach the same thread.
   */
  async dmIdentity(identityId?: number | null): Promise<{ identityId: number, instance: string, accessToken: string, handle: string }> {
    const identity = await this.requireIdentity(identityId)

    return {
      identityId: Number(identity.id),
      instance: identity.external_id,
      accessToken: String(identity.access_token),
      handle: identity.handle,
    }
  }

  /**
   * The account to act as. A named account must be usable as-is; without a
   * name this is the default account, falling back to the `.env` token.
   */
  private async requireIdentity(identityId?: number | null): Promise<SocialIdentityRow & { external_id: string }> {
    if (identityId) {
      const chosen = await findIdentityRow<SocialIdentityRow>('mastodon', identityId)
      if (chosen && isUsableIdentity(chosen)) return requireStoredInstance(chosen)
      throw unavailableAccountError('Mastodon', chosen)
    }

    const existing = await findIdentityRow<SocialIdentityRow>('mastodon')
    if (existing && isUsableIdentity(existing)) return requireStoredInstance(existing)

    const cfg = this.config()
    if (cfg.instance && cfg.accessToken) {
      const connected = await this.connectFromEnv({ revive: false })
      const identity = connected.id ? await findIdentityRow<SocialIdentityRow>('mastodon', connected.id) : undefined
      if (identity?.access_token) return requireStoredInstance(identity)
    }

    throw new Error(workspaceText('workspace.networkErrors.connectBeforePublishing', { provider: 'Mastodon' }))
  }

  /**
   * Save a token against the account it belongs to.
   *
   * Keyed on the full `@user@host` handle, not `external_id`: that column holds
   * the instance URL (the credentials and DM transport read it from there), so
   * every account on one instance shares it. Mastodon usernames cannot be
   * changed, so the handle is as stable as an account id and already carries
   * the instance — two accounts on one instance, or the same username on two
   * instances, stay distinct.
   */
  private async saveSession(
    input: { instance: string, accessToken: string, account: { accountId: string, username: string, displayName?: string, url: string } },
    options: { revive?: boolean } = {},
  ): Promise<SocialIdentityRow> {
    const accountId = await ensureAccount()
    const driver = await this.ensureDriver()
    const host = input.instance.replace(/^https?:\/\//, '')
    const handle = `@${input.account.username}@${host}`

    return await upsertIdentityRow<SocialIdentityRow>('mastodon', { handle }, {
      handle,
      display_name: input.account.displayName || input.account.username,
      provider: 'mastodon',
      external_id: input.instance,
      auth_status: 'connected',
      access_token: input.accessToken,
      refresh_token: null,
      account_id: accountId,
      social_driver_id: driver.id,
    }, { revive: options.revive })
  }

  private async ensureDriver(): Promise<SocialDriverRow> {
    const existing = await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('provider', '=', 'mastodon')
      .executeTakeFirst()

    if (existing) {
      if (existing.status !== 'active' || existing.character_limit !== this.driver.characterLimit) {
        await database.updateTable('social_drivers').set({
          status: 'active',
          character_limit: this.driver.characterLimit,
          updated_at: now(),
        }).where('id', '=', existing.id).execute()
      }
      return await database.selectFrom('social_drivers').selectAll().where('id', '=', existing.id).executeTakeFirstOrThrow()
    }

    const driverUuid = uuid()
    await database.insertInto('social_drivers').values({
      uuid: driverUuid,
      provider: 'mastodon',
      display_name: 'Mastodon',
      status: 'active',
      character_limit: this.driver.characterLimit,
      capabilities: JSON.stringify({ posts: true, timelines: false, oauth: false, requiresMedia: false }),
      created_at: now(),
      updated_at: now(),
    }).execute()

    return await database.selectFrom('social_drivers').selectAll().where('uuid', '=', driverUuid).executeTakeFirstOrThrow()
  }

  private publicIdentity(row: SocialIdentityRow | undefined) {
    if (!row) {
      return { connected: false, provider: 'mastodon', id: null, handle: null, displayName: null, instance: null, authStatus: 'missing' }
    }
    const connected = row.auth_status === 'connected' && Boolean(row.access_token)
    return {
      connected,
      provider: 'mastodon',
      id: Number(row.id),
      handle: row.handle,
      displayName: row.display_name || null,
      instance: row.external_id || null,
      authStatus: connected ? 'connected' : 'missing',
    }
  }
}

/** "hachyderm.io" from the stored instance URL, for messages. */
function instanceName(instance: string | null | undefined): string {
  try {
    return new URL(String(instance)).host
  }
  catch {
    return workspaceText('workspace.networkErrors.mastodonCurrentInstance')
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const mastodon = new MastodonService()
