import process from 'node:process'
import type { AppNetwork, NetworkAppSummary } from './NetworkAppService'
import { ACCOUNT_PROVIDERS } from '../Support/Social/targets'
import { hasPublicMediaBase } from '../Support/Social/uploads'
import { directMessages } from './DirectMessageService'
import { keywordMonitoring } from './KeywordMonitoringService'
import { networkApps } from './NetworkAppService'
import { blog } from './Social/BlogService'
import { bluesky } from './Social/BlueskyService'
import { listAllActiveStatusRows } from './Social/identities'
import { instagram } from './Social/InstagramService'
import { linkedin } from './Social/LinkedInService'
import { mastodon } from './Social/MastodonService'
import { openTimes } from './Social/OpenTimesService'
import { reddit } from './Social/RedditService'
import { threads } from './Social/ThreadsService'
import { twitter } from './Social/TwitterService'
import { workspace } from './WorkspaceService'

export async function providerStatuses(preloaded?: {
  identities?: Map<string, any[]>
  apps?: Record<AppNetwork, NetworkAppSummary>
}) {
  const [identities, apps] = await Promise.all([
    preloaded?.identities ? Promise.resolve(preloaded.identities) : listAllActiveStatusRows(),
    preloaded?.apps ? Promise.resolve(preloaded.apps) : networkApps.allStatuses(),
  ])
  // The composer renders its channel chips in this order.
  return await Promise.all([
    bluesky.status({ rows: identities.get('bluesky') ?? [] }),
    twitter.status({ rows: identities.get('twitter') ?? [], app: apps.twitter }),
    linkedin.status({ rows: identities.get('linkedin') ?? [], app: apps.linkedin }),
    instagram.status({ rows: identities.get('instagram') ?? [], app: apps.instagram }),
    threads.status({ rows: identities.get('threads') ?? [], app: apps.threads }),
    mastodon.status({ rows: identities.get('mastodon') ?? [] }),
    reddit.status({ rows: identities.get('reddit') ?? [], app: apps.reddit }),
    openTimes.status({ rows: identities.get('opentimes') ?? [] }),
    blog.status(),
  ])
}

export async function workspaceUnreadCounts() {
  const [inbox, listening] = await Promise.all([directMessages.unreadCount(), keywordMonitoring.unreadCount()])
  return { inbox, listening }
}

export async function workspaceBootstrap() {
  const [profile, identities, appStatuses, unread] = await Promise.all([
    workspace.profile(),
    listAllActiveStatusRows(),
    networkApps.allStatuses(),
    workspaceUnreadCounts(),
  ])
  const [providers, apps] = await Promise.all([
    providerStatuses({ identities, apps: appStatuses }),
    networkApps.summary(appStatuses),
  ])
  const byProvider = new Map(providers.map(provider => [provider.provider, 'accounts' in provider ? provider.accounts : []]))
  const accounts = ACCOUNT_PROVIDERS.flatMap(provider => byProvider.get(provider) ?? [])
  const tunnelFromEnv = ['1', 'true', 'on'].includes(String(process.env.POSTLINE_MEDIA_TUNNEL || '').toLowerCase())
  const mediaHostingReady = hasPublicMediaBase() || Boolean(profile.shareMediaByTunnel) || tunnelFromEnv
  return { workspace: profile, providers, accounts, unread, networkApps: apps, mediaHostingReady }
}
