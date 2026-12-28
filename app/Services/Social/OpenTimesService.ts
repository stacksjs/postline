import type { PublicAccount } from '../../Support/Social/accounts'
import type { CrosspostTargetResult, PublishContent } from '../../Support/Social/types'
import type { OpenTimesCredentials } from './Drivers/OpenTimesDriver'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceText } from '../../Support/Localization/workspace'
import { isUsableIdentity, pickDefaultIdentity, toPublicAccount } from '../../Support/Social/accounts'
import { blogArticle } from '../../Support/Social/blog-article'
import { excerptFromBlogMarkdown } from '../../Support/Social/blog-markdown'
import { exceedsLimit } from '../../Support/Social/count-text'
import { connectionError } from '../../Support/Social/network-errors'
import { classifyFailure } from '../../Support/Social/retry'
import {
  normalizeOpenTimesSiteUrl,
  OpenTimesApiError,
  OpenTimesDriver,
  sanitizeOpenTimesRemotePath,
  sanitizeOpenTimesRemoteUrl,
} from './Drivers/OpenTimesDriver'
import { findIdentityRow, listIdentityRows, markIdentityExpired, revokeIdentityRow, unavailableAccountError, upsertIdentityRow } from './identities'
import { ensureAccount, now, uuid } from './support'

const database = db as any

export const OPENTIMES_CHARACTER_LIMIT = 50_000

export interface OpenTimesConnectionStatus {
  connected: boolean
  provider: 'opentimes'
  id: number | null
  handle: string | null
  displayName: string | null
  instance: string | null
  siteUrl: string | null
  publicationSlug: string | null
  publicationName: string | null
  publicUrl: string | null
  authStatus: 'connected' | 'expired' | 'revoked' | 'missing'
  characterLimit: number
  canPublish: boolean
  requiresMedia: boolean
  configuredFromEnv: boolean
  accounts: PublicAccount[]
}

export interface ActiveOpenTimesCredentials extends OpenTimesCredentials {
  connectionId: number | null
  publicationSlug: string | null
  publicationName: string | null
  publicUrl: string | null
}

type SocialIdentityRow = {
  id: number
  handle: string
  display_name?: string | null
  provider: 'opentimes'
  external_id?: string | null
  auth_status: 'connected' | 'expired' | 'revoked' | 'missing'
  access_token?: string | null
  account_id?: number | null
  social_driver_id?: number | null
  is_default?: number | boolean | null
}

type SocialDriverRow = {
  id: number
  provider: 'opentimes'
  display_name: string
  status: 'active' | 'planned' | 'disabled'
  character_limit: number
}

export function encodeOpenTimesRef(siteUrl: string, slug: string, publicUrl?: string | null): string {
  return `${siteUrl}|${slug}|${publicUrl || siteUrl}`
}

export function parseOpenTimesRef(raw: string | null | undefined): {
  siteUrl: string | null
  slug: string | null
  publicUrl: string | null
} {
  const value = String(raw || '').trim()
  if (!value) return { siteUrl: null, slug: null, publicUrl: null }
  const parts = value.split('|')
  const siteUrl = parts[0]?.trim() || null
  const slug = parts[1]?.trim() || null
  const publicUrl = parts[2]?.trim() || siteUrl
  return { siteUrl, slug, publicUrl }
}

function slugifyTitle(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '')
    .normalize('NFC')
    .trim()
    .replace(/[\s-]+/g, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '') || 'post'
}

export class OpenTimesService {
  driver: OpenTimesDriver

  constructor(driver = new OpenTimesDriver()) {
    this.driver = driver
  }

  private envConfig() {
    return {
      siteUrl: String(process.env.OPENTIMES_SITE_URL || '').trim(),
      accessToken: String(process.env.OPENTIMES_ACCESS_TOKEN || '').trim(),
    }
  }

  private async hasRevokedIdentity(): Promise<boolean> {
    try {
      const row = await database
        .selectFrom('social_identities')
        .select(['id'])
        .where('provider', '=', 'opentimes')
        .where('auth_status', '=', 'revoked')
        .limit(1)
        .executeTakeFirst()
      return Boolean(row)
    }
    catch {
      return false
    }
  }

  async status(preloaded?: { rows?: SocialIdentityRow[] }): Promise<OpenTimesConnectionStatus> {
    const cfg = this.envConfig()
    const rows = preloaded?.rows ?? await listIdentityRows<SocialIdentityRow>('opentimes', { statusOnly: true })
    const identity = pickDefaultIdentity(rows)
    const connected = identity?.auth_status === 'connected' && Boolean(identity.access_token)
    const ref = parseOpenTimesRef(identity?.external_id)

    if (!identity && cfg.siteUrl && cfg.accessToken && !(await this.hasRevokedIdentity())) {
      try {
        const siteUrl = normalizeOpenTimesSiteUrl(cfg.siteUrl)
        const host = new URL(siteUrl).host
        return {
          connected: true,
          provider: 'opentimes',
          id: null,
          handle: host,
          displayName: siteUrl,
          instance: siteUrl,
          siteUrl,
          publicationSlug: null,
          publicationName: host,
          publicUrl: siteUrl,
          authStatus: 'connected',
          characterLimit: OPENTIMES_CHARACTER_LIMIT,
          canPublish: true,
          requiresMedia: false,
          configuredFromEnv: true,
          accounts: [],
        }
      }
      catch {}
    }

    return {
      connected,
      provider: 'opentimes',
      id: identity ? Number(identity.id) : null,
      handle: identity?.handle || null,
      displayName: identity?.display_name || null,
      instance: ref.siteUrl,
      siteUrl: ref.siteUrl,
      publicationSlug: ref.slug,
      publicationName: identity?.handle || null,
      publicUrl: ref.publicUrl || identity?.display_name || ref.siteUrl,
      authStatus: connected ? 'connected' : (identity?.handle ? identity.auth_status : 'missing'),
      characterLimit: OPENTIMES_CHARACTER_LIMIT,
      canPublish: connected,
      requiresMedia: false,
      configuredFromEnv: Boolean(cfg.siteUrl && cfg.accessToken),
      accounts: rows.map(row => toPublicAccount(row, { isDefault: Number(row.id) === Number(identity?.id) })),
    }
  }

  async listAccounts(): Promise<PublicAccount[]> {
    return (await this.status()).accounts
  }

  async defaultIdentityId(): Promise<number | null> {
    const identity = await findIdentityRow<SocialIdentityRow>('opentimes')
    return isUsableIdentity(identity) ? Number(identity!.id) : null
  }

  async connect(
    input: { siteUrl: string, accessToken: string },
    options: { revive?: boolean } = {},
  ): Promise<OpenTimesConnectionStatus> {
    let siteUrl: string
    try {
      siteUrl = normalizeOpenTimesSiteUrl(input.siteUrl)
    }
    catch (error) {
      throw new UserFacingError(error instanceof Error ? error.message : String(error))
    }

    const accessToken = String(input.accessToken || '').trim()
    if (!accessToken)
      throw new UserFacingError('Paste an Open Times API token to connect.')

    let pub
    try {
      pub = await this.driver.verifyPublication({ siteUrl, accessToken })
    }
    catch (error) {
      const translated = connectionError('opentimes', error)
      if (translated instanceof UserFacingError) throw translated
      throw new UserFacingError(translated instanceof Error ? translated.message : String(translated))
    }

    const accountId = await ensureAccount()
    const driverRow = await this.ensureDriver()
    const externalId = encodeOpenTimesRef(siteUrl, pub.slug, pub.publicUrl)
    // Match an existing publication by origin + slug so reconnecting after a
    // custom domain or title change updates the row in place instead of
    // creating a duplicate channel entry.
    const existingRows = await listIdentityRows<SocialIdentityRow>('opentimes', { includeRevoked: true })
    const existingPub = existingRows.find((row) => {
      const ref = parseOpenTimesRef(row.external_id)
      return ref.siteUrl === siteUrl && ref.slug === pub.slug
    })
    const lookupExternalId = existingPub?.external_id || externalId

    await upsertIdentityRow<SocialIdentityRow>('opentimes', { externalId: lookupExternalId, handle: pub.name }, {
      handle: pub.name,
      display_name: pub.publicUrl || siteUrl,
      provider: 'opentimes',
      external_id: externalId,
      auth_status: 'connected',
      access_token: accessToken,
      account_id: accountId,
      social_driver_id: driverRow.id,
    }, { revive: options.revive ?? true })

    return await this.status()
  }

  async connectFromEnv(options: { revive?: boolean } = {}): Promise<OpenTimesConnectionStatus> {
    const cfg = this.envConfig()
    if (!cfg.siteUrl || !cfg.accessToken)
      throw new Error(workspaceText('workspace.networkErrors.connectFirst', { provider: 'The Open Times' }))
    return await this.connect(cfg, options)
  }

  async disconnect(identityId: number): Promise<PublicAccount>
  async disconnect(): Promise<OpenTimesConnectionStatus>
  async disconnect(identityId?: number): Promise<PublicAccount | OpenTimesConnectionStatus> {
    if (typeof identityId === 'number' && identityId > 0)
      return toPublicAccount(await revokeIdentityRow('opentimes', identityId))

    const rows = await listIdentityRows<SocialIdentityRow>('opentimes', { statusOnly: true })
    for (const row of rows)
      await revokeIdentityRow('opentimes', Number(row.id))
    return await this.status()
  }

  async markExpired(connectionId: number | null): Promise<void> {
    if (!connectionId) return
    try {
      await database.updateTable('social_identities')
        .set({ auth_status: 'expired', updated_at: now() })
        .where('id', '=', connectionId)
        .where('provider', '=', 'opentimes')
        .where('auth_status', '=', 'connected')
        .execute()
    }
    catch {}
  }

  async credentialsFor(identityId?: number | null): Promise<ActiveOpenTimesCredentials | null> {
    const row = identityId
      ? await findIdentityRow<SocialIdentityRow>('opentimes', identityId)
      : await findIdentityRow<SocialIdentityRow>('opentimes')

    if (row && isUsableIdentity(row)) {
      const ref = parseOpenTimesRef(row.external_id)
      if (!ref.siteUrl) return null
      return {
        connectionId: Number(row.id),
        siteUrl: ref.siteUrl,
        accessToken: String(row.access_token),
        publicationSlug: ref.slug,
        publicationName: row.handle,
        publicUrl: ref.publicUrl || row.display_name || ref.siteUrl,
      }
    }

    if (identityId) return null
    if (await this.hasRevokedIdentity()) return null

    const cfg = this.envConfig()
    if (!cfg.siteUrl || !cfg.accessToken) return null
    try {
      const siteUrl = normalizeOpenTimesSiteUrl(cfg.siteUrl)
      return {
        connectionId: null,
        siteUrl,
        accessToken: cfg.accessToken,
        publicationSlug: null,
        publicationName: new URL(siteUrl).host,
        publicUrl: siteUrl,
      }
    }
    catch {
      return null
    }
  }

  async activeCredentials(): Promise<ActiveOpenTimesCredentials | null> {
    return await this.credentialsFor()
  }

  async publishToPost(
    post: { id: number, body: string },
    content?: PublishContent,
    identityId?: number | null,
  ): Promise<CrosspostTargetResult> {
    const driverRow = await this.ensureDriver()

    let identity: SocialIdentityRow | null = null
    let creds: ActiveOpenTimesCredentials | null = null
    try {
      if (identityId) {
        const chosen = await findIdentityRow<SocialIdentityRow>('opentimes', identityId)
        if (!isUsableIdentity(chosen)) throw unavailableAccountError('The Open Times', chosen)
        identity = chosen!
        creds = await this.credentialsFor(Number(chosen!.id))
      }
      else {
        const existing = await findIdentityRow<SocialIdentityRow>('opentimes')
        if (isUsableIdentity(existing)) {
          identity = existing!
          creds = await this.credentialsFor(Number(existing!.id))
        }
        else {
          creds = await this.credentialsFor()
        }
      }
      if (!creds)
        throw new Error(workspaceText('workspace.networkErrors.connectBeforePublishing', { provider: 'The Open Times' }))
    }
    catch (error) {
      return {
        provider: 'opentimes',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        identityId: identityId || undefined,
      }
    }

    const account = identity ? { identityId: Number(identity.id), handle: identity.handle } : {}

    if (exceedsLimit('opentimes', post.body, OPENTIMES_CHARACTER_LIMIT)) {
      return {
        provider: 'opentimes',
        ok: false,
        error: workspaceText('workspace.networkErrors.postLength', { provider: 'The Open Times', limit: OPENTIMES_CHARACTER_LIMIT }),
        ...account,
      }
    }

    const targetUuid = uuid()
    const createdAt = now()
    await database.insertInto('post_targets').values({
      uuid: targetUuid,
      provider: 'opentimes',
      status: 'publishing',
      post_id: post.id,
      social_driver_id: driverRow.id,
      social_identity_id: identity ? identity.id : null,
      created_at: createdAt,
      updated_at: createdAt,
    }).execute()

    const target = await database
      .selectFrom('post_targets')
      .selectAll()
      .where('uuid', '=', targetUuid)
      .executeTakeFirstOrThrow()

    try {
      const { title, body: rawArticleText } = blogArticle(post.body, content?.title)
      const articleText = rawArticleText.trim()
      const excerpt = excerptFromBlogMarkdown(articleText)
      const slug = slugifyTitle(title)

      let firstImageUrl: string | null = null
      const uploadedMarkdown: string[] = []
      for (const item of content?.media ?? []) {
        if (!item.bytes?.length) {
          if (item.url && !firstImageUrl) {
            const safeExternal = sanitizeOpenTimesRemoteUrl(item.url) || sanitizeOpenTimesRemotePath(item.url)
            if (safeExternal) firstImageUrl = safeExternal
          }
          continue
        }
        const uploaded = await this.driver.uploadMedia(creds, {
          bytes: item.bytes,
          mimeType: item.mimeType || 'image/png',
          altText: item.altText || undefined,
        })
        const remoteRef = sanitizeOpenTimesRemotePath(uploaded.path) || sanitizeOpenTimesRemoteUrl(uploaded.url)
        if (!remoteRef)
          throw new OpenTimesApiError('The Open Times returned an invalid image URL.', 502)
        if (!firstImageUrl) firstImageUrl = remoteRef
        const safeAlt = String(item.altText || '').replace(/[\r\n]+/g, ' ').replaceAll('[', '\\[').replaceAll(']', '\\]').trim()
        uploadedMarkdown.push(`![${safeAlt}](${remoteRef})`)
      }

      const finalBody = uploadedMarkdown.length
        ? `${articleText}\n\n${uploadedMarkdown.join('\n\n')}`.trim()
        : articleText

      const blogOpts = content?.options?.blog
      const idempotencyKey = `postline-ot-${post.id}-${creds.connectionId ?? 'env'}-${Bun.hash(`${title}\n${articleText}`).toString(36)}`
      const remote = await this.driver.createPost(creds, {
        title,
        body: finalBody,
        excerpt: excerpt || null,
        slug,
        status: 'published',
        access: blogOpts?.access === 'paid' ? 'paid' : 'free',
        tags: blogOpts?.tags,
        imageUrl: firstImageUrl,
        sendNewsletter: blogOpts?.sendNewsletter === true,
        externalSourceId: String(post.id),
      }, { idempotencyKey })

      const publishedAt = now()
      const safeRemotePath = sanitizeOpenTimesRemotePath(remote.path) ?? '/'
      const remoteUrl = sanitizeOpenTimesRemoteUrl(remote.url) || `${creds.siteUrl}${safeRemotePath}`
      const accountId = await ensureAccount()

      await database.transaction((tx: typeof database) => {
        const existingBlog = tx.selectFrom('blog_posts')
          .select(['id'])
          .where('post_id', '=', post.id)
          .where('remote_post_id', 'is', null)
          .executeTakeFirst()

        if (existingBlog) {
          tx.updateTable('blog_posts').set({
            remote_provider: 'opentimes',
            remote_connection_id: creds!.connectionId,
            remote_post_id: String(remote.id),
            remote_url: remoteUrl,
            remote_synced_at: publishedAt,
            updated_at: publishedAt,
          }).where('id', '=', existingBlog.id).execute()
        }
        else {
          const uniqueSlug = `${slug}-${uuid().slice(0, 6)}`
          tx.insertInto('blog_posts').values({
            uuid: uuid(),
            title,
            slug: uniqueSlug,
            body: post.body.trim(),
            published_body: finalBody,
            excerpt,
            status: 'published',
            access: blogOpts?.access === 'paid' ? 'paid' : 'free',
            published_at: publishedAt,
            remote_provider: 'opentimes',
            remote_connection_id: creds!.connectionId,
            remote_post_id: String(remote.id),
            remote_url: remoteUrl,
            remote_synced_at: publishedAt,
            post_id: post.id,
            account_id: accountId,
            created_at: publishedAt,
            updated_at: publishedAt,
          }).execute()
        }

        tx.updateTable('post_targets').set({
          status: 'published',
          published_at: publishedAt,
          remote_uri: remoteUrl,
          remote_cid: String(remote.id),
          remote_url: remoteUrl,
          failure_reason: null,
          updated_at: publishedAt,
        }).where('id', '=', target.id).execute()
      })

      return {
        provider: 'opentimes',
        ok: true,
        url: remoteUrl,
        uri: remoteUrl,
        cid: String(remote.id),
        targetId: Number(target.id),
        ...account,
      }
    }
    catch (error) {
      if (error instanceof OpenTimesApiError && error.status === 401 && identity)
        await markIdentityExpired(identity)
      const message = error instanceof Error ? error.message : String(error)
      await database.updateTable('post_targets').set({
        status: 'failed',
        failure_reason: message.slice(0, 1000),
        updated_at: now(),
      }).where('id', '=', target.id).execute()

      return {
        provider: 'opentimes',
        ok: false,
        error: message,
        targetId: Number(target.id),
        retry: classifyFailure(error),
        ...account,
      }
    }
  }

  private async ensureDriver(): Promise<SocialDriverRow> {
    const existing = await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('provider', '=', 'opentimes')
      .executeTakeFirst()

    if (existing) {
      if (existing.status !== 'active' || existing.character_limit !== OPENTIMES_CHARACTER_LIMIT) {
        await database.updateTable('social_drivers').set({
          status: 'active',
          character_limit: OPENTIMES_CHARACTER_LIMIT,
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
      provider: 'opentimes',
      display_name: 'The Open Times',
      status: 'active',
      character_limit: OPENTIMES_CHARACTER_LIMIT,
      capabilities: JSON.stringify({ posts: true, timelines: false, oauth: false, requiresMedia: false }),
      created_at: now(),
      updated_at: now(),
    }).execute()

    return await database
      .selectFrom('social_drivers')
      .selectAll()
      .where('uuid', '=', driverUuid)
      .executeTakeFirstOrThrow()
  }
}

export const openTimes = new OpenTimesService()
