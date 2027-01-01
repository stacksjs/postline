/**
 * Feature tests for the authenticated Postline API.
 *
 * These cover the surface the app shell calls on every page load, and exist
 * because a unit suite structurally cannot catch what broke before: campaigns,
 * listening and the accounts purge had no tables at all, so every one of those
 * endpoints answered 500 while the unit tests passed. A unit test exercises a
 * function; only a request exercises the route, the middleware and the schema
 * together.
 *
 * `featureTest().actingAs(user)` is the framework's own helper — it signs the
 * request as a user without going through the login form, which is why these
 * need no fixed test password. That matters more than usual here: browser
 * sign-in is currently broken (#45), and these tests pass regardless, because
 * they exercise the API rather than the cookie the client cannot read.
 */
import type { PostingSlot } from '../../app/Support/Social/posting-slots'
import type { RecurringPost } from '../../app/Services/RecurringPostService'
import type { TrackedLink } from '../../app/Services/TrackedLinkService'
import { describe, expect, test } from 'bun:test'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { featureTest } from '@stacksjs/testing'
import { recurringPosts } from '../../app/Services/RecurringPostService'
import { postQueue } from '../../app/Services/Social/QueueService'
import { nextRecurringAt } from '../../app/Support/Social/recurring-posts'
import { nextPostingSlot } from '../../app/Support/Social/posting-slots'
import { hourInZone, wallTimeInZone } from '../../app/Support/time'
import User from '../../storage/framework/defaults/app/Models/User'

/** Every Postline endpoint below is behind `middleware('auth')`. */
async function actingUser() {
  const existing = await User.first()
  if (existing) return existing

  return await User.create({
    name: 'Feature Test',
    email: `feature-${Date.now()}@postline.test`,
    password: 'not-used-actingAs-bypasses-login',
  })
}

describe('postline api — auth', () => {
  test.each([
    ['/api/postline/bootstrap'],
    ['/api/postline/providers'],
    ['/api/postline/analytics'],
    ['/api/postline/analytics/links'],
    ['/api/postline/draft-feeds'],
    ['/api/postline/posting-slots'],
    ['/api/postline/recurring-posts'],
    ['/api/postline/queue'],
    ['/api/postline/purge/status'],
    ['/api/postline/setup/post-status?id=1'],
    ['/api/postline/queue/image?id=1&index=0'],
    ['/api/postline/queue/video?id=1'],
    ['/api/postline/campaigns'],
    ['/api/postline/listening'],
    ['/api/postline/inbox/mentions'],
    ['/api/postline/activity'],
    ['/api/postline/alerts'],
    ['/api/postline/system'],
  ])('%s rejects an unauthenticated request', async (path) => {
    const response = await featureTest().get(path)

    // 401, not 500. A missing table used to surface here as a server error,
    // which reads as "the app is broken" rather than "you are not signed in".
    expect(response.status).toBe(401)
  })
})

describe('public inbox API', () => {
  test.each(['sync', 'read', 'reply'])('requires authentication for %s', async (action) => {
    const request = await featureTest().post(`/api/postline/inbox/mentions/${action}`, { id: 1 })
    request.assertStatus(401)
  })
})

test('retrying a first comment requires the owner and a refused target', async () => {
  const path = '/api/postline/queue/first-comment/retry'
  ;(await featureTest().post(path, { target_id: 2147483647 })).assertStatus(401)
  const client = featureTest().actingAs(await actingUser())
  ;(await client.post(path, { target_id: 2147483647 })).assertStatus(409)
})

test('Threads requests deletion consent only when the owner enables it in Channels', async () => {
  const client = featureTest().actingAs(await actingUser())
  const settings = '/api/postline/network-apps'
  const app = { provider: 'threads', client_id: 'threads-consent-fixture' }
  async function scopes() {
    const consent = await client.get('/api/postline/threads/auth')
    consent.assertStatus(302)
    const url = new URL(consent.headers.get('location')!)
    expect(url.hostname).toMatch(/^threads\.(net|com)$/)
    expect(url.searchParams.get('state')).toBeTruthy()
    return url.searchParams.get('scope')?.split(/[, ]+/)
  }

  try {
    (await client.post(settings, { ...app, client_secret: 'fixture-secret' })).assertStatus(200)
    expect(await scopes()).toEqual(['threads_basic', 'threads_content_publish'])
    const enabled = await client.post(settings, { ...app, threads_cleanup: true })
    enabled.assertStatus(200)
    expect(await enabled.json()).toMatchObject({ data: { threadsCleanup: true, hasSecret: true } })
    expect(await scopes()).toEqual(['threads_basic', 'threads_content_publish', 'threads_delete'])

    const withMetrics = await client.post(settings, { ...app, engagement_metrics: true })
    withMetrics.assertStatus(200)
    expect(await scopes()).toEqual(['threads_basic', 'threads_content_publish', 'threads_manage_insights', 'threads_delete'])
    const disabled = await client.post(settings, { ...app, threads_cleanup: false })
    disabled.assertStatus(200)
    expect(await disabled.json()).toMatchObject({ data: { threadsCleanup: false } })
    expect(await scopes()).toEqual(['threads_basic', 'threads_content_publish', 'threads_manage_insights'])
  }
  finally {
    (await client.post(settings + '/clear', { provider: 'threads' })).assertStatus(200)
  }
})

describe('tracked links', () => {
  test('the authenticated owner issues and disables a link, and only GET increments the total', async () => {
    type LinkWithUrl = TrackedLink & { shortUrl: string }
    const address = process.env.APP_URL
    process.env.APP_URL = 'https://workspace.example.org'
    const endpoint = '/api/postline/analytics/links'
    const submitted = { name: 'Launch', destination: 'https://example.com/launch?from=post#read', campaign: 'Summer launch' }
    let code: string | undefined
    try {
      ;(await featureTest().post(endpoint, submitted)).assertStatus(401)
      const client = featureTest().actingAs(await actingUser())
      const created = await client.post(endpoint, submitted)
      created.assertStatus(201)
      const { data } = await created.json<{ data: LinkWithUrl }>()
      code = data.code
      expect(data.shortUrl).toBe(`https://workspace.example.org/api/r/${code}`)
      expect(data.destination).toBe('https://example.com/launch?from=post&utm_campaign=Summer+launch#read')
      expect(data.visits).toBe(0)
      const path = `/api/r/${code}`
      const head = await featureTest().request('HEAD', path)
      head.assertStatus(302)
      expect(head.headers.get('location')).toBe(data.destination)
      for (let index = 0; index < 2; index++) {
        const visit = await featureTest().get(`${path}?utm_campaign=other`)
        visit.assertStatus(302)
        expect(visit.headers.get('location')).toBe(data.destination)
        expect(visit.headers.get('cache-control')).toContain('no-store')
        expect(visit.headers.get('referrer-policy')).toBe('no-referrer')
      }
      const list = await client.get(endpoint)
      expect((await list.json<{ data: { links: LinkWithUrl[] } }>()).data.links).toContainEqual({ ...data, visits: 2 })
      ;(await client.post(endpoint, { ...submitted, destination: data.shortUrl })).assertStatus(422)
      ;(await client.post(`${endpoint}/disable`, { code })).assertStatus(200)
      ;(await featureTest().get(path)).assertStatus(404)
      ;(await featureTest().request('HEAD', path)).assertStatus(404)
      const after = await client.get(endpoint)
      expect((await after.json<{ data: { links: LinkWithUrl[] } }>()).data.links).toContainEqual({ ...data, disabled: true, visits: 2 })
    }
    finally {
      if (address === undefined) delete process.env.APP_URL
      else process.env.APP_URL = address
      if (code) await db.deleteFrom('tracked_links').where('code', '=', code).execute()
    }
  })
})

describe('postline api — reads', () => {
  test('draft feed settings need a session and reject a private source before polling', async () => {
    const endpoint = '/api/postline/draft-feeds'
    const data = { name: 'Workspace service', url: 'http://localhost/feed.xml', includeExisting: true }
    ;(await featureTest().post(endpoint, data)).assertStatus(401)
    const client = featureTest().actingAs(await actingUser())
    ;(await client.post(endpoint, data)).assertStatus(422)
    ;(await client.get(endpoint)).assertStatus(200)
  })

  test('Blog previews use the publishing renderer behind authentication', async () => {
    const body = { bodies: ['An **emphasized** note.', '# A second segment'] }
    ;(await featureTest().post('/api/postline/blog/preview', body)).assertStatus(401)
    const preview = await featureTest().actingAs(await actingUser()).post('/api/postline/blog/preview', body)
    preview.assertStatus(200)
    expect(await preview.json()).toEqual({
      ok: true, data: { html: ['<p>An <strong>emphasized</strong> note.</p>\n', '<h1>A second segment</h1>\n'] },
    })
  })

  test('temporary Composer preview links mint an expiring standalone page behind authentication', async () => {
    const payload = {
      title: 'Launch <script>alert(1)</script>',
      locale: 'en',
      cards: [
        { provider: 'blog', characterLimit: 10000, segments: ['{size:30}**Big** headline{/size} <script>alert(2)</script>'] },
        { provider: 'bluesky', handle: '@postline.bsky.social', characterLimit: 300, segments: ['{size:30}Hello Bluesky{/size}'] },
      ],
    }
    ;(await featureTest().post('/api/postline/composer/preview-link', payload)).assertStatus(401)
    ;(await featureTest().get('/api/postline/composer/preview?token=missing')).assertStatus(401)

    const client = featureTest().actingAs(await actingUser())
    ;(await client.post('/api/postline/composer/preview-link', { cards: [] })).assertStatus(422)

    const created = await client.post('/api/postline/composer/preview-link', payload)
    created.assertStatus(200)
    const minted = await created.json<{ ok: boolean, data: { url: string, expiresInSeconds: number } }>()
    expect(minted.ok).toBe(true)
    expect(minted.data.expiresInSeconds).toBe(900)
    expect(minted.data.url).toMatch(/^\/api\/postline\/composer\/preview\?token=[0-9a-f]{64}$/)

    const page = await client.get(minted.data.url)
    page.assertStatus(200)
    expect(page.headers.get('cache-control')).toBe('private, no-store')
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
    const html = await page.text()
    expect(html).toContain('Launch &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert')
    expect(html).toContain('<span class="text-3xl"><strong>Big</strong> headline</span>')
    expect(html).toContain('Hello Bluesky')
    expect(html).not.toContain('{size:30}')

    ;(await client.get(`/api/postline/composer/preview?token=${'0'.repeat(64)}`)).assertStatus(404)
  })

  test('setup looks up the specified post even after it is published', async () => {
    const client = featureTest().actingAs(await actingUser())
    const path = '/api/postline/setup/post-status?id='
    const earlier = await postQueue.save({ text: 'An earlier publication', providers: ['blog'] })
    await (db as any).updateTable('posts').set({ status: 'published' }).where('id', '=', earlier.postId).execute()
    const first = await postQueue.save({ text: 'First post from setup', providers: ['blog'] })

    expect(await (await client.get(path + first.postId)).json()).toEqual({ ok: true, data: { status: 'draft' } })
    expect(await (await client.get(path + earlier.postId)).json()).toEqual({ ok: true, data: { status: 'published' } })
    ;(await client.get(path + '0')).assertStatus(422)
    ;(await client.get(path + Number.MAX_SAFE_INTEGER)).assertStatus(404)
  })

  test('bootstrap returns the workspace profile, channels, and unread counts together', async () => {
    const response = await featureTest().actingAs(await actingUser()).get('/api/postline/bootstrap')

    response.assertStatus(200)
    const body = await response.json<{
      ok: boolean
      data: { workspace: unknown, providers: { provider: string }[], accounts: unknown[], unread: unknown, networkApps: { provider: string }[] }
    }>()
    expect(body.ok).toBe(true)
    expect(body.data.workspace).toMatchObject({ workspaceName: expect.any(String), timezone: expect.any(String) })
    expect(body.data.providers.map(provider => provider.provider)).toEqual(['bluesky', 'twitter', 'linkedin', 'instagram', 'threads', 'mastodon', 'reddit', 'opentimes', 'blog'])
    expect(Array.isArray(body.data.accounts)).toBe(true)
    expect(body.data.unread).toEqual({ inbox: expect.any(Number), listening: expect.any(Number) })
    expect(body.data.networkApps.map(app => app.provider)).toEqual(['twitter', 'linkedin', 'instagram', 'threads', 'reddit'])
    expect(body.data.networkApps.every(app => !Object.hasOwn(app, 'clientSecret'))).toBe(true)
  })

  test('providers answers with the connected-channel list', async () => {
    const response = await featureTest().actingAs(await actingUser()).get('/api/postline/providers')

    response.assertStatus(200)
    const body = await response.json<{ ok: boolean, data: { providers: unknown[], accounts: unknown[] } }>()
    expect(body.ok).toBe(true)
    expect(Array.isArray(body.data.providers)).toBe(true)
    // `accounts` arrived with multi-account support; asserted so a regression
    // to the single-account shape fails here rather than in the UI.
    expect(Array.isArray(body.data.accounts)).toBe(true)
  })

  test('queue answers with the scheduled items', async () => {
    const response = await featureTest().actingAs(await actingUser()).get('/api/postline/queue')

    response.assertStatus(200)
    const body = await response.json<{ ok: boolean, data: { items: unknown[] } }>()
    expect(body.ok).toBe(true)
    expect(Array.isArray(body.data.items)).toBe(true)
  })

  test('calendar dates find older scheduled and published posts past the first list page', async () => {
    const providers = ['bluesky']
    const scheduled = await postQueue.save({ text: 'Calendar fixture', providers, scheduledAt: '2099-04-02 15:00:00' })
    const published = await postQueue.save({ text: 'Calendar history fixture', providers })
    const database = db as any
    await database.updateTable('posts').set({ status: 'published', published_at: '2099-04-03 00:00:00' }).where('id', '=', published.postId).execute()
    for (let index = 0; index < 51; index++)
      await postQueue.save({ text: `Later draft ${index}`, providers })

    const client = featureTest().actingAs(await actingUser())
    const response = await client.get('/api/postline/queue?calendar_from=2099-04-01&calendar_to=2099-04-08')
    response.assertStatus(200)
    const result = await response.json<{ data: { items: Array<{ id: number }> } }>()
    expect(result.data.items.map(item => item.id)).toEqual([published.postId, scheduled.postId])
    const malformed = await client.get('/api/postline/queue?calendar_from=2099-04-01&calendar_to=2099-05-08')
    malformed.assertStatus(422)
  })

  test('post search pages across statuses and matches titles, shared text and variants literally', async () => {
    const database = db as any
    const tag = `Launch!%_${crypto.randomUUID()}`
    const providers = ['bluesky']
    const draft = await postQueue.save({ text: `Draft about ${tag}`, providers })
    const scheduled = await postQueue.save({ title: `Scheduled ${tag}`, text: 'Different shared text', scheduledAt: '2099-01-01 12:00:00', providers })
    const published = await postQueue.save({ text: 'Different shared text', variants: { bluesky: `Variant about ${tag}` }, providers })
    const archived = await postQueue.save({ text: `Archived ${tag}`, providers })
    await postQueue.save({ text: tag.replace('%_', 'many'), providers })
    await database.updateTable('posts').set({ status: 'published' }).where('id', '=', published.postId).execute()
    await database.updateTable('posts').set({ status: 'archived' }).where('id', '=', archived.postId).execute()

    const user = await actingUser()
    const search = async (before?: number) => {
      const query = new URLSearchParams({ q: tag.toLowerCase(), limit: '2' })
      if (before) query.set('before', String(before))
      const response = await featureTest().actingAs(user).get(`/api/postline/queue?${query}`)
      response.assertStatus(200)
      return (await response.json<{ data: { items: Array<{ id: number, status: string }>, nextCursor: number | null } }>()).data
    }

    const first = await search()
    expect(first.items.map(item => [item.id, item.status])).toEqual([[published.postId, 'published'], [scheduled.postId, 'scheduled']])
    expect(first.nextCursor).toBe(scheduled.postId)
    const older = await search(first.nextCursor!)
    expect(older.items.map(item => [item.id, item.status])).toEqual([[draft.postId, 'draft']])
    expect(older.nextCursor).toBeNull()
  })

  test('the menu-bar status says paused or not, the next post and unread alerts', async () => {
    const response = await featureTest().actingAs(await actingUser()).get('/api/postline/desktop/status')

    response.assertStatus(200)
    const body = await response.json<{ ok: boolean, data: { paused: boolean, nextPostAt: string | null, unread: number } }>()
    expect(body.ok).toBe(true)
    expect(typeof body.data.paused).toBe('boolean')
    expect(body.data.nextPostAt === null || !Number.isNaN(Date.parse(body.data.nextPostAt))).toBe(true)
    expect(typeof body.data.unread).toBe('number')
  })

  test('analytics keeps confirmed deliveries visible during a retry and filters by date', async () => {
    const client = featureTest().actingAs(await actingUser())
    const database = db as any
    const now = Date.now()
    const postIds: number[] = []
    const save = async (text: string, retrying = false) => {
      const { postId } = await postQueue.save({ text, providers: retrying ? ['bluesky', 'mastodon'] : ['bluesky'] })
      postIds.push(postId)
      return postId
    }
    const publish = async (text: string, daysAgo: number, retrying = false) => {
      const postId = await save(text, retrying)
      const sentAt = new Date(now - daysAgo * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
      await database.updateTable('posts').set({ status: 'published', published_at: sentAt }).where('id', '=', postId).execute()
      await database.updateTable('post_targets').set({ status: 'published', metrics: '{"likes":0,"views":12}' })
        .where('post_id', '=', postId).where('provider', '=', 'bluesky').execute()
      if (retrying)
        await database.updateTable('post_targets').set({ status: 'publishing' }).where('post_id', '=', postId).where('provider', '=', 'mastodon').execute()
      return postId
    }
    const path = '/api/postline/analytics'
    type WeeklyCounts = { postsThisWeek: number, postsLastWeek: number }
    const before = await client.get(`${path}?days=30`)
    before.assertStatus(200)
    const baseline = (await before.json<{ data: { stats: WeeklyCounts } }>()).data.stats
    try {
      const current = await publish('A post in both ranges', 2, true)
      const earlier = await publish('A post in the longer range only', 10)
      const firstSend = await save('First delivery in progress')
      const archived = await publish('A post that was archived', 3)
      await database.updateTable('posts').set({ status: 'publishing' }).where('id', 'in', [current, firstSend]).execute()
      await database.updateTable('posts').set({ status: 'archived' }).where('id', '=', archived).execute()
      const defaultSummary = await client.get(path)
      defaultSummary.assertStatus(200)
      expect((await defaultSummary.json<{ data: { series: unknown[] } }>()).data.series).toHaveLength(30)
      for (const days of [7, 30, 90]) {
        const result = await client.get(`${path}?days=${days}&page=1`)
        result.assertStatus(200)
        const { data } = await result.json<{ data: {
          totalPosts: number
          stats: WeeklyCounts
          series: Array<{ value: number }>
          posts: Array<{ id: number, targets: unknown[] }>
        } }>()
        expect(data.series).toHaveLength(days)
        expect(data.series.reduce((total, point) => total + point.value, 0)).toBe(data.totalPosts)
        expect(data.posts.find(post => post.id === current)?.targets).toEqual([
          expect.objectContaining({ provider: 'bluesky', counts: { likes: 0, views: 12 } }),
        ])
        expect(data.posts.some(post => post.id === earlier)).toBe(days !== 7)
        expect(data.posts.some(post => post.id === firstSend || post.id === archived)).toBe(false)
        expect(data.stats.postsThisWeek).toBe(baseline.postsThisWeek + 1)
        expect(data.stats.postsLastWeek).toBe(baseline.postsLastWeek + 1)
      }
      ;(await client.get(`${path}?days=999&page=1`)).assertStatus(422)
      ;(await client.get(`${path}?days=7&page=-1`)).assertStatus(422)
    }
    finally {
      if (postIds.length) {
        await database.deleteFrom('post_targets').where('post_id', 'in', postIds).execute()
        await database.deleteFrom('posts').where('id', 'in', postIds).execute()
      }
    }
  })

  test('analytics includes a delayed successful destination in the range when it was sent', async () => {
    const client = featureTest().actingAs(await actingUser())
    const database = db as any
    const now = Date.now()
    const timestamp = (daysAgo: number) =>
      new Date(now - daysAgo * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
    const firstSentAt = timestamp(10)
    const retrySentAt = timestamp(2)
    const baselineResponse = await client.get('/api/postline/analytics?days=30')
    baselineResponse.assertStatus(200)
    const { data: baseline } = await baselineResponse.json<{ data: { stats: { postsThisWeek: number, postsLastWeek: number } } }>()
    const { postId } = await postQueue.save({
      text: 'A destination succeeded in a later reporting period',
      providers: ['bluesky', 'mastodon', 'linkedin'],
    })

    try {
      await database.updateTable('posts').set({ status: 'published', published_at: firstSentAt })
        .where('id', '=', postId).execute()
      for (const [provider, sentAt] of [['bluesky', null], ['mastodon', retrySentAt], ['linkedin', timestamp(-2)]] as const) {
        await database.updateTable('post_targets').set({ status: 'published', published_at: sentAt, metrics: '{"likes":4}' })
          .where('post_id', '=', postId).where('provider', '=', provider).execute()
      }

      for (const days of [7, 30]) {
        const response = await client.get(`/api/postline/analytics?days=${days}&page=1`)
        response.assertStatus(200)
        const { data } = await response.json<{ data: {
          totalPosts: number
          stats: { postsThisWeek: number, postsLastWeek: number }
          series: Array<{ date: string, value: number }>
          posts: Array<{ id: number, publishedAt: string, targets: Array<{ provider: string }> }>
        } }>()
        expect(data.stats.postsThisWeek).toBe(baseline.stats.postsThisWeek + 1)
        expect(data.stats.postsLastWeek).toBe(baseline.stats.postsLastWeek + 1)
        const post = data.posts.find(row => row.id === postId)
        expect(post?.publishedAt).toBe(days === 7 ? retrySentAt : firstSentAt)
        expect(post?.targets.map(target => target.provider).sort()).toEqual(days === 7 ? ['mastodon'] : ['bluesky', 'mastodon'])
        expect(data.series.reduce((total, point) => total + point.value, 0)).toBe(data.totalPosts)
        expect(data.series.some(point => point.date === post?.publishedAt.slice(0, 10) && point.value > 0)).toBe(true)
      }
    }
    finally {
      await database.deleteFrom('post_targets').where('post_id', '=', postId).execute()
      await database.deleteFrom('posts').where('id', '=', postId).execute()
    }
  })

  test('analytics recommends when destinations published instead of when targets were created', async () => {
    const client = featureTest().actingAs(await actingUser())
    const database = db as any
    const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10)
    const postIds: number[] = []
    try {
      for (const publishedAt of [null, `${day} 16:00:00`]) {
        for (let sample = 0; sample < 3; sample++) {
          const { postId } = await postQueue.save({ text: `Publish-time fixture ${publishedAt} ${sample}`, providers: ['bluesky'] })
          postIds.push(postId)
          await database.updateTable('posts').set({ status: 'published', published_at: `${day} 09:00:00` }).where('id', '=', postId).execute()
          await database.updateTable('post_targets').set({
            status: 'published',
            published_at: publishedAt,
            created_at: `${day} 02:00:00`,
            updated_at: `${day} 20:00:00`,
            metrics: JSON.stringify({ likes: publishedAt ? 70 : 3, replies: 2 }),
          }).where('post_id', '=', postId).execute()
        }
      }
      const response = await client.get('/api/postline/analytics')
      response.assertStatus(200)
      const { data } = await response.json<{ data: {
        timezone: string
        stats: { bestHour: { hour: number, count: number, average: number } | null }
        windows: Array<{ hour: number, count: number }>
      } }>()
      const hour = (time: string) => hourInZone(new Date(`${day}T${time}:00:00Z`), data.timezone)
      expect(data.stats.bestHour).toEqual({ hour: hour('16'), count: 3, average: 72 })
      expect(data.windows).toContainEqual({ hour: hour('09'), count: 3 })
      expect(data.windows).not.toContainEqual(expect.objectContaining({ hour: hour('02') }))
    }
    finally {
      if (postIds.length) {
        await database.deleteFrom('post_targets').where('post_id', 'in', postIds).execute()
        await database.deleteFrom('posts').where('id', 'in', postIds).execute()
      }
    }
  })
})

describe('recurring posts', () => {
  test('recycles a saved thread with independent media and claims the due time once', async () => {
    const endpoint = '/api/postline/recurring-posts'
    const client = featureTest().actingAs(await actingUser())
    const database = db as any
    const tag = crypto.randomUUID()
    const texts = [`Lead ${tag}`, `Reply ${tag}`]
    const draft = await postQueue.saveThread({
      texts, providers: ['blog', 'bluesky'], images: [{ bytes: new Uint8Array([0x89, 0x50, 0x4E, 0x47]), mimeType: 'image/png', altText: 'Repeating image' }],
    })
    const originals = new Set(draft.postIds)
    let key: string | undefined
    try {
      const { data } = await (await client.get(endpoint)).json<{ data: { timezone: string } }>()
      const startAt = wallTimeInZone(new Date(Date.now() + 120_000), data.timezone).replace(' ', 'T')
      const input = { action: 'create', id: draft.postIds[0], interval: 'weekly', startAt }
      ;(await featureTest().post(endpoint, input)).assertStatus(401)
      ;(await client.post(endpoint, { ...input, interval: 'invalid' })).assertStatus(422)
      const created = await client.post(endpoint, input)
      created.assertStatus(201)
      const rule = (await created.json<{ data: RecurringPost }>()).data
      key = rule.uuid
      expect(rule.targets.map(target => target.provider).sort()).toEqual(['blog', 'bluesky'])
      for (const id of originals) await postQueue.remove(id)
      originals.clear()

      ;(await client.post(endpoint, { action: 'pause', uuid: key })).assertStatus(200)
      expect((await recurringPosts.queueDue(rule.nextAt)).queued).toBe(0)
      ;(await client.post(endpoint, { action: 'resume', uuid: key })).assertStatus(200)
      const reports = await Promise.all([recurringPosts.queueDue(rule.nextAt), recurringPosts.queueDue(rule.nextAt)])
      expect(reports.reduce((sum, report) => sum + report.queued, 0)).toBe(1)
      const queued = await database.selectFrom('posts').select(['id', 'body', 'thread_key', 'scheduled_at', 'status'])
        .where('body', 'in', texts).orderBy('id', 'asc').execute()
      expect(queued.map((row: { body: string }) => row.body)).toEqual(texts)
      expect(queued[0].thread_key).toBeTruthy()
      expect(queued[1].thread_key).toBe(queued[0].thread_key)
      expect(queued[0].status).toBe('scheduled')
      expect(queued[0].scheduled_at).toBe(rule.nextAt)
      expect((await postQueue.get(Number(queued[0].id))).images[0]?.altText).toBe('Repeating image')
      expect(await postQueue.previewImage(Number(queued[0].id), 0)).not.toBeNull()

      const onceMore = nextRecurringAt(rule, rule.nextAt)
      const latestDue = nextRecurringAt(rule, onceMore)
      const shortlyAfter = new Date(Date.parse(latestDue.replace(' ', 'T') + 'Z') + 5 * 60_000).toISOString().slice(0, 19).replace('T', ' ')
      expect(await recurringPosts.queueDue(shortlyAfter)).toEqual({ queued: 1, skipped: 0, paused: 0 })
      const occurrences = await database.selectFrom('posts').select('scheduled_at').where('body', '=', texts[0]).orderBy('id', 'asc').execute()
      expect(occurrences.map((post: { scheduled_at: string }) => post.scheduled_at)).toEqual([rule.nextAt, latestDue])

      const afterOutage = new Date(Date.parse(rule.nextAt.replace(' ', 'T') + 'Z') + 35 * 86_400_000 + 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
      expect(await recurringPosts.queueDue(afterOutage)).toEqual({ queued: 0, skipped: 1, paused: 0 })
      expect((await recurringPosts.list()).rules.find(item => item.uuid === key)!.nextAt > afterOutage).toBe(true)
      ;(await client.post(endpoint, { action: 'remove', uuid: key })).assertStatus(200)
      key = undefined
      expect(await postQueue.previewImage(Number(queued[0].id), 0)).not.toBeNull()
    }
    finally {
      if (key) await recurringPosts.change(key, 'remove')
      const posts = await database.selectFrom('posts').select('id').where('body', 'in', texts).execute() as { id: number }[]
      for (const id of new Set([...originals, ...posts.map(row => Number(row.id))])) await postQueue.remove(id)
    }
  })
})

describe('weekly posting slots', () => {
  test('assigns simultaneous queue requests distinct minutes and schedules a draft per network', async () => {
    type Queued = { provider: string, scheduledAt: string, postIds: number[] }
    const client = featureTest().actingAs(await actingUser())
    const endpoint = '/api/postline/posting-slots'
    const database = db as any
    const tag = crypto.randomUUID()
    const mastodon: PostingSlot = { provider: 'mastodon', weekday: 2, minute: 537 }
    const bluesky: PostingSlot = { provider: 'bluesky', weekday: 3, minute: 822 }
    const body = { text: tag, providers: 'mastodon,bluesky', next_slot: '1' }
    const draft = await postQueue.save({ text: tag, providers: ['mastodon'] })
    const original = await client.get(endpoint)
    original.assertStatus(200)
    const { data: { timezone, slots } } = await original.json<{ data: { timezone: string, slots: PostingSlot[] } }>()
    const from = new Date()
    const mastodonAt = nextPostingSlot([mastodon], timezone, from, new Set())!
    const nextMastodon = nextPostingSlot([mastodon], timezone, from, new Set([mastodonAt.slice(0, 16)]))!
    const blueskyAt = nextPostingSlot([bluesky], timezone, from, new Set())!
    try {
      ;(await featureTest().post(endpoint, mastodon)).assertStatus(401)
      ;(await client.post(endpoint, { ...mastodon, minute: 1440 })).assertStatus(422)
      ;(await client.post(endpoint, mastodon)).assertStatus(200)
      const duplicate = await client.post(endpoint, mastodon)
      expect((await duplicate.json<{ data: PostingSlot[] }>()).data.filter(item => item.weekday === mastodon.weekday
        && item.minute === mastodon.minute && item.provider === mastodon.provider)).toHaveLength(1)

      // No network should get a post when any selected network has no slot.
      ;(await client.post('/api/postline/queue/update', { ...body, id: draft.postId })).assertStatus(422)
      expect(await postQueue.status(draft.postId)).toBe('draft')
      expect(await database.selectFrom('posts').select('id').where('body', '=', tag).execute()).toHaveLength(1)
      ;(await client.post(endpoint, bluesky)).assertStatus(200)

      const [edited, created] = await Promise.all([
        client.post('/api/postline/queue/update', { ...body, id: draft.postId }),
        client.post('/api/postline/queue', { ...body, providers: 'mastodon' }),
      ])
      edited.assertStatus(200)
      created.assertStatus(200)
      const editResult = await edited.json<{ data: { slots: Queued[] } }>()
      const createdResult = await created.json<{ data: { slots: Queued[] } }>()
      const networks = Object.fromEntries(editResult.data.slots.map(item => [item.provider, item]))
      expect(networks.mastodon?.postIds).toEqual([draft.postId])
      expect(networks.bluesky?.scheduledAt).toBe(blueskyAt)
      expect([networks.mastodon?.scheduledAt, createdResult.data.slots[0]?.scheduledAt].sort()).toEqual([mastodonAt, nextMastodon])
    }
    finally {
      for (const slot of [mastodon, bluesky]) {
        if (!slots.some(item => item.provider === slot.provider && item.weekday === slot.weekday && item.minute === slot.minute))
          await client.post(endpoint, { ...slot, remove: true })
      }
      const posts = await database.selectFrom('posts').select('id').where('body', '=', tag).execute() as { id: number }[]
      await database.deleteFrom('post_targets').where('post_id', 'in', posts.map(post => post.id)).execute()
      await database.deleteFrom('posts').where('body', '=', tag).execute()
    }
  })

  test('rejects mixing long-form article channels with social networks on publish and queue endpoints (#301)', async () => {
    const client = featureTest().actingAs(await actingUser())
    const draft = await postQueue.save({ text: 'Long-form draft', providers: ['blog'] })
    let pairedId: number | undefined
    try {
      const publishMixed = await client.post('/api/postline/publish', { text: 'Mixed', providers: 'blog,bluesky' })
      publishMixed.assertStatus(422)
      expect((await publishMixed.json<{ ok: boolean, error: string }>()).error).toContain('Blog')

      const queueMixed = await client.post('/api/postline/queue', { text: 'Mixed', providers: 'opentimes,linkedin' })
      queueMixed.assertStatus(422)
      expect((await queueMixed.json<{ ok: boolean, error: string }>()).error).toContain('Open Times')

      const updateMixed = await client.post('/api/postline/queue/update', { id: draft.postId, text: 'Mixed', providers: 'blog,mastodon' })
      updateMixed.assertStatus(422)

      // Long-form channels (blog + opentimes) remain compatible with each other.
      const queueLongform = await client.post('/api/postline/queue', { text: 'Long-form pair', title: 'Article', providers: 'blog,opentimes' })
      queueLongform.assertStatus(200)
      pairedId = (await queueLongform.json<{ data: { postId: number } }>()).data.postId

      // Mastodon polls cannot be combined with attached images (#302).
      const poll = JSON.stringify({ options: ['Yes', 'No'], expiresIn: 3600 })
      const publishPollImage = await client.post('/api/postline/publish', {
        text: 'Poll with image',
        providers: 'mastodon',
        mastodon_poll: poll,
        image_url: 'https://example.com/photo.jpg',
      })
      publishPollImage.assertStatus(422)
      expect((await publishPollImage.json<{ ok: boolean, error: string }>()).error).toContain('Mastodon')

      const queuePollImage = await client.post('/api/postline/queue', {
        text: 'Poll with image',
        providers: 'mastodon',
        mastodon_poll: poll,
        image_url: 'https://example.com/photo.jpg',
      })
      queuePollImage.assertStatus(422)

      const updatePollImage = await client.post('/api/postline/queue/update', {
        id: draft.postId,
        text: 'Poll with image',
        providers: 'mastodon',
        mastodon_poll: poll,
        image_url: 'https://example.com/photo.jpg',
      })
      updatePollImage.assertStatus(422)

      // Multi-post threads reject Instagram, Blog, Open Times, and Reddit (#303).
      const threadTexts = JSON.stringify(['Part one', 'Part two'])
      const publishInstagramThread = await client.post('/api/postline/publish', {
        text: 'Part one',
        thread: threadTexts,
        providers: 'bluesky,instagram',
      })
      publishInstagramThread.assertStatus(422)
      expect((await publishInstagramThread.json<{ ok: boolean, error: string }>()).error).toContain('Instagram')

      const queueBlogThread = await client.post('/api/postline/queue', {
        text: 'Part one',
        thread: threadTexts,
        providers: 'blog',
      })
      queueBlogThread.assertStatus(422)
      expect((await queueBlogThread.json<{ ok: boolean, error: string }>()).error).toContain('Blog')

      const queueRedditThread = await client.post('/api/postline/queue', {
        text: 'Part one',
        thread: threadTexts,
        providers: 'bluesky,reddit',
      })
      queueRedditThread.assertStatus(422)
      expect((await queueRedditThread.json<{ ok: boolean, error: string }>()).error).toContain('Reddit')

      const updateOpenTimesThread = await client.post('/api/postline/queue/update', {
        id: draft.postId,
        text: 'Part one',
        thread: threadTexts,
        providers: 'opentimes',
      })
      updateOpenTimesThread.assertStatus(422)
    }
    finally {
      const database = db as any
      const ids = [draft.postId, ...(pairedId ? [pairedId] : [])]
      await database.deleteFrom('post_targets').where('post_id', 'in', ids).execute()
      await database.deleteFrom('posts').where('id', 'in', ids).execute()
    }
  })
})

describe('rescheduling the queue', () => {
  test('moves five posts and their targets by one week in a single authenticated request', async () => {
    const posts = []
    for (let day = 1; day <= 5; day++) {
      const scheduledAt = `2099-02-0${day} 15:00:00`
      const { postId } = await postQueue.save({ text: `Post ${day}`, providers: ['bluesky'], scheduledAt })
      posts.push({ id: postId, scheduledAt })
    }
    const request = { posts, days: 7 }
    const path = '/api/postline/queue/reschedule'
    const guest = await featureTest().post(path, request)
    guest.assertStatus(401)
    const client = featureTest().actingAs(await actingUser())
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await client.post(path, request)
      response.assertStatus(200)
      expect(await response.json()).toMatchObject({ ok: true, data: { count: 5 } })
    }
    const database = db as any
    for (const { id, scheduledAt } of posts) {
      const moved = new Date(Date.parse(scheduledAt.replace(' ', 'T') + 'Z') + 7 * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
      const post = await database.selectFrom('posts').select(['scheduled_at', 'status']).where('id', '=', id).executeTakeFirst()
      const targets = await database.selectFrom('post_targets').select(['scheduled_at', 'status']).where('post_id', '=', id).execute()
      expect(post).toEqual({ scheduled_at: moved, status: 'scheduled' })
      expect(targets).toEqual([{ scheduled_at: moved, status: 'scheduled' }])
    }
  })

  test('a stale selection leaves the entire batch untouched', async () => {
    const scheduledAt = '2099-02-01 15:00:00'
    const first = await postQueue.save({ text: 'First', providers: ['bluesky'], scheduledAt })
    const other = await postQueue.save({ text: 'Already a draft', providers: ['bluesky'] })
    const posts = [first, other].map(post => ({ id: post.postId, scheduledAt }))
    const response = await featureTest().actingAs(await actingUser()).post('/api/postline/queue/reschedule', { posts, days: 7 })
    response.assertStatus(409)
    expect((await postQueue.get(first.postId))?.scheduledAt).toBe(scheduledAt)
  })
})

describe('removing posts from the queue', () => {
  test('bulk removal is atomic and its undo receipt survives a new request', async () => {
    const client = featureTest().actingAs(await actingUser())
    const schedule = '2099-07-01 15:00:00'
    const scheduled = await postQueue.save({ text: 'Scheduled removal', providers: ['bluesky'], scheduledAt: schedule })
    const draft = await postQueue.save({ text: 'Draft removal', providers: ['bluesky'] })
    const ids = [scheduled.postId, draft.postId]
    const path = '/api/postline/queue/delete'

    const stale = await client.post(path, { ids: [...ids, 999999] })
    stale.assertStatus(409)
    expect((await postQueue.get(scheduled.postId)).status).toBe('scheduled')

    const removed = await client.post(path, { ids })
    removed.assertStatus(200)
    const { data: receipt } = await removed.json<{ data: { count: number, token: string } }>()
    expect(receipt.count).toBe(2)
    const queued = await client.get('/api/postline/queue?include_undo=1&limit=500')
    queued.assertStatus(200)
    const { data: queue } = await queued.json<{ data: { items: Array<{ id: number }>, removals: Array<{ token: string, count: number }> } }>()
    expect(queue.items.every(post => !ids.includes(post.id))).toBe(true)
    expect(queue.removals).toContainEqual(expect.objectContaining({ count: 2, token: receipt.token }))

    const token = receipt.token
    const guestUndo = await featureTest().post('/api/postline/queue/undo-delete', { token })
    guestUndo.assertStatus(401)
    const restored = await client.post('/api/postline/queue/undo-delete', { token })
    restored.assertStatus(200)
    expect(await restored.json()).toEqual({ ok: true, data: { count: 2 } })
    expect(await postQueue.get(scheduled.postId)).toMatchObject({ status: 'scheduled', scheduledAt: schedule, targets: ['bluesky'] })
    expect(await postQueue.get(draft.postId)).toMatchObject({ status: 'draft', scheduledAt: null, targets: ['bluesky'] })
  })
})

describe('queued thread drafts', () => {
  test('saves, reopens and schedules the entire thread in order', async () => {
    const client = featureTest().actingAs(await actingUser())
    const texts = ['Thread opening', 'The middle', 'The end']
    const created = await client.post('/api/postline/queue', { thread: texts, providers: 'bluesky' })
    created.assertStatus(200)
    const draft = (await created.json<{ data: { postIds: number[], status: string, scheduledAt: string } }>()).data
    expect(draft).toMatchObject({ status: 'draft', scheduledAt: null })
    expect(draft.postIds).toHaveLength(3)
    const id = draft.postIds[1]!
    const read = await client.get(`/api/postline/queue/item?id=${id}`)
    read.assertStatus(200)
    expect(await read.json()).toMatchObject({ data: { status: 'draft', thread: { postIds: draft.postIds, texts } } })

    const scheduledAt = '2099-04-08 15:45:00'
    const revised = ['Revised thread opening', 'Revised ending']
    const scheduled = await client.post('/api/postline/queue/update', { id, thread: revised, providers: 'bluesky', scheduled_at: scheduledAt })
    scheduled.assertStatus(200)
    expect(await scheduled.json()).toMatchObject({ data: { postIds: draft.postIds.slice(0, 2), status: 'scheduled', scheduledAt } })
    expect((await postQueue.get(id)).thread?.texts).toEqual(revised)
    await expect(postQueue.get(draft.postIds[2]!)).rejects.toThrow('Post not found')
  })
})

describe('postline api — the endpoints that had no table', () => {
  /**
   * The regression guard for the migration gap. Before the pending migrations
   * ran, each of these answered 500 with "no such table" — and the same class
   * of gap reappeared later with email_suppressions, which no migration
   * created until one was written for it.
   */
  test('campaigns answers rather than failing on a missing table', async () => {
    const response = await featureTest().actingAs(await actingUser()).get('/api/postline/campaigns')

    response.assertStatus(200)
    const body = await response.json<{ ok: boolean, data: { campaigns: unknown[] } }>()
    expect(body.ok).toBe(true)
    expect(Array.isArray(body.data.campaigns)).toBe(true)
  })

  test('listening answers with monitors and mentions', async () => {
    const response = await featureTest().actingAs(await actingUser()).get('/api/postline/listening')

    response.assertStatus(200)
    const body = await response.json<{ ok: boolean, data: { monitors: unknown[], mentions: unknown[] } }>()
    expect(body.ok).toBe(true)
    expect(Array.isArray(body.data.monitors)).toBe(true)
    expect(Array.isArray(body.data.mentions)).toBe(true)
  })
})
