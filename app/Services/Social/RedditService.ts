import type { PublicAccount } from '../../Support/Social/accounts'
import type { NetworkOAuthExchangeOptions } from '../../Support/Social/network-oauth'
import type { CrosspostTargetResult, ProviderPurgeAdapter, PublishContent } from '../../Support/Social/types'
import { db } from '@stacksjs/database'
import { env } from '@stacksjs/env'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceNetworkConsentText, workspaceText } from '../../Support/Localization/workspace'
import { isUsableIdentity, pickDefaultIdentity, toPublicAccount } from '../../Support/Social/accounts'
import { exceedsLimit } from '../../Support/Social/count-text'
import { explainNetworkError } from '../../Support/Social/network-errors'
import { classifyFailure } from '../../Support/Social/retry'
import { refreshOnce } from '../../Support/Social/token-refresh'
import { networkApps } from '../NetworkAppService'
import { RedditDriver } from './Drivers/RedditDriver'
import { findIdentityRow, listIdentityRows, markIdentityExpired, revokeIdentityRow, saveIdentityTokens, unavailableAccountError, upsertIdentityRow } from './identities'
import { ensureAccount, expiresAt, now, uuid } from './support'
import { syncConnectedMetrics } from './sync-connected-metrics'

const database = db as any

type SocialIdentityRow = {
  id: number
  handle: string
  display_name?: string | null
  provider: 'reddit'
  external_id?: string | null
  auth_status: 'connected' | 'expired' | 'revoked' | 'missing'
  access_token?: string | null
  refresh_token?: string | null
  token_expires_at?: string | null
  account_id?: number | null
  social_driver_id?: number | null
}

type SocialDriverRow = {
  id: number
  provider: 'reddit'
  display_name: string
  status: 'active' | 'planned' | 'disabled'
  character_limit: number
}

interface RedditConfig {
  clientId: string
  clientSecret: string
  publicClient: boolean
  redirectUrl: string
  accessToken: string
  refreshToken: string
  username: string
  scopes: string[]
}

export class RedditService {
  driver: RedditDriver

  constructor(driver = new RedditDriver()) {
    this.driver = driver
  }

  private async config(): Promise<RedditConfig> {
    const app = await networkApps.credentials('reddit')
    return {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      publicClient: app.publicClient,
      redirectUrl: app.redirectUrl,
      accessToken: String(env.REDDIT_ACCESS_TOKEN || '').trim(),
      refreshToken: String(env.REDDIT_REFRESH_TOKEN || '').trim(),
      username: String(env.REDDIT_USERNAME || '').trim(),
      scopes: [
        'identity',
        'submit',
        'read',
        'edit',
        'history',
        'mysubreddits',
      ],
    }
  }

  async status(preloaded?: { rows?: SocialIdentityRow[], app?: Awaited<ReturnType<typeof networkApps.status>> }) {
    const [rows, app] = await Promise.all([
      preloaded?.rows ? Promise.resolve(preloaded.rows) : listIdentityRows<SocialIdentityRow>('reddit', { statusOnly: true }),
      preloaded?.app ? Promise.resolve(preloaded.app) : networkApps.status('reddit'),
    ])
    const identity = pickDefaultIdentity(rows)
    const connected = identity?.auth_status === 'connected' && Boolean(identity.access_token)

    return {
      connected,
      provider: 'reddit',
      id: identity ? Number(identity.id) : null,
      handle: identity?.handle || null,
      displayName: identity?.display_name || null,
      did: identity?.external_id || null,
      authStatus: connected ? 'connected' : (identity?.handle ? identity.auth_status : 'missing'),
      characterLimit: this.driver.characterLimit,
      canPublish: connected,
      requiresMedia: false,
      configuredFromEnv: Boolean(String(env.REDDIT_ACCESS_TOKEN || '').trim()),
      oauthConfigured: Boolean(app.configured && app.redirectUrl),
      accounts: rows.map(row => toPublicAccount(row, { isDefault: Number(row.id) === Number(identity?.id) })),
    }
  }

  async listAccounts(): Promise<PublicAccount[]> {
    return (await this.status()).accounts
  }

  async defaultIdentityId(): Promise<number | null> {
    const identity = await findIdentityRow<SocialIdentityRow>('reddit')
    return isUsableIdentity(identity) ? Number(identity!.id) : null
  }

  async disconnect(identityId: number): Promise<PublicAccount> {
    return toPublicAccount(await revokeIdentityRow('reddit', identityId))
  }

  async prepareAuthorization(): Promise<{ url: string, requestedScopes: string[] }> {
    const cfg = await this.config()
    if (!cfg.clientId || (!cfg.publicClient && !cfg.clientSecret)) {
      throw new UserFacingError(workspaceText('workspace.networkConsent.addCredentials', { network: 'Reddit' }))
    }
    if (!cfg.redirectUrl) {
      throw new UserFacingError(workspaceText('workspace.networkConsent.redirectRequired', { network: 'Reddit' }))
    }

    const scopes = [...new Set(cfg.scopes)]
    const url = this.driver.getAuthUrl({
      clientId: cfg.clientId,
      redirectUrl: cfg.redirectUrl,
      scopes,
      state: '',
      duration: 'permanent',
    })
    return { url, requestedScopes: scopes }
  }

  async exchangeAuthorizationCode(code: string, { testOnly }: NetworkOAuthExchangeOptions = {}) {
    const cfg = await this.config()
    if (!code) throw new UserFacingError(workspaceNetworkConsentText.missingCode)

    const token = await this.driver.exchangeCode({
      clientId: cfg.clientId,
      clientSecret: cfg.publicClient ? '' : cfg.clientSecret,
      redirectUrl: cfg.redirectUrl,
      code,
    })

    const account = await this.driver.resolveAccount(token.accessToken)
    if (testOnly) return
    const identity = await this.saveSession({
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      expiresIn: token.expiresIn,
      redditId: account.id,
      username: account.username,
      displayName: account.displayName,
    })
    return this.publicIdentity(identity)
  }

  async connectFromEnv(options: { revive?: boolean } = {}) {
    const cfg = await this.config()
    if (!cfg.accessToken) {
      throw new Error(workspaceText('workspace.networkErrors.connectFirst', { provider: 'Reddit' }))
    }

    const account = await this.driver.resolveAccount(cfg.accessToken)
    const identity = await this.saveSession({
      accessToken: cfg.accessToken,
      refreshToken: cfg.refreshToken || undefined,
      redditId: account.id,
      username: cfg.username || account.username,
      displayName: account.displayName,
    }, { revive: options.revive ?? true })
    return this.publicIdentity(identity)
  }

  async listSubreddits(identityId?: number | null) {
    const identity = await this.requireIdentity(identityId)
    return await this.driver.listSubreddits(String(identity.access_token))
  }

  async listFlairs(subreddit: string, identityId?: number | null) {
    const identity = await this.requireIdentity(identityId)
    return await this.driver.listFlairs(String(identity.access_token), subreddit)
  }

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
      return { provider: 'reddit', ok: false, error: messageOf(error), identityId: identityId || undefined }
    }
    const account = { identityId: Number(identity.id), handle: identity.handle }

    if (exceedsLimit('reddit', post.body, this.driver.characterLimit)) {
      return {
        provider: 'reddit',
        ok: false,
        error: workspaceText('workspace.networkErrors.postLength', { provider: 'Reddit', limit: this.driver.characterLimit }),
        ...account,
      }
    }

    const targetUuid = uuid()
    const createdAt = now()
    await database.insertInto('post_targets').values({
      uuid: targetUuid,
      provider: 'reddit',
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
      const published = await this.driver.publish({
        handle: identity.handle,
        did: identity.external_id || undefined,
        accessToken: identity.access_token || undefined,
      }, {
        text: post.body,
        title: content?.title,
        media: content?.media,
        external: content?.external,
        reddit: content?.options?.reddit,
      })

      const publishedAt = now()
      await database.updateTable('post_targets').set({
        status: 'published',
        published_at: publishedAt,
        remote_uri: published.uri || null,
        remote_cid: published.cid || null,
        remote_url: published.url || null,
        failure_reason: null,
        updated_at: publishedAt,
      }).where('id', '=', target.id).execute()

      return {
        provider: 'reddit',
        ok: true,
        url: published.url,
        uri: published.uri,
        cid: published.cid,
        targetId: Number(target.id),
        ...account,
      }
    }
    catch (error) {
      const explained = explainNetworkError('reddit', error)
      const message = explained.message
      if (explained.kind === 'expired')
        await markIdentityExpired(identity)
      await database.updateTable('post_targets').set({
        status: 'failed',
        failure_reason: message,
        updated_at: now(),
      }).where('id', '=', target.id).execute()

      return { provider: 'reddit', ok: false, error: message, targetId: Number(target.id), retry: classifyFailure(error), ...account }
    }
  }

  async purgeAdapter(identityId?: number | null): Promise<ProviderPurgeAdapter> {
    const identity = await this.requireIdentity(identityId)
    const credentials = {
      handle: identity.handle,
      did: identity.external_id || undefined,
      accessToken: identity.access_token || undefined,
    }

    return {
      provider: 'reddit',
      identityId: Number(identity.id),
      handle: identity.handle,
      listPage: async (cursor?: string) => await this.driver.listAuthoredPosts(credentials, cursor),
      deletePost: async ref => await this.driver.deletePost(credentials, ref),
    }
  }

  async syncMetrics(limit = 100) {
    if (!(await networkApps.credentials('reddit')).engagementMetrics) return { synced: 0 }
    return await syncConnectedMetrics<SocialIdentityRow>('reddit', this.driver as any, async (identity) => {
      const current = await this.refreshIfExpiring(identity)
      if (!current) return
      return {
        handle: current.handle,
        did: current.external_id || undefined,
        accessToken: current.access_token || undefined,
      }
    }, limit)
  }

  private async requireIdentity(identityId?: number | null): Promise<SocialIdentityRow> {
    if (identityId) {
      const chosen = await findIdentityRow<SocialIdentityRow>('reddit', identityId)
      const current = isUsableIdentity(chosen) ? await this.refreshIfExpiring(chosen!) : undefined
      if (current) return current
      throw unavailableAccountError('Reddit', chosen)
    }

    const existing = await findIdentityRow<SocialIdentityRow>('reddit')
    if (isUsableIdentity(existing)) {
      const current = await this.refreshIfExpiring(existing!)
      if (current) return current
      throw unavailableAccountError('Reddit', await findIdentityRow<SocialIdentityRow>('reddit', existing!.id))
    }

    if ((await this.config()).accessToken) {
      const connected = await this.connectFromEnv({ revive: false })
      const identity = connected.id ? await findIdentityRow<SocialIdentityRow>('reddit', connected.id) : undefined
      if (identity?.access_token) return identity
    }

    throw new Error(workspaceText('workspace.networkErrors.connectBeforePublishing', { provider: 'Reddit' }))
  }

  private async refreshIfExpiring(identity: SocialIdentityRow): Promise<SocialIdentityRow | undefined> {
    if (!identity.refresh_token) return identity
    const cfg = await this.config()
    if (!cfg.clientId || (!cfg.publicClient && !cfg.clientSecret)) return identity

    return await refreshOnce(identity, {
      reload: async () => {
        const row = await findIdentityRow<SocialIdentityRow>('reddit', identity.id)
        return isUsableIdentity(row) ? row : undefined
      },
      refresh: async (current) => {
        const refreshed = await this.driver.refreshToken({
          clientId: cfg.clientId,
          clientSecret: cfg.publicClient ? '' : cfg.clientSecret,
          refreshToken: String(current.refresh_token),
        })
        return await saveIdentityTokens(current, {
          access_token: refreshed.accessToken,
          refresh_token: refreshed.refreshToken || current.refresh_token || null,
          token_expires_at: expiresAt(refreshed.expiresIn),
          auth_status: 'connected',
          updated_at: now(),
        })
      },
      refused: async current => await markIdentityExpired(current),
    })
  }

  async keepAlive(): Promise<number> {
    const rows = await listIdentityRows<SocialIdentityRow>('reddit')
    let renewed = 0
    for (const row of rows.filter(row => isUsableIdentity(row))) {
      const after = await this.refreshIfExpiring(row)
      if (after && after.token_expires_at !== row.token_expires_at) renewed++
    }
    return renewed
  }

  private async saveSession(
    input: { accessToken: string, refreshToken?: string, expiresIn?: number, redditId: string, username: string, displayName?: string },
    options: { revive?: boolean } = {},
  ): Promise<SocialIdentityRow> {
    const accountId = await ensureAccount()
    const driver = await this.ensureDriver()
    const handle = input.username.replace(/^u\//i, '').trim()

    return await upsertIdentityRow<SocialIdentityRow>('reddit', { externalId: input.redditId, handle }, {
      handle,
      display_name: input.displayName || handle,
      provider: 'reddit',
      external_id: input.redditId,
      auth_status: 'connected',
      access_token: input.accessToken,
      refresh_token: input.refreshToken || null,
      token_expires_at: expiresAt(input.expiresIn),
      account_id: accountId,
      social_driver_id: driver.id,
    }, { revive: options.revive })
  }

  private async ensureDriver(): Promise<SocialDriverRow> {
    const existing = await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('provider', '=', 'reddit')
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
      provider: 'reddit',
      display_name: 'Reddit',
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
        provider: 'reddit',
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
      provider: 'reddit',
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

export const reddit = new RedditService()
