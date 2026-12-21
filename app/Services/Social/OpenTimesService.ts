import type { OpenTimesCredentials } from './Drivers/OpenTimesDriver'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { UserFacingError } from '../../Support/Http/user-error'
import { openToken, sealToken } from '../../Support/Social/token-vault'
import { normalizeOpenTimesSiteUrl, OpenTimesDriver } from './Drivers/OpenTimesDriver'
import { ensureAccount, now, uuid } from './support'

const database = db as any

export interface OpenTimesConnectionStatus {
  connected: boolean
  id: number | null
  siteUrl: string | null
  publicationSlug: string | null
  publicationName: string | null
  publicUrl: string | null
  authStatus: 'connected' | 'expired' | 'revoked' | 'missing'
  configuredFromEnv: boolean
}

export interface ActiveOpenTimesCredentials extends OpenTimesCredentials {
  connectionId: number | null
  publicationSlug: string | null
  publicationName: string | null
  publicUrl: string | null
}

interface ConnectionRow {
  id: number
  uuid: string
  account_id: number
  site_url: string
  publication_slug: string
  publication_name: string
  public_url: string | null
  auth_status: 'connected' | 'expired' | 'revoked'
  access_token: string | null
  created_at: string
  updated_at: string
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

  private async latestRow(): Promise<ConnectionRow | undefined> {
    try {
      return await database
        .selectFrom('opentimes_connections')
        .selectAll()
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst() as ConnectionRow | undefined
    }
    catch {
      return undefined
    }
  }

  private async activeRow(): Promise<ConnectionRow | undefined> {
    try {
      return await database
        .selectFrom('opentimes_connections')
        .selectAll()
        .where('auth_status', '!=', 'revoked')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst() as ConnectionRow | undefined
    }
    catch {
      return undefined
    }
  }

  private async openRowToken(row: ConnectionRow): Promise<string | null> {
    if (!row.access_token) return null
    try {
      return await openToken(row.access_token)
    }
    catch {
      return null
    }
  }

  async status(): Promise<OpenTimesConnectionStatus> {
    const cfg = this.envConfig()
    const row = await this.activeRow()
    if (!row) {
      if (cfg.siteUrl && cfg.accessToken) {
        const latest = await this.latestRow()
        if (!latest) {
          try {
            const siteUrl = normalizeOpenTimesSiteUrl(cfg.siteUrl)
            return {
              connected: true,
              id: null,
              siteUrl,
              publicationSlug: null,
              publicationName: new URL(siteUrl).host,
              publicUrl: siteUrl,
              authStatus: 'connected',
              configuredFromEnv: true,
            }
          }
          catch {}
        }
      }
      return {
        connected: false,
        id: null,
        siteUrl: null,
        publicationSlug: null,
        publicationName: null,
        publicUrl: null,
        authStatus: 'missing',
        configuredFromEnv: Boolean(cfg.siteUrl && cfg.accessToken),
      }
    }

    const token = await this.openRowToken(row)
    const connected = row.auth_status === 'connected' && Boolean(token)
    return {
      connected,
      id: Number(row.id),
      siteUrl: row.site_url,
      publicationSlug: row.publication_slug,
      publicationName: row.publication_name,
      publicUrl: row.public_url || row.site_url,
      authStatus: connected ? 'connected' : (token ? row.auth_status : 'expired'),
      configuredFromEnv: Boolean(cfg.siteUrl && cfg.accessToken),
    }
  }

  async connect(input: { siteUrl: string, accessToken: string }): Promise<OpenTimesConnectionStatus> {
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
      throw new UserFacingError(error instanceof Error ? error.message : String(error))
    }

    const accountId = await ensureAccount()
    const sealed = await sealToken(accessToken)
    const stamp = now()
    const connUuid = uuid()

    // Keep one active publication target for the Blog channel; older active rows
    // are revoked (not deleted) so historical remote_connection_id links remain valid.
    await database.updateTable('opentimes_connections')
      .set({ auth_status: 'revoked', access_token: null, updated_at: stamp })
      .where('auth_status', '!=', 'revoked')
      .execute()

    await database.insertInto('opentimes_connections').values({
      uuid: connUuid,
      account_id: accountId,
      site_url: siteUrl,
      publication_slug: pub.slug,
      publication_name: pub.name,
      public_url: pub.publicUrl || siteUrl,
      auth_status: 'connected',
      access_token: sealed,
      created_at: stamp,
      updated_at: stamp,
    }).execute()

    return await this.status()
  }

  async disconnect(): Promise<OpenTimesConnectionStatus> {
    const stamp = now()
    await database.updateTable('opentimes_connections')
      .set({ auth_status: 'revoked', access_token: null, updated_at: stamp })
      .where('auth_status', '!=', 'revoked')
      .execute()
    return await this.status()
  }

  async markExpired(connectionId: number | null): Promise<void> {
    if (!connectionId) return
    try {
      await database.updateTable('opentimes_connections')
        .set({ auth_status: 'expired', updated_at: now() })
        .where('id', '=', connectionId)
        .where('auth_status', '=', 'connected')
        .execute()
    }
    catch {}
  }

  async activeCredentials(): Promise<ActiveOpenTimesCredentials | null> {
    const row = await this.activeRow()
    if (row) {
      if (row.auth_status !== 'connected') return null
      const token = await this.openRowToken(row)
      if (!token) return null
      return {
        connectionId: Number(row.id),
        siteUrl: row.site_url,
        accessToken: token,
        publicationSlug: row.publication_slug,
        publicationName: row.publication_name,
        publicUrl: row.public_url || row.site_url,
      }
    }

    // Env fallback only when the user has not explicitly disconnected in the UI.
    const latest = await this.latestRow()
    if (latest?.auth_status === 'revoked') return null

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
}

export const openTimes = new OpenTimesService()
