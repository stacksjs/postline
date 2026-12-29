import { isIP } from 'node:net'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { isPrivateAddress, safeFetch, UnsafeUrlError } from '../Support/Http/safe-fetch'
import { UserFacingError } from '../Support/Http/user-error'
import { workspaceListeningErrors, workspacePlural, workspaceText, workspaceXBrowserErrors } from '../Support/Localization/workspace'
import { alerts } from './AlertService'
import { isUsableIdentity } from '../Support/Social/accounts'
import { LISTENING_PROVIDERS } from '../Support/Social/listening'
import { stripHtml } from '../Support/Social/text'
import { findIdentityRow } from './Social/identities'
import { ensureAccount, now, uuid } from './Social/support'
import { describeNetworkError } from '../Support/Social/network-errors'
import { TWITTER_READ_PRICE, withTwitterReadBudget } from './Social/TwitterReadBudget'
import { pauseTwitterBrowserReads } from './Social/TwitterBrowserSession'

const database = db as any

export const LISTENING_MATCH_MODES = ['any', 'all', 'phrase'] as const

type ListeningProvider = typeof LISTENING_PROVIDERS[number]
type MatchMode = typeof LISTENING_MATCH_MODES[number]
type XReadSource = 'api' | 'browser'
type BrowserScanState = 'captured' | 'layout' | 'attention' | 'unavailable'

// One X navigation per workspace per interval, even across a Mac app restart.
const BROWSER_SCAN_INTERVAL = 20 * 60_000
const BROWSER_SCAN_RESULT_WINDOW = 60_000
const MAX_SEARCH_RESPONSE_BYTES = 2_000_000
const MAX_MENTION_URL_LENGTH = 1000
const SEARCH_USER_AGENT = 'Postline/0.1 (+https://github.com/stacksjs/postline)'

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1F || code === 0x7F) return true
  }
  return false
}

export function safeMentionUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value || value.length > MAX_MENTION_URL_LENGTH || hasControlChars(value))
    return null
  const parsed = URL.parse(value)
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password)
    return null
  return parsed.href
}

export function safeMastodonOrigin(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value || hasControlChars(value)) return null
  const parsed = URL.parse(value)
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password)
    return null
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '')
  const lower = hostname.toLowerCase()
  if (!lower || lower === 'localhost' || /\.(?:localhost|local|internal|lan|home|test)$/.test(lower))
    return null
  if (isIP(hostname) && isPrivateAddress(hostname))
    return null
  return new URL(parsed.origin)
}

interface MentionCandidate {
  provider: ListeningProvider
  remoteUri: string
  url: string
  authorHandle: string
  authorName?: string | null
  body: string
  postedAt: string
}

interface TwitterSearchCursor {
  sinceId?: string
  untilId?: string
  newestId?: string
}

export interface KeywordMonitorInput {
  name: string
  keywords: unknown
  providers: unknown
  matchMode?: string
  twitterReadSource?: unknown
  twitterBrowserBackground?: unknown
  status?: string
}

function parseJsonList(value: unknown): string[] {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(parsed) ? parsed.map(item => String(item)) : []
  }
  catch {
    return String(value || '').split(',')
  }
}

export function normalizeKeywords(value: unknown): string[] {
  return [...new Set(parseJsonList(value)
    .map(keyword => keyword.trim().replace(/^['"]|['"]$/g, ''))
    .filter(keyword => keyword.length >= 2)
    .map(keyword => keyword.slice(0, 80)))]
    .slice(0, 20)
}

export function normalizeListeningProviders(value: unknown): ListeningProvider[] {
  const allowed = new Set<string>(LISTENING_PROVIDERS)
  return [...new Set(parseJsonList(value).map(provider => provider.trim().toLowerCase()).filter(provider => allowed.has(provider)))] as ListeningProvider[]
}

function monitorRow(row: any, unreadCount = 0, mentionCount = 0) {
  return {
    id: Number(row.id),
    name: String(row.name),
    keywords: normalizeKeywords(row.keywords),
    providers: normalizeListeningProviders(row.providers),
    matchMode: LISTENING_MATCH_MODES.includes(row.match_mode) ? row.match_mode : 'any',
    twitterReadSource: row.twitter_read_source === 'browser' ? 'browser' : 'api',
    twitterBrowserBackground: Boolean(row.twitter_browser_background),
    status: row.status === 'paused' ? 'paused' : 'active',
    lastCheckedAt: row.last_checked_at || null,
    lastError: row.last_error || null,
    unreadCount,
    mentionCount,
  }
}

function mentionRow(row: any) {
  return {
    id: Number(row.id),
    monitorId: Number(row.keyword_monitor_id),
    provider: String(row.provider),
    remoteUri: String(row.remote_uri),
    url: safeMentionUrl(row.url) ?? '',
    authorHandle: String(row.author_handle),
    authorName: row.author_name || null,
    body: String(row.body),
    matchedKeywords: normalizeKeywords(row.matched_keywords),
    status: row.status === 'read' ? 'read' : 'unread',
    postedAt: row.posted_at,
    createdAt: row.created_at,
  }
}

function sqliteTimestamp(value: unknown): string {
  const date = new Date(String(value || ''))
  return Number.isNaN(date.getTime()) ? now() : date.toISOString().slice(0, 19).replace('T', ' ')
}

function matchedKeywords(body: string, keywords: string[], mode: MatchMode): string[] {
  const haystack = body.toLocaleLowerCase()
  const found = keywords.filter(keyword => haystack.includes(keyword.toLocaleLowerCase()))
  if (mode === 'phrase') return haystack.includes(keywords.join(' ').toLocaleLowerCase()) ? keywords : []
  if (mode === 'all') return found.length === keywords.length ? found : []
  return found
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) {
    const text = await response.text()
    if (new TextEncoder().encode(text).byteLength > maxBytes)
      throw new Error('Search response exceeded maximum size')
    return text
  }

  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new Error('Search response exceeded maximum size')
    }
    chunks.push(value)
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

async function fetchJson(url: URL, init: RequestInit = {}): Promise<any> {
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new UnsafeUrlError('Search requests require a credential-free HTTPS URL.')
  const headers = new Headers(init.headers)
  if (!headers.has('accept')) headers.set('accept', 'application/json')
  if (!headers.has('user-agent')) headers.set('user-agent', SEARCH_USER_AGENT)
  const response = await fetch(url, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(12_000) })
  const text = await readBoundedText(response, MAX_SEARCH_RESPONSE_BYTES)
  if (!response.ok)
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status, body: text.slice(0, 4096) })

  let payload: any = {}
  try {
    payload = text ? JSON.parse(text) : {}
  }
  catch {}
  return payload
}

/**
 * The searches one rule takes on Bluesky. Its search has no `OR` (#132): `a OR
 * b` is matched as three words. So "any" is one search per keyword, merged;
 * "all" is the words together, which Bluesky reads as AND; a phrase is quoted.
 */
export function blueskyQueries(keywords: string[], mode: MatchMode): string[] {
  if (mode === 'phrase') return [`"${keywords.join(' ')}"`]
  if (mode === 'all') return [keywords.join(' ')]
  return keywords.map(keyword => (/\s/.test(keyword) ? `"${keyword}"` : keyword))
}

async function searchBluesky(keywords: string[], mode: MatchMode): Promise<MentionCandidate[]> {
  const seen = new Set<string>()
  const found: MentionCandidate[] = []
  for (const query of blueskyQueries(keywords, mode)) {
    for (const candidate of await searchBlueskyOnce(query, keywords, mode)) {
      if (seen.has(candidate.remoteUri)) continue
      seen.add(candidate.remoteUri)
      found.push(candidate)
    }
  }
  return found
}

async function searchBlueskyOnce(query: string, keywords: string[], mode: MatchMode): Promise<MentionCandidate[]> {
  const url = new URL('https://api.bsky.app/xrpc/app.bsky.feed.searchPosts')
  url.searchParams.set('q', query)
  url.searchParams.set('sort', 'latest')
  url.searchParams.set('limit', '50')
  const payload = await fetchJson(url)

  return (payload.posts || []).flatMap((post: any) => {
    const body = String(post.record?.text || '')
    const uri = String(post.uri || '')
    const handle = String(post.author?.handle || '')
    if (!uri || !handle || !matchedKeywords(body, keywords, mode).length) return []
    return [{
      provider: 'bluesky' as const,
      remoteUri: uri,
      url: `https://bsky.app/profile/${encodeURIComponent(handle)}/post/${encodeURIComponent(uri.split('/').pop() || '')}`,
      authorHandle: handle,
      authorName: post.author?.displayName || null,
      body,
      postedAt: post.record?.createdAt || post.indexedAt || new Date().toISOString(),
    }]
  })
}

async function searchTwitter(
  keywords: string[],
  mode: MatchMode,
  cursor: TwitterSearchCursor,
): Promise<{ candidates: MentionCandidate[], cursor: TwitterSearchCursor }> {
  const identity = await findIdentityRow<any>('twitter', undefined, isUsableIdentity)
  if (!isUsableIdentity(identity)) throw new UserFacingError(workspaceListeningErrors.connectX)

  const terms = mode === 'phrase'
    ? `"${keywords.join(' ')}"`
    : mode === 'all'
      ? keywords.map(keyword => `"${keyword}"`).join(' ')
      : `(${keywords.map(keyword => `"${keyword}"`).join(' OR ')})`
  const url = new URL('https://api.x.com/2/tweets/search/recent')
  const resultLimit = 50
  url.searchParams.set('query', `${terms} -is:retweet`)
  url.searchParams.set('max_results', String(resultLimit))
  url.searchParams.set('sort_order', 'recency')
  if (cursor.sinceId) url.searchParams.set('since_id', cursor.sinceId)
  if (cursor.untilId) url.searchParams.set('until_id', cursor.untilId)
  url.searchParams.set('tweet.fields', 'created_at,author_id')
  url.searchParams.set('expansions', 'author_id')
  url.searchParams.set('user.fields', 'name,username')
  const maximumMicros = resultLimit * (TWITTER_READ_PRICE.post + TWITTER_READ_PRICE.user)
  const payload = await withTwitterReadBudget(maximumMicros, async () => {
    const value = await fetchJson(url, { headers: { authorization: `Bearer ${identity.access_token}` } })
    return {
      value,
      estimatedMicros: Array.isArray(value.data)
        ? value.data.length * TWITTER_READ_PRICE.post + (value.includes?.users?.length ?? 0) * TWITTER_READ_PRICE.user
        : value.meta?.result_count === 0 ? 0 : maximumMicros,
    }
  })
  const users = new Map((payload.includes?.users || []).map((user: any) => [String(user.id), user]))

  const candidates: MentionCandidate[] = (payload.data || []).flatMap((post: any) => {
    const body = String(post.text || '')
    const user: any = users.get(String(post.author_id))
    const handle = String(user?.username || 'i')
    if (!post.id || !matchedKeywords(body, keywords, mode).length) return []
    return [{
      provider: 'twitter' as const,
      remoteUri: String(post.id),
      url: `https://x.com/${encodeURIComponent(handle)}/status/${encodeURIComponent(String(post.id))}`,
      authorHandle: handle,
      authorName: user?.name || null,
      body,
      postedAt: post.created_at || new Date().toISOString(),
    }]
  })
  // Both bounds are exclusive. Read the older remainder on the next scan,
  // then advance the high-water mark only after the entire window is stored.
  const newestId = cursor.newestId || payload.meta?.newest_id || cursor.sinceId
  const oldestId: string | undefined = payload.meta?.oldest_id
  const nextCursor = payload.meta?.next_token && oldestId && oldestId !== cursor.untilId
    ? { sinceId: cursor.sinceId, newestId, untilId: oldestId }
    : { sinceId: newestId }
  return { candidates, cursor: nextCursor }
}

export function mastodonSearchCandidates(statuses: unknown, keywords: string[], mode: MatchMode): MentionCandidate[] {
  if (!Array.isArray(statuses)) return []
  return statuses.flatMap((post: any) => {
    const body = stripHtml(String(post?.content || ''))
    const url = safeMentionUrl(post?.url || post?.uri)
    if (!post?.id || !url || !matchedKeywords(body, keywords, mode).length) return []
    return [{
      provider: 'mastodon' as const,
      remoteUri: String(post.id),
      url,
      authorHandle: String(post.account?.acct || post.account?.username || 'unknown'),
      authorName: post.account?.display_name || null,
      body,
      postedAt: post.created_at || new Date().toISOString(),
    }]
  })
}

async function searchMastodon(keywords: string[], mode: MatchMode): Promise<MentionCandidate[]> {
  const identity = await findIdentityRow<any>('mastodon', undefined, isUsableIdentity)
  if (!isUsableIdentity(identity) || !identity?.external_id) throw new UserFacingError(workspaceListeningErrors.connectMastodon)

  const origin = safeMastodonOrigin(identity.external_id)
  if (!origin) throw new UnsafeUrlError('Mastodon search requires a public HTTPS instance.')

  const url = new URL('/api/v2/search', origin)
  url.searchParams.set('q', mode === 'phrase' ? `"${keywords.join(' ')}"` : keywords.join(' '))
  url.searchParams.set('type', 'statuses')
  url.searchParams.set('resolve', 'false')
  url.searchParams.set('limit', '40')
  const response = await safeFetch(url.href, {
    headers: {
      authorization: `Bearer ${identity.access_token}`,
      accept: 'application/json',
      'user-agent': SEARCH_USER_AGENT,
    },
    redirect: 'error',
    timeoutMs: 12_000,
    maxBytes: MAX_SEARCH_RESPONSE_BYTES,
  })
  if (response.truncated) throw new Error('Search response exceeded maximum size')
  const text = new TextDecoder().decode(response.bytes)
  if (response.status < 200 || response.status >= 300)
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status, body: text.slice(0, 4096) })

  let payload: any = {}
  try {
    payload = text ? JSON.parse(text) : {}
  }
  catch {}
  return mastodonSearchCandidates(payload.statuses, keywords, mode)
}

function browserMentionCandidates(reports: unknown): MentionCandidate[] {
  if (!Array.isArray(reports) || reports.length > 100)
    throw new UserFacingError(workspaceXBrowserErrors.invalidPosts)

  const candidates = new Map<string, MentionCandidate>()
  for (const report of reports) {
    if (typeof report?.id !== 'string' || !/^[0-9]{1,19}$/.test(report.id)
      || typeof report.authorHandle !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(report.authorHandle)
      || typeof report.body !== 'string' || !report.body.trim() || typeof report.postedAt !== 'string'
      || !Number.isFinite(Date.parse(report.postedAt))) continue
    candidates.set(report.id, {
      provider: 'twitter',
      remoteUri: report.id,
      url: `https://x.com/${report.authorHandle}/status/${report.id}`,
      authorHandle: report.authorHandle,
      body: report.body.trim().slice(0, 10000),
      postedAt: report.postedAt,
    })
  }
  return [...candidates.values()]
}

function browserSearchTerms(keywords: string[], mode: MatchMode): string {
  if (mode === 'phrase') return JSON.stringify(keywords.join(' '))
  return keywords.map(keyword => JSON.stringify(keyword)).join(mode === 'all' ? ' ' : ' OR ')
}

/** Mentions per page in Listening (#105). */
export const MENTION_PAGE = 50

export class KeywordMonitoringService {
  async unreadCount(): Promise<number> {
    const row = await database.selectFrom('keyword_mentions')
      .selectRaw({ raw: 'count(*) as total' })
      .where('status', '=', 'unread').executeTakeFirst()
    return Number(row?.total || 0)
  }

  async list(monitorId = 0, offset = 0) {
    const monitors = await database.selectFrom('keyword_monitors').selectAll().orderBy('updated_at', 'desc').execute()
    // A page at a time, one more than shown to know whether another follows.
    // It stopped at 200 mentions and said nothing of the rest (#105).
    const start = Math.max(0, Math.floor(Number(offset) || 0))
    let mentionsQuery = database.selectFrom('keyword_mentions').selectAll()
    if (monitorId) mentionsQuery = mentionsQuery.where('keyword_monitor_id', '=', monitorId)
    const fetched = await mentionsQuery.orderBy('posted_at', 'desc').orderBy('id', 'desc').limit(MENTION_PAGE + 1).offset(start).execute()

    // Counts for every rule, read as two columns rather than every row in full.
    const counts = await database.selectFrom('keyword_mentions').select(['keyword_monitor_id', 'status']).execute()
    const monitorViews = monitors.map((monitor: any) => {
      const owned = counts.filter((mention: any) => Number(mention.keyword_monitor_id) === Number(monitor.id))
      return monitorRow(monitor, owned.filter((mention: any) => mention.status === 'unread').length, owned.length)
    })

    return {
      monitors: monitorViews,
      mentions: fetched.slice(0, MENTION_PAGE).map(mentionRow),
      nextOffset: fetched.length > MENTION_PAGE ? start + MENTION_PAGE : null,
      unreadCount: counts.filter((mention: any) => mention.status === 'unread').length,
    }
  }

  async save(id: number, input: KeywordMonitorInput) {
    const name = input.name.trim()
    const keywords = normalizeKeywords(input.keywords)
    const providers = normalizeListeningProviders(input.providers)
    const matchMode = LISTENING_MATCH_MODES.includes(input.matchMode as MatchMode) ? input.matchMode as MatchMode : 'any'
    const status = input.status === 'paused' ? 'paused' : 'active'
    if (name.length < 2) throw new UserFacingError(workspaceListeningErrors.nameRequired)
    if (!keywords.length) throw new UserFacingError(workspaceListeningErrors.keywordRequired)
    if (!providers.length) throw new UserFacingError(workspaceListeningErrors.networkRequired)

    const twitterReadSource: XReadSource | undefined = input.twitterReadSource === 'api' || input.twitterReadSource === 'browser'
      ? input.twitterReadSource
      : undefined
    const values = {
      name,
      keywords: JSON.stringify(keywords),
      providers: JSON.stringify(providers),
      match_mode: matchMode,
      status,
      updated_at: now(),
    }

    if (id) {
      const existing = await database.selectFrom('keyword_monitors').selectAll().where('id', '=', id).executeTakeFirst()
      if (!existing) throw new UserFacingError(workspaceListeningErrors.ruleMissing)
      const sourceChanged = twitterReadSource !== undefined && existing.twitter_read_source !== twitterReadSource
      const resetCursor = sourceChanged || existing.keywords !== values.keywords || existing.match_mode !== values.match_mode
      const browserWatch = (twitterReadSource ?? existing.twitter_read_source) === 'browser' && providers.includes('twitter')
      const background = browserWatch && (typeof input.twitterBrowserBackground === 'boolean'
        ? input.twitterBrowserBackground
        : Boolean(existing.twitter_browser_background))
      await database.updateTable('keyword_monitors')
        .set({
          ...values,
          ...(twitterReadSource && { twitter_read_source: twitterReadSource }),
          twitter_browser_background: background,
          twitter_browser_claim: null,
          ...(resetCursor && { twitter_search_cursor: null }),
          ...((resetCursor || existing.providers !== values.providers) && { last_error: null }),
        })
        .where('id', '=', id).execute()
      return monitorRow(await database.selectFrom('keyword_monitors').selectAll().where('id', '=', id).executeTakeFirstOrThrow())
    }

    const monitorUuid = uuid()
    await database.insertInto('keyword_monitors').values({
      ...values,
      uuid: monitorUuid,
      twitter_read_source: twitterReadSource ?? 'api',
      twitter_browser_background: twitterReadSource === 'browser' && providers.includes('twitter') && input.twitterBrowserBackground === true,
      account_id: await ensureAccount(),
      last_checked_at: null,
      last_error: null,
      created_at: now(),
    }).execute()
    return monitorRow(await database.selectFrom('keyword_monitors').selectAll().where('uuid', '=', monitorUuid).executeTakeFirstOrThrow())
  }

  async remove(id: number): Promise<void> {
    await database.transaction((tx: typeof database) => {
      const existing = tx.selectFrom('keyword_monitors').select(['id']).where('id', '=', id).executeTakeFirst()
      if (!existing) throw new UserFacingError(workspaceListeningErrors.ruleMissing)
      tx.deleteFrom('keyword_mentions').where('keyword_monitor_id', '=', id).execute()
      tx.deleteFrom('keyword_monitors').where('id', '=', id).execute()
    }, sqliteWriteOptions())
  }

  async markRead(id = 0, monitorId = 0): Promise<number> {
    let query = database.updateTable('keyword_mentions').set({ status: 'read', updated_at: now() }).where('status', '=', 'unread')
    if (id) query = query.where('id', '=', id)
    if (monitorId) query = query.where('keyword_monitor_id', '=', monitorId)
    const result = await query.executeTakeFirst()
    return Number(result?.numUpdatedRows || 0)
  }

  async claimTwitterBrowserScan(): Promise<{ token: string, profile: string, handle: string, query: string } | null> {
    const accountId = await ensureAccount()
    const cutoff = sqliteTimestamp(new Date(Date.now() - BROWSER_SCAN_INTERVAL))
    return await database.transaction((tx: typeof database) => {
      const account = tx.selectFrom('accounts')
        .select(['uuid', 'twitter_browser_handle', 'twitter_browser_needs_check', 'twitter_browser_needs_layout_check', 'twitter_browser_listening_attempted_at'])
        .where('id', '=', accountId).executeTakeFirst()
      if (!account) return null

      const primaryProfile = `postline-x-${account.uuid}`
      const sessions = tx.selectFrom('twitter_browser_sessions')
        .select(['id', 'profile', 'handle', 'needs_check', 'needs_layout_check', 'listening_attempted_at'])
        .where('account_id', '=', accountId)
        .orderBy('id', 'asc')
        .execute() as Array<{ id: number, profile: string, handle: string | null, needs_check: boolean | number | null, needs_layout_check: boolean | number | null, listening_attempted_at: string | null }>

      // Prefer a healthy session from twitter_browser_sessions (accounting for
      // direct resets on accounts.twitter_browser_listening_attempted_at in tests).
      let chosenProfile: string | null = null
      let chosenHandle: string | null = null
      let chosenSessionId: number | null = null

      if (sessions.length) {
        for (const session of sessions) {
          const isPrimary = session.profile === primaryProfile
          const handle = isPrimary ? (account.twitter_browser_handle ?? session.handle) : session.handle
          const needsCheck = isPrimary ? Boolean(account.twitter_browser_needs_check) : Boolean(session.needs_check)
          const needsLayout = isPrimary ? Boolean(account.twitter_browser_needs_layout_check) : Boolean(session.needs_layout_check)
          const attemptedAt = isPrimary ? account.twitter_browser_listening_attempted_at : session.listening_attempted_at
          if (!handle || needsCheck || needsLayout || (attemptedAt && attemptedAt > cutoff)) continue
          chosenProfile = session.profile
          chosenHandle = handle
          chosenSessionId = session.id
          break
        }
      }
      else if (account.twitter_browser_handle && !account.twitter_browser_needs_check && !account.twitter_browser_needs_layout_check
        && (!account.twitter_browser_listening_attempted_at || account.twitter_browser_listening_attempted_at <= cutoff)) {
        chosenProfile = primaryProfile
        chosenHandle = account.twitter_browser_handle
      }
      if (!chosenProfile || !chosenHandle) return null

      const eligible = tx.selectFrom('keyword_monitors').selectAll().where('account_id', '=', accountId)
        .where('status', '=', 'active').where('twitter_read_source', '=', 'browser').where('twitter_browser_background', '=', true)
        .orderBy('twitter_browser_attempted_at', 'asc').orderBy('id', 'asc').execute()
      const watch = eligible.find((row: any) => normalizeListeningProviders(row.providers).includes('twitter') && normalizeKeywords(row.keywords).length)
      if (!watch) return null

      const token = uuid()
      const at = now()
      if (chosenProfile === primaryProfile)
        tx.updateTable('accounts').set({ twitter_browser_listening_attempted_at: at }).where('id', '=', accountId).execute()
      if (chosenSessionId)
        tx.updateTable('twitter_browser_sessions').set({ listening_attempted_at: at, updated_at: at }).where('id', '=', chosenSessionId).execute()
      tx.updateTable('keyword_monitors').set({ twitter_browser_attempted_at: at, twitter_browser_claim: token })
        .where('id', '=', watch.id).execute()
      return {
        token,
        profile: chosenProfile,
        handle: chosenHandle,
        query: browserSearchTerms(normalizeKeywords(watch.keywords), watch.match_mode),
      }
    }, sqliteWriteOptions())
  }

  async finishTwitterBrowserScan(token: unknown, handle: unknown, state: unknown, reports: unknown): Promise<{ recorded: boolean, created: number }> {
    const results: BrowserScanState[] = ['captured', 'layout', 'attention', 'unavailable']
    if (typeof token !== 'string' || !/^[0-9a-f-]{36}$/.test(token) || typeof handle !== 'string'
      || !results.includes(state as BrowserScanState))
      throw new UserFacingError(workspaceXBrowserErrors.invalidPosts)

    const candidates = state === 'captured' ? browserMentionCandidates(reports) : []
    const accountId = await ensureAccount()
    const cutoff = sqliteTimestamp(new Date(Date.now() - BROWSER_SCAN_RESULT_WINDOW))
    const result = await database.transaction((tx: typeof database) => {
      const sessions = tx.selectFrom('twitter_browser_sessions')
        .select(['handle', 'needs_check', 'needs_layout_check'])
        .where('account_id', '=', accountId)
        .execute() as Array<{ handle: string | null, needs_check: boolean | number | null, needs_layout_check: boolean | number | null }>
      const matched = sessions.find(row => row.handle?.toLowerCase() === handle.toLowerCase())
      if (matched) {
        if (matched.needs_check || matched.needs_layout_check) return null
      }
      else {
        const account = tx.selectFrom('accounts').select(['twitter_browser_needs_check', 'twitter_browser_needs_layout_check'])
          .where('id', '=', accountId).where('twitter_browser_handle', '=', handle).executeTakeFirst()
        if (!account || account.twitter_browser_needs_check || account.twitter_browser_needs_layout_check) return null
      }
      const monitor = tx.selectFrom('keyword_monitors').selectAll().where('account_id', '=', accountId)
        .where('twitter_browser_claim', '=', token).where('twitter_browser_attempted_at', '>', cutoff)
        .where('status', '=', 'active').where('twitter_read_source', '=', 'browser').where('twitter_browser_background', '=', true)
        .executeTakeFirst()
      if (!monitor) return null

      tx.updateTable('keyword_monitors').set({
        twitter_browser_claim: null,
        ...(state === 'captured' && { last_checked_at: now() }),
      }).where('id', '=', monitor.id).execute()
      const { fresh } = this.insertMatchingMentions(tx, monitor, candidates)
      return { monitor, fresh }
    }, sqliteWriteOptions())

    if (!result) return { recorded: false, created: 0 }
    if (state === 'attention' || state === 'layout')
      await pauseTwitterBrowserReads(state === 'layout' ? 'layout' : 'listening', handle)
    await this.alertMatchingMentions(result.monitor, result.fresh, true)
    return { recorded: true, created: result.fresh.length }
  }

  async importTwitterBrowserPosts(reports: unknown): Promise<{ watches: number, created: number }> {
    const candidates = browserMentionCandidates(reports)
    const monitors = (await database.selectFrom('keyword_monitors').selectAll()
      .where('status', '=', 'active').where('twitter_read_source', '=', 'browser')
      .where('account_id', '=', await ensureAccount()).execute())
      .filter((monitor: any) => normalizeListeningProviders(monitor.providers).includes('twitter'))
    let created = 0
    for (const monitor of monitors) {
      const { count } = await this.saveMatchingMentions(monitor, candidates, true)
      created += count
      await database.updateTable('keyword_monitors').set({ last_checked_at: now() })
        .where('id', '=', monitor.id).where('twitter_read_source', '=', 'browser').execute()
    }
    return { watches: monitors.length, created }
  }

  private async saveMatchingMentions(monitor: any, candidates: MentionCandidate[], browser = false): Promise<{ found: number, count: number }> {
    const { found, fresh } = this.insertMatchingMentions(database, monitor, candidates)
    await this.alertMatchingMentions(monitor, fresh, browser)
    return { found, count: fresh.length }
  }

  private insertMatchingMentions(tx: typeof database, monitor: any, candidates: MentionCandidate[]): { found: number, fresh: MentionCandidate[] } {
    const keywords = normalizeKeywords(monitor.keywords)
    const mode = LISTENING_MATCH_MODES.includes(monitor.match_mode) ? monitor.match_mode as MatchMode : 'any'
    const fresh: MentionCandidate[] = []
    let found = 0
    for (const candidate of candidates) {
      const matched = matchedKeywords(candidate.body, keywords, mode)
      const url = safeMentionUrl(candidate.url)
      if (!matched.length || !url) continue
      found++
      const timestamp = now()
      // The unique key also deduplicates concurrent imports and scheduled scans.
      const inserted = tx.unsafe(
        `INSERT INTO keyword_mentions
          (uuid, keyword_monitor_id, provider, remote_uri, url, author_handle, author_name, body, matched_keywords, status, posted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?, ?, ?)
         ON CONFLICT (keyword_monitor_id, provider, remote_uri) DO NOTHING RETURNING id`,
        [uuid(), monitor.id, candidate.provider, candidate.remoteUri.slice(0, 700), url, candidate.authorHandle.slice(0, 255),
          candidate.authorName ? String(candidate.authorName).slice(0, 255) : null, candidate.body.slice(0, 10000), JSON.stringify(matched),
          sqliteTimestamp(candidate.postedAt), timestamp, timestamp],
      ).execute()
      if (inserted.length) fresh.push({ ...candidate, url })
    }
    return { found, fresh }
  }

  private async alertMatchingMentions(monitor: any, fresh: MentionCandidate[], browser: boolean): Promise<void> {
    // The browser can render protected posts. Alerts name the watch and keep
    // the post text in the workspace, including when mail or webhooks are set.
    if (fresh.length) {
      const name = String(monitor.name || normalizeKeywords(monitor.keywords).join(', ')).slice(0, 80)
      const first = fresh[0]!
      await alerts.raise({
        kind: 'keyword-match',
        title: workspacePlural('workspace.alerts.keywordTitle', fresh.length, { name }),
        body: browser ? workspaceText('workspace.alerts.keywordBrowserBody') : `@${first.authorHandle}: ${first.body}`.slice(0, 280),
        link: '/listening',
        key: `keyword:${monitor.id}:${first.provider}:${first.remoteUri}`,
      })
    }
  }

  async scan(monitorId = 0) {
    let query = database.selectFrom('keyword_monitors').selectAll().where('status', '=', 'active')
    if (monitorId) query = query.where('id', '=', monitorId)
    const monitors = await query.execute()
    let scanned = 0
    let found = 0
    let created = 0
    const errors: Array<{ monitorId: number, provider: string, message: string }> = []

    for (const monitor of monitors) {
      const keywords = normalizeKeywords(monitor.keywords)
      const providers = normalizeListeningProviders(monitor.providers)
        .filter(provider => provider !== 'twitter' || monitor.twitter_read_source !== 'browser')
      if (!providers.length) continue
      scanned++
      const mode = LISTENING_MATCH_MODES.includes(monitor.match_mode) ? monitor.match_mode as MatchMode : 'any'
      const candidates: MentionCandidate[] = []
      const monitorErrors: typeof errors = []
      let twitterCursor: TwitterSearchCursor | undefined

      for (const provider of providers) {
        try {
          if (provider === 'twitter') {
            const result = await searchTwitter(keywords, mode, JSON.parse(monitor.twitter_search_cursor || '{}'))
            twitterCursor = result.cursor
            candidates.push(...result.candidates)
          }
          else {
            const results = provider === 'bluesky' ? await searchBluesky(keywords, mode) : await searchMastodon(keywords, mode)
            candidates.push(...results)
          }
        }
        catch (error) {
          monitorErrors.push({ monitorId: Number(monitor.id), provider, message: describeNetworkError(provider, error, 'search') })
        }
      }

      const saved = await database.transaction((tx: typeof database) => {
        const current = tx.selectFrom('keyword_monitors').selectAll()
          .where('id', '=', monitor.id).where('uuid', '=', monitor.uuid)
          .where('account_id', '=', monitor.account_id).where('status', '=', 'active').executeTakeFirst()
        // Requests run outside the write transaction. Discard their results
        // if the owner changed the search while we were waiting for a network.
        if (!current || current.keywords !== monitor.keywords || current.match_mode !== monitor.match_mode
          || current.providers !== monitor.providers || current.twitter_read_source !== monitor.twitter_read_source) return null

        const matches = this.insertMatchingMentions(tx, current, candidates)
        const checkedAt = now()
        tx.updateTable('keyword_monitors').set({
          last_checked_at: checkedAt,
          last_error: monitorErrors.length ? monitorErrors.map(error => error.message).join('\n').slice(0, 2000) : null,
          updated_at: checkedAt,
          ...(twitterCursor && current.twitter_search_cursor === monitor.twitter_search_cursor
            && { twitter_search_cursor: JSON.stringify(twitterCursor) }),
        }).where('id', '=', current.id).execute()
        return { monitor: current, ...matches }
      }, sqliteWriteOptions())

      if (!saved) continue
      found += saved.found
      created += saved.fresh.length
      errors.push(...monitorErrors)
      await this.alertMatchingMentions(saved.monitor, saved.fresh, false)
    }

    return { scanned, found, created, errors }
  }
}

export const keywordMonitoring = new KeywordMonitoringService()
