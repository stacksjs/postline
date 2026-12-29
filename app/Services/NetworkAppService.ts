/**
 * The owner's developer app on each OAuth network: where its client id and
 * secret come from, and the address the network sends the owner back to.
 *
 * Settings win over the environment. The environment still works, so an
 * install configured through `.env` keeps working, but nothing needs it:
 * the Mac app reads no `.env`, and could not connect these networks at all.
 */
import process from 'node:process'
import { db } from '@stacksjs/database'
import { isDesktopAgent } from '../Support/Auth/native'
import { UserFacingError } from '../Support/Http/user-error'
import { workspaceNetworkAppErrors } from '../Support/Localization/workspace'
import { openToken, sealToken } from '../Support/Social/token-vault'
import { now } from './Social/support'
import { twitterReadUsage } from './Social/TwitterReadBudget'

const database = db as any

export type AppNetwork = 'twitter' | 'linkedin' | 'instagram' | 'threads' | 'reddit'
export const APP_NETWORKS: readonly AppNetwork[] = ['twitter', 'linkedin', 'instagram', 'threads', 'reddit']

const ENV_PREFIX: Record<AppNetwork, string> = { twitter: 'TWITTER', linkedin: 'LINKEDIN', instagram: 'INSTAGRAM', threads: 'THREADS', reddit: 'REDDIT' }

export interface NetworkAppCredentials {
  clientId: string
  clientSecret: string
  publicClient: boolean
  redirectUrl: string
  /** LinkedIn: connect the owner's company Pages as well (`LINKEDIN_PAGES=true` from the environment). */
  organizationPages: boolean
  engagementMetrics: boolean
  directMessages: boolean
  firstComments: boolean
  threadsCleanup: boolean
  /** Where the id and secret came from. */
  source: 'settings' | 'environment' | 'none'
}

/** What Settings shows: never the secret, only whether there is one. */
export interface NetworkAppSummary {
  provider: AppNetwork
  configured: boolean
  source: NetworkAppCredentials['source']
  clientId: string
  hasSecret: boolean
  secretUnreadable: boolean
  allowsPublicClient: boolean
  publicClient: boolean
  redirectUrl: string
  organizationPages: boolean
  engagementMetrics: boolean
  directMessages: boolean
  firstComments: boolean
  threadsCleanup: boolean
  readUsage?: Awaited<ReturnType<typeof twitterReadUsage>>
}

/** This install's public origin, from APP_URL (the Mac app sets it to its own address). */
function appOrigin(): string {
  const raw = String(process.env.APP_URL || '').trim().replace(/\/+$/, '')
  if (!raw) return 'http://localhost:3008'
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
}

/** The callback address the network must be told about, unless one was set. */
export function defaultRedirectUrl(network: AppNetwork, origin: string = appOrigin()): string {
  return `${origin.replace(/\/+$/, '')}/api/postline/${network}/callback`
}

const CONTROL_CHARS = /[\x00-\x1F\x7F]/
const MAX_REDIRECT_URL_LENGTH = 2048

function isValidRedirectUrl(value: string): boolean {
  if (value.length > MAX_REDIRECT_URL_LENGTH || CONTROL_CHARS.test(value) || /\s/.test(value))
    return false
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
      return false
    // RFC 6749 section 3.1.2 forbids fragments; embedded credentials have no place in an OAuth callback URL.
    if (parsed.username || parsed.password || parsed.hash)
      return false
    return Boolean(parsed.hostname)
  }
  catch {
    return false
  }
}

function allowsPublicClient(network: AppNetwork): boolean {
  return network === 'twitter' || network === 'reddit' || (network === 'linkedin' && isDesktopAgent())
}

export class NetworkAppService {
  private async configurationFromRow(network: AppNetwork, row: any): Promise<NetworkAppCredentials & { secretUnreadable: boolean }> {
    const env = (name: string): string => String(process.env[`${ENV_PREFIX[network]}_${name}`] || '').trim()
    // An imported workspace may carry the callback of its previous host.
    // OAuth on the Mac always returns to this agent's own listener.
    const savedRedirect = row?.client_id ? String(row.redirect_url || '').trim() : ''
    const redirectUrl = isDesktopAgent() ? defaultRedirectUrl(network) : savedRedirect || env('REDIRECT_URL') || defaultRedirectUrl(network)

    if (row?.client_id) {
      const clientSecret = await openToken(row.client_secret).catch(() => null)
      const secretUnreadable = Boolean(row.client_secret && !clientSecret)
      return {
        clientId: String(row.client_id),
        clientSecret: clientSecret ?? '',
        secretUnreadable,
        publicClient: allowsPublicClient(network) && !row.client_secret,
        redirectUrl,
        organizationPages: network === 'linkedin' && Boolean(Number(row.organization_pages ?? 0)),
        engagementMetrics: Boolean(Number(row.engagement_metrics ?? 0)),
        directMessages: network === 'twitter' && Boolean(Number(row.direct_messages ?? 0)),
        firstComments: network === 'instagram' && Boolean(Number(row.first_comments ?? 0)),
        threadsCleanup: network === 'threads' && Boolean(Number(row.threads_cleanup ?? 0)),
        source: 'settings',
      }
    }
    const clientId = env('CLIENT_ID')
    const clientSecret = env('CLIENT_SECRET')
    return {
      clientId,
      clientSecret,
      secretUnreadable: false,
      publicClient: allowsPublicClient(network) && Boolean(clientId) && !clientSecret,
      redirectUrl,
      organizationPages: network === 'linkedin' && env('PAGES').toLowerCase() === 'true',
      engagementMetrics: env('ENGAGEMENT_METRICS').toLowerCase() === 'true',
      directMessages: network === 'twitter' && env('DIRECT_MESSAGES').toLowerCase() === 'true',
      firstComments: network === 'instagram' && env('FIRST_COMMENTS').toLowerCase() === 'true',
      threadsCleanup: network === 'threads' && env('CLEANUP').toLowerCase() === 'true',
      source: clientId ? 'environment' : 'none',
    }
  }

  private async readConfiguration(network: AppNetwork): Promise<NetworkAppCredentials & { secretUnreadable: boolean }> {
    const row = await database.selectFrom('network_apps').selectAll().where('provider', '=', network).executeTakeFirst()
    return await this.configurationFromRow(network, row)
  }

  private statusFromConfig(provider: AppNetwork, { clientSecret, ...configuration }: NetworkAppCredentials & { secretUnreadable: boolean }): NetworkAppSummary {
    return {
      provider,
      ...configuration,
      configured: Boolean(configuration.clientId && (configuration.publicClient || clientSecret)),
      hasSecret: Boolean(clientSecret || configuration.secretUnreadable),
      allowsPublicClient: allowsPublicClient(provider),
    }
  }

  async credentials(network: AppNetwork): Promise<NetworkAppCredentials> {
    const { secretUnreadable, ...credentials } = await this.readConfiguration(network)
    if (secretUnreadable) throw new UserFacingError(workspaceNetworkAppErrors.unreadableClientSecret)
    return credentials
  }

  /** Read settings without letting an unreadable secret make the repair form unavailable. */
  async status(provider: AppNetwork): Promise<NetworkAppSummary> {
    return this.statusFromConfig(provider, await this.readConfiguration(provider))
  }

  /**
   * Load all 4 OAuth network app summaries in a single SQLite query instead of
   * 4–8 separate lookups across provider status and settings bootstrap.
   */
  async allStatuses(): Promise<Record<AppNetwork, NetworkAppSummary>> {
    const rows = await database.selectFrom('network_apps').selectAll().execute() as Array<{ provider: string }>
    const byProvider = new Map(rows.map(row => [row.provider, row]))
    const entries = await Promise.all(APP_NETWORKS.map(async (provider) => {
      const config = await this.configurationFromRow(provider, byProvider.get(provider))
      return [provider, this.statusFromConfig(provider, config)] as const
    }))
    return Object.fromEntries(entries) as Record<AppNetwork, NetworkAppSummary>
  }

  private async appSummary(provider: AppNetwork): Promise<NetworkAppSummary> {
    const status = await this.status(provider)
    return provider === 'twitter' ? { ...status, readUsage: await twitterReadUsage() } : status
  }

  async summary(preloaded?: Record<AppNetwork, NetworkAppSummary>): Promise<NetworkAppSummary[]> {
    const statuses = preloaded ?? await this.allStatuses()
    const readUsage = await twitterReadUsage()
    return APP_NETWORKS.map(provider => provider === 'twitter' ? { ...statuses[provider], readUsage } : statuses[provider])
  }

  /**
   * Store a network's app. A blank secret keeps the stored one, so the id can
   * be corrected without pasting the secret again.
   */
  async save(network: AppNetwork, input: { clientId: string, clientSecret?: string, publicClient?: boolean, redirectUrl?: string, organizationPages?: boolean, engagementMetrics?: boolean, directMessages?: boolean, firstComments?: boolean, threadsCleanup?: boolean }): Promise<NetworkAppSummary> {
    if (!APP_NETWORKS.includes(network)) throw new UserFacingError(workspaceNetworkAppErrors.unsupported)
    const clientId = input.clientId.trim()
    if (!clientId || clientId.length > 255 || /\s/.test(clientId) || CONTROL_CHARS.test(clientId)) throw new UserFacingError(workspaceNetworkAppErrors.invalidClientId)
    const secret = String(input.clientSecret ?? '').trim()
    if (secret && (secret.length > 1000 || /\s/.test(secret) || CONTROL_CHARS.test(secret))) throw new UserFacingError(workspaceNetworkAppErrors.invalidClientSecret)
    const allowsPublic = allowsPublicClient(network)
    if (input.publicClient && !allowsPublic) throw new UserFacingError(workspaceNetworkAppErrors.publicClientUnsupported)
    if (input.publicClient && secret) throw new UserFacingError(workspaceNetworkAppErrors.publicClientSecret)
    const redirectUrl = input.redirectUrl?.trim()
    if (redirectUrl && !isValidRedirectUrl(redirectUrl)) throw new UserFacingError(workspaceNetworkAppErrors.invalidRedirect)

    const existing = await database.selectFrom('network_apps').selectAll().where('provider', '=', network).executeTakeFirst()
    const keepPublicClient = !secret && Boolean(existing?.client_id) && existing.client_secret === null
    const publicClient = allowsPublic && (input.publicClient ?? keepPublicClient)
    if (!publicClient && !secret) {
      if (!existing?.client_secret) throw new UserFacingError(workspaceNetworkAppErrors.missingClientSecret)
      if (!(await openToken(existing.client_secret).catch(() => null)))
        throw new UserFacingError(workspaceNetworkAppErrors.unreadableClientSecret)
    }

    const values = {
      client_id: clientId,
      ...(publicClient ? { client_secret: null } : secret ? { client_secret: await sealToken(secret) } : {}),
      // Channels shows the callback but does not submit it. Keep omitted settings.
      ...(redirectUrl === undefined ? {} : { redirect_url: redirectUrl || null }),
      ...(input.organizationPages === undefined ? {} : { organization_pages: network === 'linkedin' && input.organizationPages }),
      ...(input.engagementMetrics === undefined ? {} : { engagement_metrics: input.engagementMetrics }),
      ...(network === 'twitter' && input.directMessages !== undefined ? { direct_messages: input.directMessages } : {}),
      ...(network === 'instagram' && input.firstComments !== undefined ? { first_comments: input.firstComments } : {}),
      ...(network === 'threads' && input.threadsCleanup !== undefined ? { threads_cleanup: input.threadsCleanup } : {}),
      updated_at: now(),
    }
    if (existing)
      await database.updateTable('network_apps').set(values).where('id', '=', existing.id).execute()
    else
      await database.insertInto('network_apps').values({ provider: network, ...values, created_at: now() }).execute()

    return await this.appSummary(network)
  }

  /** Forget a network's stored app; the environment, if set, applies again. */
  async clear(network: AppNetwork): Promise<void> {
    await database.deleteFrom('network_apps').where('provider', '=', network).execute()
  }
}

export const networkApps = new NetworkAppService()
