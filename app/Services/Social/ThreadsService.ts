import type { NetworkOAuthExchangeOptions } from '../../Support/Social/network-oauth'
import type { PublicAccount } from '../../Support/Social/accounts'
import type { CrosspostTargetResult, ProviderPurgeAdapter, PublishContent } from '../../Support/Social/types'
import { db } from '@stacksjs/database'
import { env } from '@stacksjs/env'
import { log } from '@stacksjs/logging'
import { isUsableIdentity, pickDefaultIdentity, toPublicAccount } from '../../Support/Social/accounts'
import { resolveExternalLinkCard } from '../../Support/Social/link-preview'
import { ThreadsDriver } from './Drivers/ThreadsDriver'
import { findIdentityRow, listIdentityRows, markIdentityExpired, revokeIdentityRow, unavailableAccountError, upsertIdentityRow, saveIdentityTokens } from './identities'
import { refreshOnce } from '../../Support/Social/token-refresh'
import { exceedsLimit } from '../../Support/Social/count-text'
import { syncConnectedMetrics } from './sync-connected-metrics'
import { ensureAccount, expiresAt, now, uuid } from './support'
import { explainNetworkError } from '../../Support/Social/network-errors'
import { networkApps } from '../NetworkAppService'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceChannelsText, workspaceCleanupErrors, workspaceNetworkConsentText, workspaceText } from '../../Support/Localization/workspace'
import { classifyFailure } from '../../Support/Social/retry'

const database = db as any

type SocialIdentityRow = {
  id: number
  handle: string
  display_name?: string | null
  provider: 'threads'
  external_id?: string | null
  auth_status: 'connected' | 'expired' | 'revoked' | 'missing'
  access_token?: string | null
  refresh_token?: string | null
  token_expires_at?: string | null
  account_id?: number | null
  social_driver_id?: number | null
  threads_delete_consent?: boolean | number | null
}

type SocialDriverRow = {
  id: number
  provider: 'threads'
  display_name: string
  status: 'active' | 'planned' | 'disabled'
  character_limit: number
}

interface ThreadsConfig {
  clientId: string
  clientSecret: string
  redirectUrl: string
  graphVersion: string
  accessToken: string
  userId: string
  username: string
  scopes: string[]
}

export class ThreadsService {
  private driver: ThreadsDriver

  constructor() {
    this.driver = new ThreadsDriver({ graphVersion: String(env.THREADS_GRAPH_VERSION || 'v1.0').trim() })
  }

  /**
   * The owner's Threads app (client id, secret, redirect address): from
   * Settings, else the environment. Read each time, so a change in Settings
   * applies without a restart, in every process.
   */
  private async config(): Promise<ThreadsConfig> {
    const app = await networkApps.credentials('threads')
    return {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      redirectUrl: app.redirectUrl,
      graphVersion: String(env.THREADS_GRAPH_VERSION || 'v1.0').trim(),
      accessToken: String(env.THREADS_ACCESS_TOKEN || '').trim(),
      userId: String(env.THREADS_USER_ID || '').trim(),
      username: String(env.THREADS_USERNAME || '').trim(),
      scopes: [
        'threads_basic',
        'threads_content_publish',
        ...(app.engagementMetrics ? ['threads_manage_insights'] : []),
        ...(app.threadsCleanup ? ['threads_delete'] : []),
      ],
    }
  }

  /**
   * The network card's state: top-level fields describe the default account
   * (unchanged for existing callers), `accounts` lists every connected one.
   */
  async status(preloaded?: { rows?: SocialIdentityRow[], app?: Awaited<ReturnType<typeof networkApps.status>> }) {
    const [rows, app] = await Promise.all([
      preloaded?.rows ? Promise.resolve(preloaded.rows) : listIdentityRows<SocialIdentityRow>('threads', { statusOnly: true }),
      preloaded?.app ? Promise.resolve(preloaded.app) : networkApps.status('threads'),
    ])
    const identity = pickDefaultIdentity(rows)
    const connected = identity?.auth_status === 'connected' && Boolean(identity.access_token)

    return {
      connected,
      provider: 'threads',
      id: identity ? Number(identity.id) : null,
      handle: identity?.handle || null,
      displayName: identity?.display_name || null,
      did: identity?.external_id || null,
      authStatus: connected ? 'connected' : (identity?.handle ? identity.auth_status : 'missing'),
      characterLimit: this.driver.characterLimit,
      canPublish: connected,
      requiresMedia: false,
      configuredFromEnv: Boolean(String(env.THREADS_ACCESS_TOKEN || '').trim() && String(env.THREADS_USER_ID || '').trim()),
      oauthConfigured: Boolean(app.configured && app.redirectUrl),
      accounts: rows.map(row => toPublicAccount(row, { isDefault: Number(row.id) === Number(identity?.id) })),
    }
  }

  async listAccounts(): Promise<PublicAccount[]> {
    return (await this.status()).accounts
  }

  /** The account a bare `threads` target publishes through, without connecting anything. */
  async defaultIdentityId(): Promise<number | null> {
    const identity = await findIdentityRow<SocialIdentityRow>('threads')
    return isUsableIdentity(identity) ? Number(identity!.id) : null
  }

  /** Disconnect one account: tokens dropped, row kept for its posts' history. */
  async disconnect(identityId: number): Promise<PublicAccount> {
    return toPublicAccount(await revokeIdentityRow('threads', identityId))
  }

  async prepareAuthorization(): Promise<{ url: string, requestedScopes: string[] }> {
    const cfg = (await this.config())
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new UserFacingError(workspaceText('workspace.networkConsent.addCredentials', { network: 'Threads' }))
    }
    if (!cfg.redirectUrl) {
      throw new UserFacingError(workspaceText('workspace.networkConsent.redirectRequired', { network: 'Threads' }))
    }

    const url = this.driver.getAuthUrl({
      clientId: cfg.clientId,
      redirectUrl: cfg.redirectUrl,
      scopes: cfg.scopes,
      state: '',
    })
    return { url, requestedScopes: cfg.scopes }
  }

  async exchangeAuthorizationCode(code: string, { testOnly, requestedScopes }: NetworkOAuthExchangeOptions = {}) {
    const cfg = (await this.config())
    if (!code) throw new UserFacingError(workspaceNetworkConsentText.missingCode)

    const token = await this.driver.exchangeCode({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      redirectUrl: cfg.redirectUrl,
      code,
    })

    // A successful connection must outlast the short-lived authorization
    // token. Leave any existing account in place if the upgrade fails.
    const longLived = await this.driver.exchangeLongLivedToken(cfg.clientSecret, token.accessToken).catch(() => {
      throw new UserFacingError(workspaceNetworkConsentText.threadsLongLived, 'threads_token_exchange_failed')
    })

    const account = await this.driver.resolveAccount(longLived.accessToken)
    if (testOnly) return
    const identity = await this.saveSession({
      accessToken: account.accessToken,
      threadsUserId: account.threadsUserId,
      username: account.username,
      expiresIn: longLived.expiresIn,
      deleteConsent: requestedScopes?.includes('threads_delete'),
    })
    return this.publicIdentity(identity)
  }

  /**
   * Connect using a pre-obtained token from the environment. `revive: false`
   * is the implicit path (a publish falling back to `.env`), which must not
   * bring back an account the user disconnected.
   */
  async connectFromEnv(options: { revive?: boolean } = {}) {
    const cfg = (await this.config())
    if (!cfg.accessToken) {
      throw new Error(workspaceText('workspace.networkErrors.connectFirst', { provider: 'Threads' }))
    }

    let threadsUserId = cfg.userId
    let username = cfg.username || undefined
    let accessToken = cfg.accessToken
    if (!threadsUserId) {
      const account = await this.driver.resolveAccount(cfg.accessToken)
      threadsUserId = account.threadsUserId
      username = account.username
      accessToken = account.accessToken
    }

    // An environment token's grants are the owner's to declare.
    const identity = await this.saveSession({ accessToken, threadsUserId, username, deleteConsent: cfg.scopes.includes('threads_delete') }, { revive: options.revive ?? true })
    return this.publicIdentity(identity)
  }

  /**
   * Publish an already-created post row to Threads. Never throws — failures are
   * recorded on the target and returned so other crosspost providers still
   * succeed. Threads is text-first; an image is optional.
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
      return { provider: 'threads', ok: false, error: messageOf(error), identityId: identityId || undefined }
    }
    const account = { identityId: Number(identity.id), handle: identity.handle }

    if (exceedsLimit('threads', post.body, this.driver.characterLimit)) {
      return {
        provider: 'threads',
        ok: false,
        error: workspaceText('workspace.networkErrors.postLength', { provider: 'Threads', limit: this.driver.characterLimit }),
        ...account,
      }
    }

    const targetUuid = uuid()
    const createdAt = now()
    await database.insertInto('post_targets').values({
      uuid: targetUuid,
      provider: 'threads',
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
      const resolvedExternal = await resolveExternalLinkCard(post.body, content?.external, Boolean(content?.media?.length))
      const published = await this.driver.publish({
        handle: identity.handle,
        did: identity.external_id || undefined,
        accessToken: identity.access_token || undefined,
      }, {
        text: post.body,
        media: content?.media,
        reply: content?.reply,
        ...(resolvedExternal
          ? { external: { uri: resolvedExternal.uri, title: resolvedExternal.title, description: resolvedExternal.description } }
          : {}),
      })

      if (published.warnings?.length)
        log.warn(`[postline] threads publish warnings post=${post.id} account=${identity.handle}: ${published.warnings.join(' ')}`)

      const publishedAt = now()
      await database.updateTable('post_targets').set({
        status: 'published',
        published_at: publishedAt,
        remote_uri: published.uri || null,
        remote_cid: published.cid || null,
        failure_reason: null,
        updated_at: publishedAt,
      }).where('id', '=', target.id).execute()

      return {
        provider: 'threads',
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
      const explained = explainNetworkError('threads', error)
      const message = explained.message
      if (explained.kind === 'expired')
        await markIdentityExpired(identity)
      await database.updateTable('post_targets').set({
        status: 'failed',
        failure_reason: message,
        updated_at: now(),
      }).where('id', '=', target.id).execute()

      return { provider: 'threads', ok: false, error: message, targetId: Number(target.id), retry: classifyFailure(error), ...account }
    }
  }

  /**
   * Deleting for cleanup (#133). Threads can delete a post, but it has no
   * endpoint that lists an account's whole history to Postline, so cleanup
   * works on the posts Postline published (the default scope), not on
   * everything ever posted. Threads allows 100 deletions a day per profile;
   * PurgeService keeps under that.
   */
  async purgeAdapter(identityId?: number | null): Promise<ProviderPurgeAdapter> {
    const identity = await this.requireIdentity(identityId)
    // Meta grants `threads_delete` only to a sign-in that asked for it. Say
    // so at preview, before the owner approves a run that cannot delete.
    if (!(await networkApps.credentials('threads')).threadsCleanup || !Number(identity.threads_delete_consent ?? 0))
      throw new UserFacingError(workspaceCleanupErrors.threadsDeletePermission)
    const credentials = {
      handle: identity.handle,
      did: identity.external_id || undefined,
      accessToken: identity.access_token || undefined,
    }

    return {
      provider: 'threads',
      identityId: Number(identity.id),
      handle: identity.handle,
      listPage: async () => {
        throw new UserFacingError(workspaceText('workspace.cleanupErrors.threadsHistoryUnavailable', { scope: workspaceChannelsText.trackedPosts }))
      },
      deletePost: async (ref) => {
        try {
          await this.driver.deletePost(credentials, ref)
        }
        catch (error) {
          if (explainNetworkError('threads', error, 'delete').kind !== 'permission') throw error
          // This refusal only describes the credential used for this delete.
          await saveIdentityTokens(identity, { threads_delete_consent: false, updated_at: now() })
          throw new UserFacingError(workspaceCleanupErrors.threadsDeletePermission)
        }
      },
    }
  }

  async syncMetrics(limit = 100) {
    if (!(await networkApps.credentials('threads')).engagementMetrics) return { synced: 0 }
    return await syncConnectedMetrics<SocialIdentityRow>('threads', this.driver, async (identity) => {
      const current = await this.refreshIfExpiring(identity)
      if (!current) return
      return {
        handle: current.handle,
        did: current.external_id || undefined,
        accessToken: current.access_token || undefined,
      }
    }, limit)
  }

  /**
   * The account to act as. A named account must be usable as-is; without a
   * name this is the default account, falling back to the `.env` token.
   */
  private async requireIdentity(identityId?: number | null): Promise<SocialIdentityRow> {
    if (identityId) {
      const chosen = await findIdentityRow<SocialIdentityRow>('threads', identityId)
      const current = isUsableIdentity(chosen) ? await this.refreshIfExpiring(chosen!) : undefined
      if (current) return current
      throw unavailableAccountError('Threads', chosen)
    }

    const existing = await findIdentityRow<SocialIdentityRow>('threads')
    if (isUsableIdentity(existing)) {
      const current = await this.refreshIfExpiring(existing!)
      if (current) return current
      throw unavailableAccountError('Threads', await findIdentityRow<SocialIdentityRow>('threads', existing!.id))
    }

    if ((await this.config()).accessToken) {
      const connected = await this.connectFromEnv({ revive: false })
      const identity = connected.id ? await findIdentityRow<SocialIdentityRow>('threads', connected.id) : undefined
      if (identity?.access_token) return identity
    }

    throw new Error(workspaceText('workspace.networkErrors.connectBeforePublishing', { provider: 'Threads' }))
  }

  /**
   * Refresh a long-lived token that's within its pre-expiry window, extending
   * it another ~60 days. Best-effort: a refresh failure leaves the current
   * token in place, so a genuinely dead token still surfaces at publish time
   * (marking the identity expired and prompting a reconnect) rather than here.
   */
  private async refreshIfExpiring(identity: SocialIdentityRow): Promise<SocialIdentityRow | undefined> {
    if (!identity.access_token) return identity

    return await refreshOnce(identity, {
      reload: async () => {
        const row = await findIdentityRow<SocialIdentityRow>('threads', identity.id)
        return isUsableIdentity(row) ? row : undefined
      },
      refresh: async (current) => {
        const refreshed = await this.driver.refreshLongLivedToken(String(current.access_token))
        const nextExpiry = expiresAt(refreshed.expiresIn)
        return await saveIdentityTokens(current, {
          access_token: refreshed.accessToken,
          token_expires_at: nextExpiry,
          auth_status: 'connected',
          updated_at: now(),
        })
      },
      refused: async current => await markIdentityExpired(current),
    })
  }

  /**
   * Renew every connected account's token that is close to expiry. Run daily
   * by `KeepTokensAlive`, so an account nobody posts from stays connected.
   */
  async keepAlive(): Promise<number> {
    const rows = await listIdentityRows<SocialIdentityRow>('threads')
    let renewed = 0
    for (const row of rows.filter(row => isUsableIdentity(row))) {
      const after = await this.refreshIfExpiring(row)
      if (after && after.token_expires_at !== row.token_expires_at) renewed++
    }
    return renewed
  }

  /**
   * Save tokens against the account they belong to, keyed on the Threads user
   * id: reconnecting an account refreshes its row, a different one is added.
   */
  private async saveSession(
    input: { accessToken: string, threadsUserId: string, username?: string, expiresIn?: number, deleteConsent?: boolean },
    options: { revive?: boolean } = {},
  ): Promise<SocialIdentityRow> {
    const accountId = await ensureAccount()
    const driver = await this.ensureDriver()
    const handle = (input.username || input.threadsUserId).trim()

    return await upsertIdentityRow<SocialIdentityRow>('threads', { externalId: input.threadsUserId, handle }, {
      handle,
      display_name: input.username || null,
      provider: 'threads',
      external_id: input.threadsUserId,
      auth_status: 'connected',
      access_token: input.accessToken,
      refresh_token: null,
      token_expires_at: expiresAt(input.expiresIn),
      account_id: accountId,
      social_driver_id: driver.id,
      threads_delete_consent: Boolean(input.deleteConsent),
    }, { revive: options.revive })
  }

  private async ensureDriver(): Promise<SocialDriverRow> {
    const existing = await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('provider', '=', 'threads')
      .executeTakeFirst()

    if (existing) {
      if (existing.status !== 'active' || existing.character_limit !== this.driver.characterLimit) {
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
      provider: 'threads',
      display_name: 'Threads',
      status: 'active',
      character_limit: this.driver.characterLimit,
      capabilities: JSON.stringify({ posts: true, timelines: false, oauth: true, requiresMedia: false }),
      created_at: now(),
      updated_at: now(),
    }).execute()

    return await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('uuid', '=', driverUuid)
      .executeTakeFirstOrThrow()
  }

  private publicIdentity(row: SocialIdentityRow | undefined) {
    if (!row) {
      return {
        connected: false,
        provider: 'threads',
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
      provider: 'threads',
      id: Number(row.id),
      handle: row.handle,
      displayName: row.display_name || null,
      did: row.external_id || null,
      authStatus: connected ? 'connected' : 'missing',
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const threads = new ThreadsService()
