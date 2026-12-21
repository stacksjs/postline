import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { blog } from '../../app/Services/Social/BlogService'
import {
  normalizeOpenTimesSiteUrl,
  OpenTimesApiError,
  OpenTimesDriver,
} from '../../app/Services/Social/Drivers/OpenTimesDriver'
import { openTimes } from '../../app/Services/Social/OpenTimesService'
import { readPostOptions } from '../../app/Support/Social/post-options'
import { classifyFailure } from '../../app/Support/Social/retry'
import { isSealed } from '../../app/Support/Social/token-vault'

const database = db as any
const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=', 'base64')

describe('OpenTimesDriver URL validation & error classification', () => {
  test('normalizes public https origins and rejects unsafe or non-https public URLs', () => {
    expect(normalizeOpenTimesSiteUrl('theopentimes.org', { allowLocal: false })).toBe('https://theopentimes.org')
    expect(normalizeOpenTimesSiteUrl('https://news.example.org/p/demo/', { allowLocal: false })).toBe('https://news.example.org')
    expect(() => normalizeOpenTimesSiteUrl('http://theopentimes.org', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://user:pass@theopentimes.org', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('http://127.0.0.1:3000', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('http://localhost:3000', { allowLocal: false })).toThrow()
    expect(normalizeOpenTimesSiteUrl('http://127.0.0.1:4123/path', { allowLocal: true })).toBe('http://127.0.0.1:4123')
  })

  test('OpenTimesApiError integrates with Postline retry classification', () => {
    expect(classifyFailure(new OpenTimesApiError('rate limited', 429, '120'))).toEqual({ kind: 'rate-limited', afterSeconds: 120 })
    expect(classifyFailure(new OpenTimesApiError('server error', 503))).toEqual({ kind: 'transient' })
    expect(classifyFailure(new OpenTimesApiError('revoked', 401))).toEqual({ kind: 'permanent' })
    expect(classifyFailure(new OpenTimesApiError('bad input', 422))).toEqual({ kind: 'permanent' })
  })

  test('readPostOptions parses blog audience, tags, and opt-in newsletter toggle', () => {
    const webOnly = readPostOptions(key => ({ blog_access: 'free', blog_tags: 'matcha, tea' } as Record<string, unknown>)[key])
    expect(webOnly.ok).toBe(true)
    if (webOnly.ok) {
      expect(webOnly.options?.blog).toEqual({ tags: ['matcha', 'tea'] })
    }

    const paidNewsletter = readPostOptions(key => ({
      blog_access: 'paid',
      blog_tags: '["kyoto","harvest"]',
      blog_send_newsletter: '1',
    } as Record<string, unknown>)[key])
    expect(paidNewsletter.ok).toBe(true)
    if (paidNewsletter.ok) {
      expect(paidNewsletter.options?.blog).toEqual({
        access: 'paid',
        tags: ['kyoto', 'harvest'],
        sendNewsletter: true,
      })
    }
  })
})

describe('OpenTimesService & BlogService remote publishing lifecycle', () => {
  const recorded: Array<{ method: string, path: string, auth: string | null, idem: string | null, body: any }> = []
  let nextStatus: number | null = null
  let nextPostId = 500
  let server: ReturnType<typeof Bun.serve>
  let siteUrl: string

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const url = new URL(req.url)
        const auth = req.headers.get('authorization')
        const idem = req.headers.get('idempotency-key')

        if (nextStatus) {
          const status = nextStatus
          nextStatus = null
          return Response.json({ ok: false, error: `Simulated ${status}` }, { status })
        }

        if (auth !== 'Bearer ot_test_valid_token_1234567890') {
          return Response.json({ ok: false, error: 'Invalid Open Times API token.' }, { status: 401 })
        }

        if (req.method === 'GET' && url.pathname === '/api/v1/publication') {
          recorded.push({ method: 'GET', path: url.pathname, auth, idem, body: null })
          return Response.json({
            ok: true,
            data: {
              publication: {
                id: 1,
                name: 'Kyoto Tea Journal',
                slug: 'kyoto-tea-journal',
                tagline: 'Daily tea notes',
                domain: null,
                siteUrl,
                publicUrl: `${siteUrl}/p/kyoto-tea-journal`,
                listed: true,
              },
            },
          })
        }

        if (req.method === 'POST' && url.pathname === '/api/v1/media') {
          const form = await req.formData()
          const file = form.get('file') as File | null
          recorded.push({ method: 'POST', path: url.pathname, auth, idem, body: { name: file?.name, size: file?.size } })
          const filename = `pub-test-${Date.now()}.png`
          return Response.json({
            ok: true,
            data: {
              filename,
              path: `/api/ot/media?file=${filename}`,
              url: `${siteUrl}/api/ot/media?file=${filename}`,
              mimeType: 'image/png',
            },
          }, { status: 201 })
        }

        if (req.method === 'POST' && url.pathname === '/api/v1/posts') {
          const body = await req.json() as any
          recorded.push({ method: 'POST', path: url.pathname, auth, idem, body })
          const id = ++nextPostId
          const slug = String(body.slug || 'post')
          const status = body.status === 'draft' ? 'draft' : 'published'
          return Response.json({
            ok: true,
            data: {
              post: {
                id,
                uuid: crypto.randomUUID(),
                title: body.title,
                slug,
                status,
                access: body.access === 'paid' ? 'paid' : 'free',
                path: `/p/kyoto-tea-journal/${slug}`,
                url: status === 'published' ? `${siteUrl}/p/kyoto-tea-journal/${slug}` : null,
                publishedAt: status === 'published' ? '2026-12-18 12:00:00' : null,
              },
            },
          }, { status: 201 })
        }

        if (req.method === 'PATCH' && url.pathname.startsWith('/api/v1/posts/')) {
          const id = Number(url.pathname.split('/').pop())
          const body = await req.json() as any
          recorded.push({ method: 'PATCH', path: url.pathname, auth, idem, body })
          const status = body.status || 'published'
          return Response.json({
            ok: true,
            data: {
              post: {
                id,
                uuid: crypto.randomUUID(),
                title: body.title || 'Updated',
                slug: 'matcha-dispatch',
                status,
                access: body.access || 'free',
                path: '/p/kyoto-tea-journal/matcha-dispatch',
                url: status === 'published' ? `${siteUrl}/p/kyoto-tea-journal/matcha-dispatch` : null,
                publishedAt: '2026-12-18 12:00:00',
              },
            },
          })
        }

        if (req.method === 'DELETE' && url.pathname.startsWith('/api/v1/posts/')) {
          recorded.push({ method: 'DELETE', path: url.pathname, auth, idem, body: null })
          return Response.json({ ok: true, data: { deleted: true } })
        }

        return Response.json({ ok: false, error: 'Not found' }, { status: 404 })
      },
    })
    siteUrl = `http://127.0.0.1:${server.port}`
    openTimes.driver = new OpenTimesDriver({ allowLocal: true })
  })

  afterEach(async () => {
    recorded.length = 0
    nextStatus = null
    await openTimes.disconnect()
  })

  afterAll(() => {
    server.stop(true)
    openTimes.driver = new OpenTimesDriver()
  })

  test('connects securely with sealed token, publishes with media rewrite, edits, unpublishes, republishes, and deletes', async () => {
    const connected = await openTimes.connect({ siteUrl, accessToken: 'ot_test_valid_token_1234567890' })
    expect(connected.connected).toBe(true)
    expect(connected.publicationName).toBe('Kyoto Tea Journal')
    expect(connected.publicationSlug).toBe('kyoto-tea-journal')

    // Stored token in SQLite must be sealed (never plaintext)
    const rawConn = await database.selectFrom('opentimes_connections').selectAll().orderBy('id', 'desc').limit(1).executeTakeFirstOrThrow()
    expect(isSealed(rawConn.access_token)).toBe(true)
    expect(rawConn.access_token).not.toContain('ot_test_valid_token')

    // Blog status reflects connected Open Times publication
    const blogStatus = await blog.status()
    expect(blogStatus.handle).toBe('Kyoto Tea Journal')
    expect(blogStatus.openTimes.connected).toBe(true)

    // Create post row and publish to Blog (which publishes to Open Times)
    const postUuid = crypto.randomUUID()
    await database.insertInto('posts').values({
      uuid: postUuid,
      title: 'Matcha Dispatch',
      body: '{font:serif}First harvest notes.{/font}\n\n{size:24}Tasting Notes{/size}',
      status: 'draft',
      source: 'composer',
      timezone: 'UTC',
    }).execute()
    const postRow = await database.selectFrom('posts').select(['id']).where('uuid', '=', postUuid).executeTakeFirstOrThrow()

    const published = await blog.publishToPost(
      { id: Number(postRow.id), body: '{font:serif}First harvest notes.{/font}\n\n{size:24}Tasting Notes{/size}' },
      {
        title: 'Matcha Dispatch',
        media: [{ bytes: new Uint8Array(tinyPng), mimeType: 'image/png', altText: 'Whisked matcha' }],
        options: { blog: { access: 'paid', tags: ['matcha', 'kyoto'], sendNewsletter: false } },
      },
    )

    expect(published.ok).toBe(true)
    expect(published.url).toContain(`${siteUrl}/p/kyoto-tea-journal/`)

    // Verify media upload happened and local URL was rewritten to remote URL
    const mediaCall = recorded.find(call => call.method === 'POST' && call.path === '/api/v1/media')
    expect(mediaCall).toBeDefined()
    const createCall = recorded.find(call => call.method === 'POST' && call.path === '/api/v1/posts')
    expect(createCall).toBeDefined()
    expect(createCall?.idem).toBeTruthy()
    expect(createCall?.body.body).not.toContain('/api/postline/blog/media')
    expect(createCall?.body.body).toContain('/api/ot/media?file=pub-test-')
    expect(createCall?.body.body).toContain('{font:serif}')
    expect(createCall?.body.body).toContain('{size:24}')
    expect(createCall?.body.access).toBe('paid')
    expect(createCall?.body.tags).toEqual(['matcha', 'kyoto'])
    expect(createCall?.body.sendNewsletter).toBe(false)

    // Local blog_posts row stores remote metadata
    const list = await blog.list(50)
    const item = list.find(entry => entry.title === 'Matcha Dispatch')!
    expect(item).toBeDefined()
    expect(item.remoteProvider).toBe('opentimes')
    expect(item.remotePostId).toBeTruthy()
    expect(item.url).toBe(item.remoteUrl)

    // Edit propagates PATCH
    const updated = await blog.update(item.id, { title: 'Matcha Dispatch Revised', body: 'Updated tasting notes.' })
    expect(updated.title).toBe('Matcha Dispatch Revised')
    expect(recorded.some(call => call.method === 'PATCH' && call.path === `/api/v1/posts/${item.remotePostId}` && call.body.title === 'Matcha Dispatch Revised')).toBe(true)

    // Unpublish propagates status: draft
    const down = await blog.unpublish(item.id)
    expect(down.status).toBe('draft')
    expect(down.url).toBeNull()
    expect(recorded.some(call => call.method === 'PATCH' && call.body.status === 'draft')).toBe(true)

    // Republish propagates status: published
    const back = await blog.republish(item.id)
    expect(back.status).toBe('published')
    expect(back.url).toContain(`${siteUrl}/p/kyoto-tea-journal/`)
    expect(recorded.some(call => call.method === 'PATCH' && call.body.status === 'published')).toBe(true)

    // Delete propagates DELETE
    await blog.remove(item.id)
    expect(recorded.some(call => call.method === 'DELETE' && call.path === `/api/v1/posts/${item.remotePostId}`)).toBe(true)
  })

  test('falls back to local-only when disconnected and syncs existing local post once connected', async () => {
    const postUuid = crypto.randomUUID()
    await database.insertInto('posts').values({
      uuid: postUuid,
      title: 'Local Draft First',
      body: 'Written offline before connecting Open Times.',
      status: 'draft',
      source: 'composer',
      timezone: 'UTC',
    }).execute()
    const postRow = await database.selectFrom('posts').select(['id']).where('uuid', '=', postUuid).executeTakeFirstOrThrow()

    const localPub = await blog.publishToPost({ id: Number(postRow.id), body: 'Written offline before connecting Open Times.' }, { title: 'Local Draft First' })
    expect(localPub.ok).toBe(true)
    expect(localPub.url?.startsWith('/blog/')).toBe(true)

    const localItem = (await blog.list(50)).find(entry => entry.title === 'Local Draft First')!
    expect(localItem.remotePostId).toBeNull()

    await openTimes.connect({ siteUrl, accessToken: 'ot_test_valid_token_1234567890' })
    const synced = await blog.syncToOpenTimes(localItem.id)
    expect(synced.remoteProvider).toBe('opentimes')
    expect(synced.remotePostId).toBeTruthy()
    expect(synced.url).toContain(`${siteUrl}/p/kyoto-tea-journal/`)

    await blog.remove(localItem.id)
  })

  test('rolls back local file on transient Open Times error and marks connection expired on 401', async () => {
    await openTimes.connect({ siteUrl, accessToken: 'ot_test_valid_token_1234567890' })

    const postUuid = crypto.randomUUID()
    await database.insertInto('posts').values({
      uuid: postUuid,
      title: 'Transient Outage',
      body: 'Retry me cleanly.',
      status: 'draft',
      source: 'composer',
      timezone: 'UTC',
    }).execute()
    const postRow = await database.selectFrom('posts').select(['id']).where('uuid', '=', postUuid).executeTakeFirstOrThrow()

    nextStatus = 503
    const failed = await blog.publishToPost({ id: Number(postRow.id), body: 'Retry me cleanly.' }, { title: 'Transient Outage' })
    expect(failed.ok).toBe(false)
    expect(failed.retry?.kind).toBe('transient')
    expect(existsSync(join(process.env.POSTLINE_BLOG_DIR!, 'transient-outage.md'))).toBe(false)

    // 401 marks connection expired so Channels prompts reconnect
    nextStatus = 401
    const unauth = await blog.publishToPost({ id: Number(postRow.id), body: 'Retry me cleanly.' }, { title: 'Transient Outage' })
    expect(unauth.ok).toBe(false)
    expect(unauth.retry?.kind).toBe('permanent')
    const afterStatus = await openTimes.status()
    expect(afterStatus.connected).toBe(false)
    expect(afterStatus.authStatus).toBe('expired')
  })
})
