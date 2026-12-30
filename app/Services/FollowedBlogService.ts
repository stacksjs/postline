import type { BlogFeedEntry, ParsedBlogFeed } from '../Support/Social/blog-feed'
import type { BlogPriority, RankableTimelineItem, TimelineMode, TimelineSourceFilter } from '../Support/Social/timeline-ranking'
import { db } from '@stacksjs/database'
import { outboundUrlProblem } from '@stacksjs/security'
import { safeFetch, UnsafeUrlError } from '../Support/Http/safe-fetch'
import { UserFacingError } from '../Support/Http/user-error'
import { workspaceQueueValidation, workspaceText } from '../Support/Localization/workspace'
import {
  buildCandidateFeedUrls,
  buildOpml,
  discoverBlogFeedLinks,
  looksLikeBlogFeed,
  normalizeBlogInputUrl,
  parseBlogFeed,
  parseOpml,
} from '../Support/Social/blog-feed'
import { buildAffinitySignals, rankTimelineItems } from '../Support/Social/timeline-ranking'
import { bluesky } from './Social/BlueskyService'
import { ensureAccount, now, uuid } from './Social/support'

const database = db as any
const keyPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MAX_BLOGS_PER_ACCOUNT = 100
const MAX_ENTRIES_PER_SYNC = 40

export interface FollowedBlogView {
  uuid: string
  name: string
  siteUrl: string
  feedUrl: string
  description: string | null
  authorName: string | null
  iconUrl: string | null
  category: string | null
  tags: string[]
  priority: BlogPriority
  active: boolean
  lastCheckedAt: string | null
  lastError: string | null
  entryCount: number
  unreadCount: number
}

export interface TimelinePreferenceView {
  preferredTopics: string[]
  mutedTopics: string[]
  defaultMode: TimelineMode
  defaultSource: TimelineSourceFilter
  includeRead: boolean
}

export interface UnifiedTimelineItem {
  id: string
  kind: 'blog' | 'bluesky'
  uuid: string
  sourceId: string
  sourceName: string
  sourceUrl: string | null
  sourceIcon: string | null
  priority: BlogPriority
  title: string
  summary: string
  bodyText: string
  url: string | null
  authorName: string
  authorHandle: string | null
  authorAvatar: string | null
  imageUrl: string | null
  tags: string[]
  readingMinutes: number
  publishedAt: string
  read: boolean
  bookmarked: boolean
  feedback: -1 | 0 | 1
  openedCount: number
  score: number
  reasons: string[]
  likeCount?: number
  repostCount?: number
  replyCount?: number
  uri?: string
  cid?: string
  liked?: boolean
  reposted?: boolean
}

export interface StarterBlogSuggestion {
  name: string
  url: string
  description: string
  category: string
}

export const STARTER_BLOGS: StarterBlogSuggestion[] = [
  {
    name: 'The Stacks Blog',
    url: 'https://stacksjs.com/blog',
    description: 'Notes from building Stacks, the all-in-one TypeScript and Bun framework.',
    category: 'Framework',
  },
  {
    name: 'SystemCleaner Blog',
    url: 'https://system-cleaner.app/blog',
    description: 'Release notes and dispatches from building SystemCleaner for macOS.',
    category: 'macOS',
  },
  {
    name: 'Scout Blog',
    url: 'https://scout.stacksjs.com/blog',
    description: 'Dispatches from building Scout, the native Mac keyboard launcher with Pantry.',
    category: 'macOS',
  },
  {
    name: 'The Open Times',
    url: 'https://theopentimes.org',
    description: 'Independent essays and syndicated publications across The Open Times network.',
    category: 'Essays',
  },
]

function parseStringArray(raw: unknown): string[] {
  if (!raw) return []
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(parsed) ? parsed.map(v => String(v || '').trim()).filter(Boolean) : []
  }
  catch {
    return []
  }
}

function normalizeTopicList(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(',') : [])
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of list) {
    const clean = String(item ?? '').trim().slice(0, 48)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= 40) break
  }
  return out
}

function normalizePriority(value: unknown): BlogPriority {
  if (value === 'favorite' || value === 'normal' || value === 'quiet' || value === 'muted') return value
  return 'normal'
}

function normalizeMode(value: unknown): TimelineMode {
  if (value === 'for_you' || value === 'latest' || value === 'saved') return value
  return 'for_you'
}

function normalizeSource(value: unknown): TimelineSourceFilter {
  if (value === 'all' || value === 'blogs' || value === 'bluesky') return value
  return 'all'
}

function assertUuid(value: unknown, fallbackMessage: string): string {
  if (typeof value !== 'string' || !keyPattern.test(value))
    throw new UserFacingError(fallbackMessage)
  return value.toLowerCase()
}

export function safeTimelineUrl(value: unknown, options: { allowHttp?: boolean } = {}): string | null {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || raw.length > 2048 || /[\s\x00-\x1F\x7F]/.test(raw)) return null
  const parsed = URL.parse(raw)
  if (!parsed || outboundUrlProblem(parsed.href, { allowHttp: options.allowHttp })) return null
  return parsed.href
}

function toBlogView(row: any, unreadCount = 0): FollowedBlogView {
  return {
    uuid: String(row.uuid),
    name: String(row.name),
    siteUrl: safeTimelineUrl(row.site_url, { allowHttp: true }) ?? '',
    feedUrl: String(row.feed_url),
    description: row.description || null,
    authorName: row.author_name || null,
    iconUrl: safeTimelineUrl(row.icon_url, { allowHttp: true }),
    category: row.category || null,
    tags: parseStringArray(row.tags_json),
    priority: normalizePriority(row.priority),
    active: Boolean(row.active),
    lastCheckedAt: row.last_checked_at || null,
    lastError: row.last_error || null,
    entryCount: Number(row.entry_count || 0),
    unreadCount,
  }
}

async function fetchAndDiscoverBlogFeed(
  rawUrl: string,
  options: { etag?: string | null, lastModified?: string | null } = {},
): Promise<{ notModified: true } | { notModified: false, feed: ParsedBlogFeed, etag: string | null, lastModified: string | null }> {
  const target = normalizeBlogInputUrl(rawUrl)
  const headers: Record<string, string> = {
    accept: 'application/feed+json, application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5',
  }
  if (options.etag) headers['if-none-match'] = options.etag
  if (options.lastModified) headers['if-modified-since'] = options.lastModified

  const res = await safeFetch(target.href, { timeoutMs: 12_000, maxBytes: 1.5 * 1024 * 1024, headers })
  if (res.status === 304) return { notModified: true }
  if (res.status !== 200)
    throw new UserFacingError(workspaceText('workspace.queueValidation.feedStatus', { status: res.status }))
  if (res.truncated) throw new UserFacingError(workspaceQueueValidation.feedTooLarge)

  const bodyText = new TextDecoder().decode(res.bytes)
  if (looksLikeBlogFeed(res.contentType || '', bodyText)) {
    return {
      notModified: false,
      feed: parseBlogFeed(res.bytes, res.url),
      etag: null,
      lastModified: null,
    }
  }

  // HTML page: discover `<link rel="alternate">` and fallback to common feed paths.
  const discovered = discoverBlogFeedLinks(bodyText, res.url)
  const candidates = buildCandidateFeedUrls(res.url, discovered)
  for (const candidate of candidates) {
    try {
      const probe = await safeFetch(candidate, {
        timeoutMs: 10_000,
        maxBytes: 1.5 * 1024 * 1024,
        headers: { accept: 'application/feed+json, application/rss+xml, application/atom+xml, application/xml, text/xml, application/json' },
      })
      if (probe.status !== 200 || probe.truncated) continue
      const text = new TextDecoder().decode(probe.bytes)
      if (!looksLikeBlogFeed(probe.contentType || '', text)) continue
      return {
        notModified: false,
        feed: parseBlogFeed(probe.bytes, probe.url),
        etag: null,
        lastModified: null,
      }
    }
    catch {
      // Try next discovered or probed feed candidate.
    }
  }

  throw new UserFacingError(workspaceText('workspace.timeline.feedNotFound'))
}

export class FollowedBlogService {
  async listBlogs(): Promise<{ blogs: FollowedBlogView[], suggestions: StarterBlogSuggestion[] }> {
    const accountId = await ensureAccount()
    const rows: any[] = await database
      .selectFrom('followed_blogs')
      .selectAll()
      .where('account_id', '=', accountId)
      .orderBy('priority', 'asc')
      .orderBy('name', 'asc')
      .execute()

    const unreadRows: Array<{ followed_blog_id: number }> = rows.length
      ? await database
          .selectFrom('followed_blog_entries')
          .select(['followed_blog_id'])
          .where('account_id', '=', accountId)
          .where('read_at', 'is', null)
          .execute()
      : []

    const unreadByBlog = new Map<number, number>()
    for (const row of unreadRows) {
      const id = Number(row.followed_blog_id)
      unreadByBlog.set(id, (unreadByBlog.get(id) || 0) + 1)
    }

    const blogs = rows.map(row => toBlogView(row, unreadByBlog.get(Number(row.id)) || 0))
    const followedHosts = new Set(blogs.map((b) => {
      try { return new URL(b.siteUrl).hostname.replace(/^www\./, '').toLowerCase() }
      catch { return '' }
    }))

    const suggestions = STARTER_BLOGS.filter((item) => {
      try { return !followedHosts.has(new URL(item.url).hostname.replace(/^www\./, '').toLowerCase()) }
      catch { return true }
    })

    return { blogs, suggestions }
  }

  async follow(input: {
    url: unknown
    name?: unknown
    category?: unknown
    priority?: unknown
  }): Promise<{ blog: FollowedBlogView, synced: number, created: number, alreadyFollowing: boolean }> {
    const accountId = await ensureAccount()
    const existingCount = await database
      .selectFrom('followed_blogs')
      .select(['id'])
      .where('account_id', '=', accountId)
      .execute()

    const fetched = await fetchAndDiscoverBlogFeed(String(input.url ?? ''))
    if (fetched.notModified)
      throw new UserFacingError(workspaceQueueValidation.feedEmpty)

    const { feed, etag, lastModified } = fetched
    const existing = await database
      .selectFrom('followed_blogs')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('feed_url', '=', feed.feedUrl)
      .executeTakeFirst()

    if (!existing && existingCount.length >= MAX_BLOGS_PER_ACCOUNT)
      throw new UserFacingError(workspaceText('workspace.timeline.followLimitReached', { limit: MAX_BLOGS_PER_ACCOUNT }))

    const at = now()
    const name = String(input.name || feed.title || new URL(feed.siteUrl).hostname).trim().slice(0, 120)
    const category = String(input.category || feed.items[0]?.tags[0] || '').trim().slice(0, 60) || null
    const priority = normalizePriority(input.priority)
    const tags = [...new Set(feed.items.flatMap(item => item.tags))].slice(0, 12)

    let blogId: number
    let blogUuid: string
    if (existing) {
      blogId = Number(existing.id)
      blogUuid = String(existing.uuid)
      await database.updateTable('followed_blogs').set({
        name: input.name ? name : existing.name,
        site_url: feed.siteUrl,
        description: feed.description || existing.description,
        author_name: feed.authorName || existing.author_name,
        icon_url: feed.iconUrl || existing.icon_url,
        ...(category ? { category } : {}),
        ...(tags.length ? { tags_json: JSON.stringify(tags) } : {}),
        ...(input.priority ? { priority } : {}),
        active: 1,
        etag,
        last_modified: lastModified,
        last_checked_at: at,
        last_error: null,
        updated_at: at,
      }).where('id', '=', blogId).execute()
    }
    else {
      blogUuid = uuid()
      await database.insertInto('followed_blogs').values({
        uuid: blogUuid,
        account_id: accountId,
        name,
        site_url: feed.siteUrl,
        feed_url: feed.feedUrl,
        description: feed.description,
        author_name: feed.authorName,
        icon_url: feed.iconUrl,
        category,
        tags_json: JSON.stringify(tags),
        priority,
        active: 1,
        etag,
        last_modified: lastModified,
        last_checked_at: at,
        last_error: null,
        entry_count: 0,
        created_at: at,
        updated_at: at,
      }).execute()
      blogId = Number((await database
        .selectFrom('followed_blogs')
        .select(['id'])
        .where('uuid', '=', blogUuid)
        .executeTakeFirstOrThrow()).id)
    }

    const { synced, created } = await this.upsertEntries(accountId, blogId, feed.items)
    const updated = await database.selectFrom('followed_blogs').selectAll().where('id', '=', blogId).executeTakeFirstOrThrow()
    const unreadRows = await database
      .selectFrom('followed_blog_entries')
      .select(['id'])
      .where('followed_blog_id', '=', blogId)
      .where('read_at', 'is', null)
      .execute()

    return {
      blog: toBlogView(updated, unreadRows.length),
      synced,
      created,
      alreadyFollowing: Boolean(existing),
    }
  }

  async updateBlog(blogUuid: unknown, patch: {
    name?: unknown
    category?: unknown
    priority?: unknown
    active?: unknown
  }): Promise<FollowedBlogView> {
    const accountId = await ensureAccount()
    const key = assertUuid(blogUuid, workspaceText('workspace.timeline.chooseBlogFirst'))
    const row = await database
      .selectFrom('followed_blogs')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('uuid', '=', key)
      .executeTakeFirst()
    if (!row) throw new UserFacingError(workspaceText('workspace.timeline.blogMissing'))

    const values: Record<string, unknown> = { updated_at: now() }
    if (patch.name !== undefined) {
      const name = String(patch.name || '').trim().slice(0, 120)
      if (!name) throw new UserFacingError(workspaceText('workspace.timeline.blogNameRequired'))
      values.name = name
    }
    if (patch.category !== undefined)
      values.category = String(patch.category || '').trim().slice(0, 60) || null
    if (patch.priority !== undefined)
      values.priority = normalizePriority(patch.priority)
    if (patch.active !== undefined)
      values.active = patch.active === false || patch.active === 'false' || patch.active === '0' ? 0 : 1

    await database.updateTable('followed_blogs').set(values).where('id', '=', row.id).execute()
    const refreshed = await database.selectFrom('followed_blogs').selectAll().where('id', '=', row.id).executeTakeFirstOrThrow()
    const unread = await database
      .selectFrom('followed_blog_entries')
      .select(['id'])
      .where('followed_blog_id', '=', row.id)
      .where('read_at', 'is', null)
      .execute()
    return toBlogView(refreshed, unread.length)
  }

  async removeBlog(blogUuid: unknown): Promise<void> {
    const accountId = await ensureAccount()
    const key = assertUuid(blogUuid, workspaceText('workspace.timeline.chooseBlogFirst'))
    const row = await database
      .selectFrom('followed_blogs')
      .select(['id'])
      .where('account_id', '=', accountId)
      .where('uuid', '=', key)
      .executeTakeFirst()
    if (!row) throw new UserFacingError(workspaceText('workspace.timeline.blogMissing'))

    await database.transaction((tx: typeof database) => {
      tx.deleteFrom('followed_blog_entries').where('followed_blog_id', '=', row.id).execute()
      tx.deleteFrom('followed_blogs').where('id', '=', row.id).execute()
    })
  }

  async syncBlog(blogUuid: unknown, options: { force?: boolean } = {}): Promise<{ blog: FollowedBlogView, created: number, notModified: boolean }> {
    const accountId = await ensureAccount()
    const key = assertUuid(blogUuid, workspaceText('workspace.timeline.chooseBlogFirst'))
    const row = await database
      .selectFrom('followed_blogs')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('uuid', '=', key)
      .executeTakeFirst()
    if (!row) throw new UserFacingError(workspaceText('workspace.timeline.blogMissing'))

    const { created, notModified } = await this.pollRow(row, options)
    const refreshed = await database.selectFrom('followed_blogs').selectAll().where('id', '=', row.id).executeTakeFirstOrThrow()
    const unread = await database
      .selectFrom('followed_blog_entries')
      .select(['id'])
      .where('followed_blog_id', '=', row.id)
      .where('read_at', 'is', null)
      .execute()
    return { blog: toBlogView(refreshed, unread.length), created, notModified }
  }

  async syncAll(options: { accountId?: number, force?: boolean } = {}): Promise<{ checked: number, created: number, failed: number }> {
    let query = database.selectFrom('followed_blogs').selectAll().where('active', '=', 1)
    if (options.accountId) query = query.where('account_id', '=', options.accountId)
    const rows: any[] = await query.execute()
    let created = 0
    let failed = 0
    for (let index = 0; index < rows.length; index += 4) {
      const batch = await Promise.all(rows.slice(index, index + 4).map(async (row) => {
        try {
          const result = await this.pollRow(row, { force: options.force })
          return { created: result.created, failed: 0 }
        }
        catch {
          return { created: 0, failed: 1 }
        }
      }))
      for (const item of batch) {
        created += item.created
        failed += item.failed
      }
    }
    return { checked: rows.length, created, failed }
  }

  async interactEntry(entryUuid: unknown, action: {
    read?: boolean
    bookmarked?: boolean
    feedback?: -1 | 0 | 1
    opened?: boolean
  }): Promise<{
    uuid: string
    read: boolean
    bookmarked: boolean
    feedback: -1 | 0 | 1
    openedCount: number
  }> {
    const accountId = await ensureAccount()
    const key = assertUuid(entryUuid, workspaceText('workspace.timeline.chooseEntryFirst'))
    const row = await database
      .selectFrom('followed_blog_entries')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('uuid', '=', key)
      .executeTakeFirst()
    if (!row) throw new UserFacingError(workspaceText('workspace.timeline.entryNotFound'))

    const at = now()
    const values: Record<string, unknown> = { updated_at: at }
    if (action.read !== undefined) values.read_at = action.read ? (row.read_at || at) : null
    if (action.bookmarked !== undefined) values.bookmarked_at = action.bookmarked ? (row.bookmarked_at || at) : null
    if (action.feedback !== undefined && [-1, 0, 1].includes(action.feedback)) values.feedback = action.feedback
    if (action.opened) {
      values.opened_count = Number(row.opened_count || 0) + 1
      values.read_at = row.read_at || at
    }

    await database.updateTable('followed_blog_entries').set(values).where('id', '=', row.id).execute()
    const updated = await database.selectFrom('followed_blog_entries').selectAll().where('id', '=', row.id).executeTakeFirstOrThrow()
    return {
      uuid: String(updated.uuid),
      read: Boolean(updated.read_at),
      bookmarked: Boolean(updated.bookmarked_at),
      feedback: (Number(updated.feedback || 0) as -1 | 0 | 1),
      openedCount: Number(updated.opened_count || 0),
    }
  }

  async getPreferences(): Promise<TimelinePreferenceView> {
    const accountId = await ensureAccount()
    const row = await database
      .selectFrom('timeline_preferences')
      .selectAll()
      .where('account_id', '=', accountId)
      .executeTakeFirst()
    if (!row) {
      return {
        preferredTopics: [],
        mutedTopics: [],
        defaultMode: 'for_you',
        defaultSource: 'all',
        includeRead: true,
      }
    }
    return {
      preferredTopics: parseStringArray(row.preferred_topics_json),
      mutedTopics: parseStringArray(row.muted_topics_json),
      defaultMode: normalizeMode(row.default_mode),
      defaultSource: normalizeSource(row.default_source),
      includeRead: Boolean(row.include_read),
    }
  }

  async savePreferences(input: {
    preferredTopics?: unknown
    mutedTopics?: unknown
    defaultMode?: unknown
    defaultSource?: unknown
    includeRead?: unknown
  }): Promise<TimelinePreferenceView> {
    const accountId = await ensureAccount()
    const current = await this.getPreferences()
    const next: TimelinePreferenceView = {
      preferredTopics: input.preferredTopics !== undefined ? normalizeTopicList(input.preferredTopics) : current.preferredTopics,
      mutedTopics: input.mutedTopics !== undefined ? normalizeTopicList(input.mutedTopics) : current.mutedTopics,
      defaultMode: input.defaultMode !== undefined ? normalizeMode(input.defaultMode) : current.defaultMode,
      defaultSource: input.defaultSource !== undefined ? normalizeSource(input.defaultSource) : current.defaultSource,
      includeRead: input.includeRead !== undefined
        ? !(input.includeRead === false || input.includeRead === 'false' || input.includeRead === '0')
        : current.includeRead,
    }

    const existing = await database
      .selectFrom('timeline_preferences')
      .select(['id'])
      .where('account_id', '=', accountId)
      .executeTakeFirst()
    const at = now()
    if (existing) {
      await database.updateTable('timeline_preferences').set({
        preferred_topics_json: JSON.stringify(next.preferredTopics),
        muted_topics_json: JSON.stringify(next.mutedTopics),
        default_mode: next.defaultMode,
        default_source: next.defaultSource,
        include_read: next.includeRead ? 1 : 0,
        updated_at: at,
      }).where('id', '=', existing.id).execute()
    }
    else {
      await database.insertInto('timeline_preferences').values({
        uuid: uuid(),
        account_id: accountId,
        preferred_topics_json: JSON.stringify(next.preferredTopics),
        muted_topics_json: JSON.stringify(next.mutedTopics),
        default_mode: next.defaultMode,
        default_source: next.defaultSource,
        include_read: next.includeRead ? 1 : 0,
        created_at: at,
        updated_at: at,
      }).execute()
    }
    return next
  }

  async personalizedFeed(options: {
    mode?: unknown
    source?: unknown
    blogUuid?: unknown
    topic?: unknown
    unreadOnly?: boolean
    q?: unknown
    limit?: number
    refreshBluesky?: boolean
  } = {}) {
    const accountId = await ensureAccount()
    const [preferences, blogListing] = await Promise.all([
      this.getPreferences(),
      this.listBlogs(),
    ])
    const mode = options.mode ? normalizeMode(options.mode) : preferences.defaultMode
    const source = options.source ? normalizeSource(options.source) : preferences.defaultSource
    const blogUuid = typeof options.blogUuid === 'string' && keyPattern.test(options.blogUuid) ? options.blogUuid.toLowerCase() : null
    const topicFilter = String(options.topic || '').trim().toLowerCase()
    const search = String(options.q || '').trim().toLowerCase()
    const limit = Math.min(Math.max(Number(options.limit) || 60, 1), 120)

    const blogRows: any[] = await database
      .selectFrom('followed_blogs')
      .selectAll()
      .where('account_id', '=', accountId)
      .execute()
    const blogById = new Map<number, any>(blogRows.map(b => [Number(b.id), b]))

    const entryRows: any[] = blogRows.length
      ? await database
          .selectFrom('followed_blog_entries')
          .selectAll()
          .where('account_id', '=', accountId)
          .orderBy('published_at', 'desc')
          .limit(300)
          .execute()
      : []

    const unreadTotal = entryRows.filter(row => !row.read_at).length
    const savedTotal = entryRows.filter(row => Boolean(row.bookmarked_at)).length

    // Build implicit affinity signals from the account's full recent reading history.
    const affinity = buildAffinitySignals(entryRows.map((row) => {
      const blog = blogById.get(Number(row.followed_blog_id))
      return {
        sourceId: blog ? `blog:${blog.uuid}` : `blog:${row.followed_blog_id}`,
        tags: parseStringArray(row.tags_json),
        bookmarked: Boolean(row.bookmarked_at),
        feedback: Number(row.feedback || 0) as -1 | 0 | 1,
        openedCount: Number(row.opened_count || 0),
      }
    }))

    // Collect discovered topics across followed blogs.
    const topicCounts = new Map<string, { name: string, count: number }>()
    for (const row of entryRows) {
      for (const tag of parseStringArray(row.tags_json)) {
        const key = tag.toLowerCase()
        const existing = topicCounts.get(key)
        if (existing) existing.count++
        else topicCounts.set(key, { name: tag, count: 1 })
      }
    }
    const topics = [...topicCounts.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 20)

    type Candidate = RankableTimelineItem & { raw: Omit<UnifiedTimelineItem, 'score' | 'reasons'> }
    const candidates: Candidate[] = []

    if (source !== 'bluesky') {
      for (const row of entryRows) {
        const blog = blogById.get(Number(row.followed_blog_id))
        if (!blog) continue
        if (blogUuid && String(blog.uuid) !== blogUuid) continue
        if (options.unreadOnly && row.read_at) continue

        const tags = parseStringArray(row.tags_json)
        if (topicFilter && !tags.some(t => t.toLowerCase() === topicFilter) && (blog.category || '').toLowerCase() !== topicFilter)
          continue

        const title = String(row.title || workspaceText('workspace.timeline.untitledPost'))
        const summary = String(row.summary || '')
        const bodyText = String(row.body_text || summary)
        if (search && !`${title} ${summary} ${blog.name} ${tags.join(' ')}`.toLowerCase().includes(search))
          continue

        const priority = normalizePriority(blog.priority)
        const sourceId = `blog:${blog.uuid}`
        const read = Boolean(row.read_at)
        const bookmarked = Boolean(row.bookmarked_at)
        const feedback = Number(row.feedback || 0) as -1 | 0 | 1

        candidates.push({
          id: `blog:${row.uuid}`,
          kind: 'blog',
          sourceId,
          priority,
          title,
          text: summary,
          tags,
          publishedAt: String(row.published_at),
          read,
          bookmarked,
          feedback,
          raw: {
            id: `blog:${row.uuid}`,
            kind: 'blog',
            uuid: String(row.uuid),
            sourceId,
            sourceName: String(blog.name),
            sourceUrl: safeTimelineUrl(blog.site_url, { allowHttp: true }),
            sourceIcon: safeTimelineUrl(blog.icon_url, { allowHttp: true }),
            priority,
            title,
            summary,
            bodyText,
            url: safeTimelineUrl(row.url, { allowHttp: true }) || safeTimelineUrl(blog.site_url, { allowHttp: true }),
            authorName: String(row.author_name || blog.author_name || blog.name),
            authorHandle: null,
            authorAvatar: safeTimelineUrl(blog.icon_url, { allowHttp: true }),
            imageUrl: safeTimelineUrl(row.image_url, { allowHttp: true }),
            tags,
            readingMinutes: Math.max(1, Number(row.reading_minutes || 1)),
            publishedAt: String(row.published_at),
            read,
            bookmarked,
            feedback,
            openedCount: Number(row.opened_count || 0),
          },
        })
      }
    }

    let blueskyConnected = false
    if (source !== 'blogs' && !blogUuid && mode !== 'saved') {
      try {
        const status = await bluesky.status()
        blueskyConnected = Boolean(status.canPublish || status.configuredFromEnv)
        if (blueskyConnected) {
          const bsky = await bluesky.syncTimeline(Math.min(limit, 30), null)
          for (const item of bsky.items || []) {
            const text = String(item.body || '')
            const handle = String(item.authorHandle || 'unknown')
            const encodedHandle = encodeURIComponent(handle)
            const rkey = item.uri ? String(item.uri).split('/').pop() || '' : ''
            const authorName = String(item.authorName || handle)
            if (search && !`${authorName} ${handle} ${text}`.toLowerCase().includes(search))
              continue
            if (topicFilter && !text.toLowerCase().includes(topicFilter))
              continue
            const postedAt = String(item.postedAt || now())
            candidates.push({
              id: `bluesky:${item.uri}`,
              kind: 'bluesky',
              sourceId: `bluesky:${handle}`,
              priority: 'normal',
              title: '',
              text,
              tags: [],
              publishedAt: postedAt,
              read: false,
              bookmarked: false,
              feedback: 0,
              engagement: Number(item.likeCount || 0) + Number(item.repostCount || 0) * 2 + Number(item.replyCount || 0),
              raw: {
                id: `bluesky:${item.uri}`,
                kind: 'bluesky',
                uuid: String(item.uri),
                sourceId: `bluesky:${handle}`,
                sourceName: 'Bluesky',
                sourceUrl: handle !== 'unknown' ? `https://bsky.app/profile/${encodedHandle}` : 'https://bsky.app',
                sourceIcon: null,
                priority: 'normal',
                title: '',
                summary: text,
                bodyText: text,
                url: safeTimelineUrl(item.postUrl) || (handle !== 'unknown' && rkey
                  ? `https://bsky.app/profile/${encodedHandle}/post/${encodeURIComponent(rkey)}`
                  : null),
                authorName,
                authorHandle: handle,
                authorAvatar: safeTimelineUrl(item.authorAvatar),
                imageUrl: null,
                tags: [],
                readingMinutes: 1,
                publishedAt: postedAt,
                read: false,
                bookmarked: false,
                feedback: 0,
                openedCount: 0,
                likeCount: Number(item.likeCount || 0),
                repostCount: Number(item.repostCount || 0),
                replyCount: Number(item.replyCount || 0),
                uri: item.uri,
              },
            })
          }
        }
      }
      catch {
        // A transient Bluesky error must never hide the user's followed blogs.
      }
    }

    const ranked = rankTimelineItems(candidates, {
      mode,
      preferences: {
        preferredTopics: preferences.preferredTopics,
        mutedTopics: preferences.mutedTopics,
      },
      affinity,
      explicitSourceFilter: Boolean(blogUuid),
    }).slice(0, limit)

    const items: UnifiedTimelineItem[] = ranked.map(entry => ({
      ...entry.item.raw,
      score: entry.score,
      reasons: entry.reasons,
    }))

    return {
      mode,
      source,
      items,
      blogs: blogListing.blogs,
      suggestions: blogListing.suggestions,
      preferences,
      topics,
      blueskyConnected,
      unreadTotal,
      savedTotal,
    }
  }

  async exportOpml(): Promise<string> {
    const { blogs } = await this.listBlogs()
    return buildOpml(blogs.map(blog => ({
      name: blog.name,
      feedUrl: blog.feedUrl,
      siteUrl: blog.siteUrl,
      category: blog.category,
    })))
  }

  async importOpml(xml: string): Promise<{ imported: number, skipped: number, failed: number }> {
    const outlines = parseOpml(xml)
    let imported = 0
    let skipped = 0
    let failed = 0
    for (const outline of outlines) {
      try {
        const res = await this.follow({
          url: outline.feedUrl,
          name: outline.name,
          category: outline.category,
        })
        if (res.alreadyFollowing) skipped++
        else imported++
      }
      catch {
        failed++
      }
    }
    return { imported, skipped, failed }
  }

  private async pollRow(row: any, options: { force?: boolean } = {}): Promise<{ created: number, notModified: boolean }> {
    const at = now()
    try {
      const fetched = await fetchAndDiscoverBlogFeed(String(row.feed_url), options.force
        ? {}
        : { etag: row.etag || null, lastModified: row.last_modified || null })
      if (fetched.notModified) {
        await database.updateTable('followed_blogs')
          .set({ last_checked_at: at, last_error: null, updated_at: at })
          .where('id', '=', row.id)
          .execute()
        return { created: 0, notModified: true }
      }
      const tags = [...new Set(fetched.feed.items.flatMap(item => item.tags))].slice(0, 12)
      await database.updateTable('followed_blogs').set({
        ...(fetched.feed.iconUrl && !row.icon_url ? { icon_url: fetched.feed.iconUrl } : {}),
        ...(fetched.feed.description && !row.description ? { description: fetched.feed.description } : {}),
        ...(tags.length ? { tags_json: JSON.stringify(tags) } : {}),
        etag: fetched.etag,
        last_modified: fetched.lastModified,
        last_checked_at: at,
        last_error: null,
        updated_at: at,
      }).where('id', '=', row.id).execute()

      const { created } = await this.upsertEntries(Number(row.account_id), Number(row.id), fetched.feed.items)
      return { created, notModified: false }
    }
    catch (error) {
      const message = error instanceof UserFacingError || error instanceof UnsafeUrlError
        ? error.message
        : workspaceQueueValidation.feedCheckFailed
      await database.updateTable('followed_blogs')
        .set({ last_checked_at: at, last_error: message.slice(0, 300), updated_at: at })
        .where('id', '=', row.id)
        .execute()
      throw error
    }
  }

  private async upsertEntries(
    accountId: number,
    blogId: number,
    items: BlogFeedEntry[],
  ): Promise<{ synced: number, created: number }> {
    const at = now()
    return await database.transaction((tx: typeof database) => {
      let created = 0
      const slice = items.slice(0, MAX_ENTRIES_PER_SYNC)
      for (const item of slice) {
        const existing = tx
          .selectFrom('followed_blog_entries')
          .select(['id'])
          .where('followed_blog_id', '=', blogId)
          .where('entry_key', '=', item.key)
          .executeTakeFirst()

        if (existing) {
          tx.updateTable('followed_blog_entries').set({
            title: item.title,
            url: item.url,
            author_name: item.authorName,
            summary: item.summary,
            body_text: item.bodyText,
            image_url: item.imageUrl,
            tags_json: JSON.stringify(item.tags),
            reading_minutes: item.readingMinutes,
            published_at: item.publishedAt,
            updated_at: at,
          }).where('id', '=', existing.id).execute()
        }
        else {
          tx.insertInto('followed_blog_entries').values({
            uuid: uuid(),
            followed_blog_id: blogId,
            account_id: accountId,
            entry_key: item.key,
            title: item.title,
            url: item.url,
            author_name: item.authorName,
            summary: item.summary,
            body_text: item.bodyText,
            image_url: item.imageUrl,
            tags_json: JSON.stringify(item.tags),
            reading_minutes: item.readingMinutes,
            published_at: item.publishedAt,
            read_at: null,
            bookmarked_at: null,
            feedback: 0,
            opened_count: 0,
            created_at: at,
            updated_at: at,
          }).execute()
          created++
        }
      }
      const total = tx.selectFrom('followed_blog_entries').select(['id']).where('followed_blog_id', '=', blogId).execute()
      tx.updateTable('followed_blogs').set({ entry_count: total.length, updated_at: at }).where('id', '=', blogId).execute()
      return { synced: slice.length, created }
    })
  }
}

export const followedBlogs = new FollowedBlogService()
