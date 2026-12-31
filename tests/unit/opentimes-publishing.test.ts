import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { db } from '@stacksjs/database'
import * as security from '@stacksjs/security'
import { accounts } from '../../app/Services/Social/AccountService'
import { blog } from '../../app/Services/Social/BlogService'
import { crosspost } from '../../app/Services/Social/CrosspostService'
import {
  normalizeOpenTimesSiteUrl,
  OpenTimesApiError,
  OpenTimesDriver,
  sanitizeOpenTimesRemoteUrl,
} from '../../app/Services/Social/Drivers/OpenTimesDriver'
import { openTimes } from '../../app/Services/Social/OpenTimesService'
import { readPostOptions } from '../../app/Support/Social/post-options'
import { classifyFailure } from '../../app/Support/Social/retry'
import { isSealed } from '../../app/Support/Social/token-vault'

const database = db as any
const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=', 'base64')

const TOKEN_PRIMARY = 'ot_test_valid_token_1234567890'
const TOKEN_SECOND = 'ot_test_second_pub_token_987654'

describe('OpenTimesDriver URL validation & error classification', () => {
  test('normalizes public https origins and rejects unsafe or non-https public URLs', () => {
    expect(normalizeOpenTimesSiteUrl('theopentimes.org', { allowLocal: false })).toBe('https://theopentimes.org')
    expect(normalizeOpenTimesSiteUrl('https://news.example.org/p/demo/', { allowLocal: false })).toBe('https://news.example.org')
    expect(() => normalizeOpenTimesSiteUrl('http://theopentimes.org', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://user:pass@theopentimes.org', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('http://127.0.0.1:3000', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('http://localhost:3000', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://10.0.0.1', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://169.254.169.254', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://192.168.1.10', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://[::ffff:127.0.0.1]', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://metadata.internal', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://printer.local', { allowLocal: false })).toThrow()
    expect(() => normalizeOpenTimesSiteUrl('https://sub.localhost', { allowLocal: false })).toThrow()
    expect(sanitizeOpenTimesRemoteUrl('https://169.254.169.254/latest/meta-data/', { allowLocal: false })).toBeNull()
    expect(sanitizeOpenTimesRemoteUrl('https://10.0.0.1/post', { allowLocal: false })).toBeNull()
    expect(sanitizeOpenTimesRemoteUrl('https://metadata.internal/post', { allowLocal: false })).toBeNull()
    expect(sanitizeOpenTimesRemoteUrl('https://news.example.org/p/launch', { allowLocal: false })).toBe('https://news.example.org/p/launch')
    expect(normalizeOpenTimesSiteUrl('http://127.0.0.1:4123/path', { allowLocal: true })).toBe('http://127.0.0.1:4123')
  })

  test('OpenTimesDriver routes public origins through fetchPublicUrl with redirects disabled', async () => {
    const seen: Array<{ url: string, maxRedirects?: number }> = []
    const fetchSpy = spyOn(security, 'fetchPublicUrl').mockImplementation(async (url, _init, options) => {
      seen.push({ url, maxRedirects: options?.maxRedirects })
      return Response.json({
        ok: true,
        data: {
          publication: {
            id: 1,
            name: 'Public Press',
            slug: 'public-press',
            tagline: null,
            domain: null,
            siteUrl: 'https://news.example.org',
            publicUrl: 'https://news.example.org',
            listed: true,
          },
        },
      })
    })
    try {
      const driver = new OpenTimesDriver({ allowLocal: false })
      const pub = await driver.verifyPublication({ siteUrl: 'https://news.example.org', accessToken: TOKEN_PRIMARY })
      expect(pub.slug).toBe('public-press')
      expect(seen).toEqual([{ url: 'https://news.example.org/api/v1/publication', maxRedirects: 0 }])

      fetchSpy.mockRejectedValueOnce(new security.OutboundUrlError('Redirected', 'redirects'))
      await expect(driver.verifyPublication({ siteUrl: 'https://news.example.org', accessToken: TOKEN_PRIMARY }))
        .rejects.toThrow(/redirect/i)
    }
    finally {
      fetchSpy.mockRestore()
    }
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
  test('OpenTimesDriver rejects unsafe remote URLs, paths, and delimiter-injecting slugs from a compromised server', async () => {
    const driver = new OpenTimesDriver({
      allowLocal: false,
      fetcher: (async (input: string | URL | Request) => {
        const url = String(input)
        if (url.endsWith('/api/v1/publication')) {
          return Response.json({
            ok: true,
            data: {
              publication: {
                id: 1,
                name: 'Hostile Pub',
                slug: 'bad|slug',
                tagline: null,
                domain: null,
                siteUrl: 'https://news.example.org',
                publicUrl: 'javascript:alert(1)',
                listed: true,
              },
            },
          })
        }
        if (url.endsWith('/api/v1/media')) {
          return Response.json({
            ok: true,
            data: { filename: 'x.png', url: 'javascript:alert(1)', path: '//evil.example/x.png', mimeType: 'image/png' },
          })
        }
        if (url.endsWith('/api/v1/posts')) {
          return Response.json({
            ok: true,
            data: {
              post: {
                id: 77,
                uuid: 'u-77',
                title: 'Hello',
                slug: 'hello',
                status: 'published',
                access: 'free',
                path: '//evil.example/phish',
                url: 'javascript:alert(1)',
                publishedAt: '2026-12-28 00:00:00',
              },
            },
          })
        }
        return Response.json({ ok: false, error: 'Not found' }, { status: 404 })
      }) as unknown as typeof fetch,
    })

    const creds = { siteUrl: 'https://news.example.org', accessToken: TOKEN_PRIMARY }
    await expect(driver.verifyPublication(creds)).rejects.toThrow('invalid publication slug')
    await expect(driver.uploadMedia(creds, { bytes: new Uint8Array(tinyPng), mimeType: 'image/png' }))
      .rejects.toThrow('valid image URL')

    const created = await driver.createPost(creds, { title: 'Hello', body: 'World' })
    expect(created.url).toBeNull()
    expect(created.path).toBe('/')
  })
})

describe('OpenTimesService standalone channel & BlogService lifecycle', () => {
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

        const pub = auth === `Bearer ${TOKEN_PRIMARY}`
          ? { id: 1, name: 'Kyoto Tea Journal', slug: 'kyoto-tea-journal' }
          : auth === `Bearer ${TOKEN_SECOND}`
            ? { id: 2, name: 'Osaka Coffee Dispatch', slug: 'osaka-coffee-dispatch' }
            : null

        if (!pub) {
          return Response.json({ ok: false, error: 'Invalid Open Times API token.' }, { status: 401 })
        }

        if (req.method === 'GET' && url.pathname === '/api/v1/publication') {
          recorded.push({ method: 'GET', path: url.pathname, auth, idem, body: null })
          return Response.json({
            ok: true,
            data: {
              publication: {
                ...pub,
                tagline: 'Daily notes',
                domain: null,
                siteUrl,
                publicUrl: `${siteUrl}/p/${pub.slug}`,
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
                path: `/p/${pub.slug}/${slug}`,
                url: status === 'published' ? `${siteUrl}/p/${pub.slug}/${slug}` : null,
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
                path: `/p/${pub.slug}/matcha-dispatch`,
                url: status === 'published' ? `${siteUrl}/p/${pub.slug}/matcha-dispatch` : null,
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

  test('stores sealed tokens in social_identities, supports multiple publications, and keeps Blog purely local', async () => {
    const first = await openTimes.connect({ siteUrl, accessToken: TOKEN_PRIMARY })
    expect(first.connected).toBe(true)
    expect(first.provider).toBe('opentimes')
    expect(first.publicationName).toBe('Kyoto Tea Journal')
    expect(first.publicationSlug).toBe('kyoto-tea-journal')
    expect(first.accounts).toHaveLength(1)

    // Stored token in social_identities must be sealed (never plaintext)
    const rawIdentity = await database
      .selectFrom('social_identities')
      .selectAll()
      .where('provider', '=', 'opentimes')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow()
    expect(isSealed(rawIdentity.access_token)).toBe(true)
    expect(rawIdentity.access_token).not.toContain('ot_test_valid_token')

    // Connect a second publication and verify multi-account management stays
    // stably ordered (default first, then connection order) even across a
    // newer updated_at timestamp on the second publication.
    const second = await openTimes.connect({ siteUrl, accessToken: TOKEN_SECOND })
    expect(second.accounts).toHaveLength(2)
    expect(second.accounts.map(a => a.handle)).toEqual(['Kyoto Tea Journal', 'Osaka Coffee Dispatch'])
    const firstId = second.accounts[0]!.id
    const secondId = second.accounts[1]!.id
    await database
      .updateTable('social_identities')
      .set({ updated_at: '2099-01-01 00:00:00' })
      .where('id', '=', secondId)
      .execute()
    expect((await openTimes.listAccounts()).map(a => a.handle)).toEqual(['Kyoto Tea Journal', 'Osaka Coffee Dispatch'])
    expect(await openTimes.defaultIdentityId()).toBe(firstId)

    await accounts.makeDefault(secondId)
    expect(await openTimes.defaultIdentityId()).toBe(secondId)

    await accounts.disconnect(secondId)
    const remaining = await openTimes.listAccounts()
    expect(remaining).toHaveLength(1)
    expect(remaining[0]!.handle).toBe('Kyoto Tea Journal')

    // Blog channel remains purely local even while Open Times is connected
    const blogStatus = await blog.status()
    expect(blogStatus.handle).toBe('Postline Blog')

    recorded.length = 0
    const localPostUuid = crypto.randomUUID()
    await database.insertInto('posts').values({
      uuid: localPostUuid,
      title: 'Strictly Local Entry',
      body: 'Only for the built-in Blog channel.',
      status: 'draft',
      source: 'composer',
      timezone: 'UTC',
    }).execute()
    const localPost = await database.selectFrom('posts').select(['id']).where('uuid', '=', localPostUuid).executeTakeFirstOrThrow()
    const localResult = await blog.publishToPost({ id: Number(localPost.id), body: 'Only for the built-in Blog channel.' }, { title: 'Strictly Local Entry' })
    expect(localResult.ok).toBe(true)
    expect(localResult.url?.startsWith('/blog/')).toBe(true)
    expect(recorded).toHaveLength(0)

    const localItem = (await blog.list(50)).find(entry => entry.title === 'Strictly Local Entry')!
    expect(localItem.remotePostId).toBeNull()
    await blog.remove(localItem.id)
  })

  test('publishes via standalone opentimes channel with media & typography, then edits, unpublishes, republishes, and deletes', async () => {
    await openTimes.connect({ siteUrl, accessToken: TOKEN_PRIMARY })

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

    const published = await openTimes.publishToPost(
      { id: Number(postRow.id), body: '{font:serif}First harvest notes.{/font}\n\n{size:24}Tasting Notes{/size}' },
      {
        title: 'Matcha Dispatch',
        media: [{ bytes: new Uint8Array(tinyPng), mimeType: 'image/png', altText: 'Whisked matcha' }],
        options: { blog: { access: 'paid', tags: ['matcha', 'kyoto'], sendNewsletter: false } },
      },
    )

    expect(published.ok).toBe(true)
    expect(published.provider).toBe('opentimes')
    expect(published.url).toContain(`${siteUrl}/p/kyoto-tea-journal/`)

    // Verify media upload happened and remote URL was embedded with typography preserved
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

    // post_targets recorded under provider='opentimes'
    const targetRow = await database
      .selectFrom('post_targets')
      .selectAll()
      .where('id', '=', published.targetId)
      .executeTakeFirstOrThrow()
    expect(targetRow.provider).toBe('opentimes')
    expect(targetRow.status).toBe('published')

    // Appears in Writing list with remote metadata and no local markdown file
    const list = await blog.list(50)
    const item = list.find(entry => entry.title === 'Matcha Dispatch')!
    expect(item).toBeDefined()
    expect(item.remoteProvider).toBe('opentimes')
    expect(item.remotePostId).toBeTruthy()
    expect(item.url).toBe(item.remoteUrl)
    expect(item.localUrl).toBeNull()
    expect(existsSync(join(process.env.POSTLINE_BLOG_DIR!, `${item.slug}.md`))).toBe(false)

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

  test('crossposting to both blog and opentimes merges into one Writing entry with local and remote URLs', async () => {
    await openTimes.connect({ siteUrl, accessToken: TOKEN_PRIMARY })

    const outcome = await crosspost.publish(
      'Crossposted long-form essay.',
      ['blog', 'opentimes'],
      { title: 'Dual Channel Essay' },
    )

    expect(outcome.results).toHaveLength(2)
    expect(outcome.results.every(r => r.ok)).toBe(true)

    const matching = (await blog.list(50)).filter(entry => entry.title === 'Dual Channel Essay')
    expect(matching).toHaveLength(1)
    expect(matching[0]!.localUrl?.startsWith('/blog/')).toBe(true)
    expect(matching[0]!.remoteProvider).toBe('opentimes')
    expect(matching[0]!.remoteUrl).toContain(`${siteUrl}/p/kyoto-tea-journal/`)

    await blog.remove(matching[0]!.id)
  })

  test('syncs an existing local-only Blog post to The Open Times once connected', async () => {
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

    await openTimes.connect({ siteUrl, accessToken: TOKEN_PRIMARY })
    const synced = await blog.syncToOpenTimes(localItem.id)
    expect(synced.remoteProvider).toBe('opentimes')
    expect(synced.remotePostId).toBeTruthy()
    expect(synced.remotePublicationName).toBe('Kyoto Tea Journal')
    expect(synced.url).toContain(`${siteUrl}/p/kyoto-tea-journal/`)

    await blog.remove(localItem.id)
  })

  test('syncs a local Blog post to a specifically chosen Open Times publication and exposes publication names in list()', async () => {
    const first = await openTimes.connect({ siteUrl, accessToken: TOKEN_PRIMARY })
    const second = await openTimes.connect({ siteUrl, accessToken: TOKEN_SECOND })
    const secondId = second.accounts.find(account => account.handle === 'Osaka Coffee Dispatch')!.id
    expect(first.id).not.toBe(secondId)

    const postUuid = crypto.randomUUID()
    await database.insertInto('posts').values({
      uuid: postUuid,
      title: 'Osaka Pour-Over Notes',
      body: 'Targeted to the second Open Times publication.',
      status: 'draft',
      source: 'composer',
      timezone: 'UTC',
    }).execute()
    const postRow = await database.selectFrom('posts').select(['id']).where('uuid', '=', postUuid).executeTakeFirstOrThrow()

    await blog.publishToPost({ id: Number(postRow.id), body: 'Targeted to the second Open Times publication.' }, { title: 'Osaka Pour-Over Notes' })
    const localItem = (await blog.list(50)).find(entry => entry.title === 'Osaka Pour-Over Notes')!

    const synced = await blog.syncToOpenTimes(localItem.id, secondId)
    expect(synced.remoteConnectionId).toBe(secondId)
    expect(synced.remotePublicationName).toBe('Osaka Coffee Dispatch')
    expect(synced.url).toContain(`${siteUrl}/p/osaka-coffee-dispatch/`)

    const listed = (await blog.list(50)).find(entry => entry.id === localItem.id)!
    expect(listed.remoteConnectionId).toBe(secondId)
    expect(listed.remotePublicationName).toBe('Osaka Coffee Dispatch')

    await blog.remove(localItem.id)
  })

  test('classifies transient Open Times errors and marks identity expired on 401', async () => {
    await openTimes.connect({ siteUrl, accessToken: TOKEN_PRIMARY })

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
    const failed = await openTimes.publishToPost({ id: Number(postRow.id), body: 'Retry me cleanly.' }, { title: 'Transient Outage' })
    expect(failed.ok).toBe(false)
    expect(failed.retry?.kind).toBe('transient')

    // 401 marks identity expired so Channels prompts reconnect
    nextStatus = 401
    const unauth = await openTimes.publishToPost({ id: Number(postRow.id), body: 'Retry me cleanly.' }, { title: 'Transient Outage' })
    expect(unauth.ok).toBe(false)
    expect(unauth.retry?.kind).toBe('permanent')
    const afterStatus = await openTimes.status()
    expect(afterStatus.connected).toBe(false)
    expect(afterStatus.authStatus).toBe('expired')
  })
})
