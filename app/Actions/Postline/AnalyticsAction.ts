import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { raw } from '@stacksjs/query-builder'
import { response } from '@stacksjs/router'
import { networkApps } from '../../Services/NetworkAppService'
import { listTwitterBrowserSessions, supportsLocalTwitterBrowser } from '../../Services/Social/TwitterBrowserSession'
import { workspace } from '../../Services/WorkspaceService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceAnalyticsText, workspaceLocale } from '../../Support/Localization/workspace'
import { readEngagementMetrics, summarizeEngagement } from '../../Support/Social/engagement-analytics'

const database = db as any

const DAY_MS = 24 * 60 * 60 * 1000
const PAGE_SIZE = 25
// A retry can claim a post whose other destinations have already published.
const PUBLICATION_STATES = ['published', 'publishing']
const dayLabel = new Intl.DateTimeFormat(workspaceLocale, { month: 'short', day: 'numeric', timeZone: 'UTC' })

interface PublishedPost { id: number, published_at: string }

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function parseUtc(value: string): Date | null {
  const date = new Date(`${String(value).replace(' ', 'T')}Z`)
  return Number.isNaN(date.getTime()) ? null : date
}

export default new Action({
  name: 'Postline Analytics',
  description: 'Publishing analytics computed from real posts and targets.',
  method: 'GET',
  validations: {
    days: 'AnalyticsDays',
    page: { validator: 'OptionalPositiveId', message: workspaceAnalyticsText.invalidRange },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { days?: number, page?: number }
    const days = validated.days ?? 30
    const pageParameter = request.get('page')
    const requestedPage = validated.page ?? 1

    try {
      const now = Date.now()
      const since = new Date(now - (days - 1) * DAY_MS)
      const sinceKey = `${dayKey(since)} 00:00:00`
      const untilKey = new Date(now).toISOString().slice(0, 19).replace('T', ' ')
      const weekAgo = now - 7 * DAY_MS
      const twoWeeksAgo = now - 14 * DAY_MS
      const comparisonStart = new Date(twoWeeksAgo).toISOString().slice(0, 19).replace('T', ' ')
      const firstKey = comparisonStart < sinceKey ? comparisonStart : sinceKey

      const [publications, deliveries, timezone] = await Promise.all([
        database
          .selectFrom('posts')
          .select(['id', 'published_at'])
          .where('status', 'in', PUBLICATION_STATES)
          .where('published_at', '>=', firstKey)
          .where('published_at', '<=', untilKey)
          .execute() as Promise<PublishedPost[]>,
        // A destination can publish in a later range than its parent. Legacy
        // destinations without a date still inherit the parent's first send.
        database
          .selectFrom('post_targets')
          .innerJoin('posts', 'posts.id', '=', 'post_targets.post_id')
          .leftJoin('social_identities', 'social_identities.id', '=', 'post_targets.social_identity_id')
          .select([
            'post_targets.id', 'post_targets.post_id', 'post_targets.provider',
            raw`COALESCE(post_targets.published_at, posts.published_at) AS published_at`,
            'post_targets.metrics', 'post_targets.remote_uri', 'social_identities.handle',
          ])
          .where('post_targets.status', '=', 'published')
          .where('posts.status', 'in', PUBLICATION_STATES)
          .whereRaw(raw`COALESCE(post_targets.published_at, posts.published_at) BETWEEN ${firstKey} AND ${untilKey}`)
          .execute() as Promise<Array<{ id: number, post_id: number, provider: string, published_at: string, metrics: string | null, remote_uri: string | null, handle: string | null }>>,
        workspace.timezone(),
      ])

      const targets = deliveries.filter(target => target.published_at >= sinceKey)
      const datesByPost = new Map<number, string>()
      const thisWeek = new Set<number>()
      const lastWeek = new Set<number>()
      const activity = publications.concat(deliveries.map(target => ({ id: target.post_id, published_at: target.published_at })))
      for (const { id, published_at: sentAt } of activity) {
        // Count each post on its first activity in the selected range.
        const previous = datesByPost.get(id)
        if (sentAt >= sinceKey && (previous === undefined || sentAt < previous))
          datesByPost.set(id, sentAt)

        // Weekly comparisons have their own fixed rolling periods.
        const time = parseUtc(sentAt)?.getTime()
        if (time === undefined) continue
        if (time >= weekAgo) thisWeek.add(id)
        else if (time >= twoWeeksAgo) lastWeek.add(id)
      }
      const posts = [...datesByPost].map(([id, published_at]) => ({ id, published_at }))
        .sort((a, b) => b.published_at.localeCompare(a.published_at) || b.id - a.id)
      // Fill each UTC calendar day, so a gap stays visible as zero.
      const byDay = new Map<string, number>()
      for (const post of posts) {
        const date = parseUtc(post.published_at)
        if (date) byDay.set(dayKey(date), (byDay.get(dayKey(date)) || 0) + 1)
      }
      const series: Array<{ date: string, label: string, value: number }> = []
      for (let offset = days - 1; offset >= 0; offset--) {
        const date = new Date(now - offset * DAY_MS)
        const key = dayKey(date)
        series.push({
          date: key,
          label: dayLabel.format(date),
          value: byDay.get(key) || 0,
        })
      }

      // Channel mix across all published targets.
      const byProvider = new Map<string, number>()
      for (const target of targets)
        byProvider.set(target.provider, (byProvider.get(target.provider) || 0) + 1)
      const totalTargets = targets.length
      const channelMix = [...byProvider.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([provider, count]) => ({
          provider,
          published: count,
          share: totalTargets ? Math.round((count / totalTargets) * 100) : 0,
        }))

      const pageCount = Math.ceil(posts.length / PAGE_SIZE)
      const page = Math.min(requestedPage, Math.max(1, pageCount))
      const first = (page - 1) * PAGE_SIZE
      const pagePosts = pageParameter == null ? [] : posts.slice(first, first + PAGE_SIZE)
      const pageIds = pagePosts.map(post => post.id)

      const [xMetricsEnabled, postContent, sessions] = await Promise.all([
        byProvider.has('twitter') ? networkApps.status('twitter').then(app => app.engagementMetrics) : Promise.resolve(false),
        pageIds.length
          ? database.selectFrom('posts').select(['id', 'title', 'body']).where('id', 'in', pageIds).execute() as Promise<Array<{ id: number, title: string | null, body: string }>>
          : Promise.resolve([] as Array<{ id: number, title: string | null, body: string }>),
        pageIds.length && byProvider.has('twitter') && supportsLocalTwitterBrowser()
          ? listTwitterBrowserSessions()
          : Promise.resolve([]),
      ])
      const { engagement, providers, countsByProvider, minSample, bestChannel, bestHour, windows } = summarizeEngagement(targets, timezone)
      const titles = new Map(postContent.map(post => [post.id, (post.title?.trim() || post.body.trim()).slice(0, 160)]))
      const browserHandles = new Set(
        sessions
          .filter(session => !session.needsCheck && !session.needsLayoutCheck && session.handle)
          .map(session => session.handle!.toLowerCase()),
      )
      const postTargets = new Map(pageIds.map(id => [id, [] as Array<{
        id: number
        provider: string
        handle: string | null
        counts: ReturnType<typeof readEngagementMetrics>
        browserPost?: { handle: string, id: string }
      }>]))
      for (const target of targets) {
        const browserPost = target.provider === 'twitter' && target.handle && target.remote_uri
          && browserHandles.has(target.handle.toLowerCase()) && /^[1-9][0-9]{0,18}$/.test(target.remote_uri)
          ? { handle: target.handle, id: target.remote_uri }
          : undefined
        postTargets.get(target.post_id)?.push({
          id: target.id, provider: target.provider, handle: target.handle, counts: readEngagementMetrics(target.metrics),
          ...(browserPost && { browserPost }),
        })
      }

      return response.json({
        ok: true,
        data: {
          stats: {
            postsThisWeek: thisWeek.size,
            postsLastWeek: lastWeek.size,
            bestChannel,
            bestHour,
            engagement: { ...engagement, providers, countsByProvider },
            minSample,
          },
          series,
          totalPosts: posts.length,
          ...(pageParameter == null ? {} : {
            posts: pagePosts.map(post => ({
              id: post.id,
              publishedAt: post.published_at,
              title: titles.get(post.id) || workspaceAnalyticsText.untitledPost,
              targets: postTargets.get(post.id) ?? [],
            })),
            page,
            pageCount,
          }),
          channelMix,
          xMetricsEnabled,
          windows,
          timezone,
        },
      }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    catch (error) {
      return actionFailure(error, 500)
    }
  },
})
