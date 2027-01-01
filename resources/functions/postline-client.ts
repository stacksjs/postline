import type { NetworkAppSummary } from '../../app/Services/NetworkAppService'
import type { WorkspaceProfile } from '../../app/Services/WorkspaceService'
import type { AccountStatus, ProviderStatus } from './social-client'
import en from '../../locales/workspace-requests/en.json'
import es from '../../locales/workspace-requests/es.json'
import { clearPrefetchedJson } from './splash-prefetch'

interface WorkspaceBootstrap {
  workspace: WorkspaceProfile
  providers: ProviderStatus[]
  accounts: AccountStatus[]
  networkApps: NetworkAppSummary[]
  unread: { inbox: number, listening: number }
  mediaHostingReady?: boolean
}

const bootstrapUrl = '/api/postline/bootstrap'
const requestCopy = { en, es: es satisfies typeof en }

function requestText(): typeof en {
  return typeof document !== 'undefined' && document.documentElement.lang === 'es' ? requestCopy.es : requestCopy.en
}

export class WorkspaceResponseError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

const workspaceWrites = new Set([
  '/api/postline/accounts/default',
  '/api/postline/accounts/disconnect',
  '/api/postline/bluesky/connect',
  '/api/postline/twitter/connect',
  '/api/postline/twitter/browser-session/listening',
  '/api/postline/mastodon/connect',
  '/api/postline/linkedin/connect',
  '/api/postline/instagram/connect',
  '/api/postline/threads/connect',
  '/api/postline/reddit/connect',
  '/api/postline/opentimes/connect',
  '/api/postline/opentimes/disconnect',
  '/api/postline/network-apps',
  '/api/postline/network-apps/clear',
  '/api/postline/settings/workspace',
  '/api/postline/settings/import',
  '/api/postline/settings/delete-everything',
  '/api/postline/inbox/read',
  '/api/postline/inbox/archive',
  '/api/postline/inbox/reply',
  '/api/postline/inbox/sync',
  '/api/postline/listening',
  '/api/postline/listening/delete',
  '/api/postline/listening/read',
  '/api/postline/listening/scan',
])

export function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function relativeTime(value: string | null | undefined, options: { compact?: boolean, fallback?: string, formatter?: Intl.RelativeTimeFormat } = {}): string {
  if (!value) return options.fallback ?? ''
  const timestamp = value.replace(' ', 'T')
  // SQLite timestamps without a zone are UTC. Preserve offsets supplied by providers.
  const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : `${timestamp}Z`)
  if (Number.isNaN(date.getTime())) return options.fallback ?? ''

  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000)
  const formatter = options.formatter
  const suffix = options.compact ? '' : ' ago'
  if (minutes < 1) return formatter?.format(0, 'second') ?? (options.compact ? 'now' : 'just now')
  if (minutes < 60) return formatter?.format(-minutes, 'minute') ?? `${minutes}m${suffix}`
  if (minutes < 1440) {
    const hours = Math.floor(minutes / 60)
    return formatter?.format(-hours, 'hour') ?? `${hours}h${suffix}`
  }
  if (minutes < 10080) {
    const days = Math.floor(minutes / 1440)
    return formatter?.format(-days, 'day') ?? `${days}d${suffix}`
  }
  return date.toLocaleDateString(formatter?.resolvedOptions().locale, { month: 'short', day: 'numeric' })
}

export async function requestJson(url: string, options: RequestInit = {}, errorMessage?: string) {
  const headers = new Headers(options.headers)
  if (!headers.has('Accept')) headers.set('Accept', 'application/json')
  if (typeof options.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  const response = await fetch(url, { ...options, headers })
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload || payload.ok === false) {
    const copy = requestText()
    const message = payload?.error || payload?.message || errorMessage || (response.status === 404 ? copy.notFound : copy.requestFailed)
    throw new WorkspaceResponseError(response.status, message)
  }
  if (options.method && !/^(?:get|head)$/i.test(options.method)) {
    clearPrefetchedJson()
    if (workspaceWrites.has(url)) {
      void refreshWorkspaceBootstrap()
      announceWorkspaceChange()
    }
  }
  return payload
}

export function workspaceBootstrapQuery() {
  return window.stx.cachedQuery<WorkspaceBootstrap | null>('postline:workspace-bootstrap', {
    url: bootstrapUrl,
    scope: false, // Keep the authenticated snapshot in this document's memory.
    staleTime: 60_000,
    load: async ({ signal }) => {
      const payload = await requestJson(bootstrapUrl, { cache: 'no-store', signal }, requestText().workspaceLoadFailed)
      return payload.data
    },
  })
}

export async function fetchWorkspaceBootstrap(): Promise<WorkspaceBootstrap> {
  const query = workspaceBootstrapQuery()
  const data = await query.load()
  if (!data) throw new Error(query.error() || requestText().workspaceLoadFailed)
  return data
}

export async function refreshWorkspaceBootstrap(): Promise<void> {
  const query = workspaceBootstrapQuery()
  query.invalidate()
  await query.refresh()
}

export function announceWorkspaceChange(): void {
  clearPrefetchedJson()
  window.dispatchEvent(new Event('postline:workspace-changed'))
}

export function bindWorkspaceChanges(): () => void {
  if (typeof BroadcastChannel !== 'function') return () => {}
  const channel = new BroadcastChannel('postline:workspace')
  const publish = () => channel.postMessage('changed')
  channel.addEventListener('message', (event) => {
    if (event.data === 'changed') void refreshWorkspaceBootstrap()
  })
  window.addEventListener('postline:workspace-changed', publish)
  return () => {
    window.removeEventListener('postline:workspace-changed', publish)
    channel.close()
  }
}

export async function disconnectSocialAccount(id: number): Promise<void> {
  const body = new FormData()
  body.set('id', String(id))
  await requestJson('/api/postline/accounts/disconnect', { method: 'POST', body }, requestText().disconnectFailed)
}
