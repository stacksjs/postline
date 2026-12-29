import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { Buffer } from 'node:buffer'
import { db } from '@stacksjs/database'
import * as security from '@stacksjs/security'
import { networkApps } from '../../app/Services/NetworkAppService'
import {
  normalizeRedditSubreddit,
  REDDIT_CHARACTER_LIMIT,
  REDDIT_TITLE_LIMIT,
  RedditApiError,
  RedditDriver,
  redditFullname,
} from '../../app/Services/Social/Drivers/RedditDriver'
import { RedditService } from '../../app/Services/Social/RedditService'
import { explainNetworkError } from '../../app/Support/Social/network-errors'
import { readPostOptions } from '../../app/Support/Social/post-options'
import { classifyFailure } from '../../app/Support/Social/retry'
import { isSealed } from '../../app/Support/Social/token-vault'
import { readNetworkOptions, restoreNetworkOptions } from '../../resources/assets/scripts/composer-network-options'
import { composerPreviewCards } from '../../resources/assets/scripts/composer-previews'

const database = db as any
const tinyPng = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=', 'base64'))

describe('RedditDriver validation, errors, and post options', () => {
  test('normalizes subreddit names, user profiles, and post fullnames', () => {
    expect(normalizeRedditSubreddit('r/typescript')).toBe('typescript')
    expect(normalizeRedditSubreddit('/r/WebDev')).toBe('WebDev')
    expect(normalizeRedditSubreddit('programming')).toBe('programming')
    expect(normalizeRedditSubreddit('u/alice_dev')).toBe('u_alice_dev')
    expect(normalizeRedditSubreddit('u_alice_dev')).toBe('u_alice_dev')
    expect(normalizeRedditSubreddit('')).toBe('')
    expect(() => normalizeRedditSubreddit('r/bad name')).toThrow()
    expect(() => normalizeRedditSubreddit('r/../secret')).toThrow()
    expect(() => normalizeRedditSubreddit('a')).toThrow()

    expect(redditFullname('abc123')).toBe('t3_abc123')
    expect(redditFullname('t3_abc123')).toBe('t3_abc123')
    expect(redditFullname('https://www.reddit.com/r/typescript/comments/xyz99/hello/')).toBe('t3_xyz99')
  })

  test('RedditApiError integrates with retry classification and user-facing explanations', () => {
    expect(classifyFailure(new RedditApiError('rate limited', 429, { retryAfter: '90', code: 'RATELIMIT' }))).toEqual({
      kind: 'rate-limited',
      afterSeconds: 90,
    })
    expect(classifyFailure(new RedditApiError('down', 503))).toEqual({ kind: 'transient' })
    expect(classifyFailure(new RedditApiError('expired', 401))).toEqual({ kind: 'permanent' })
    expect(explainNetworkError('reddit', new RedditApiError('expired', 401)).kind).toBe('expired')
  })

  test('readPostOptions parses and validates Reddit options', () => {
    const valid = readPostOptions(key => ({
      reddit_subreddit: 'r/typescript',
      reddit_kind: 'link',
      reddit_url: 'https://stacksjs.org/postline',
      reddit_flair_id: 'flair-1',
      reddit_flair_text: 'Showcase',
      reddit_nsfw: '1',
      reddit_spoiler: true,
    } as Record<string, unknown>)[key])
    expect(valid.ok).toBe(true)
    if (valid.ok) {
      expect(valid.options?.reddit).toEqual({
        subreddit: 'typescript',
        kind: 'link',
        url: 'https://stacksjs.org/postline',
        flairId: 'flair-1',
        flairText: 'Showcase',
        nsfw: true,
        spoiler: true,
      })
    }

    const badSub = readPostOptions(key => ({ reddit_subreddit: 'r/not valid!' } as Record<string, unknown>)[key])
    expect(badSub.ok).toBe(false)

    const missingLink = readPostOptions(key => ({ reddit_kind: 'link' } as Record<string, unknown>)[key])
    expect(missingLink.ok).toBe(false)

    const badUrl = readPostOptions(key => ({ reddit_kind: 'link', reddit_url: 'javascript:alert(1)' } as Record<string, unknown>)[key])
    expect(badUrl.ok).toBe(false)
  })

  test('composer network options and preview cards round-trip Reddit settings', () => {
    const defaults = {
      pollChoices: '',
      pollMinutes: '1440',
      pollMultiple: false,
      pollHideTotals: false,
      mastodonQuote: '',
      blueskyQuote: '',
      blueskyLabels: '',
      blogAccess: 'free' as const,
      blogTags: '',
      blogSendNewsletter: false,
      redditSubreddit: '',
      redditKind: 'self' as const,
      redditUrl: '',
      redditFlairId: '',
      redditFlairText: '',
      redditNsfw: false,
      redditSpoiler: false,
    }
    const fields = restoreNetworkOptions({
      reddit: {
        subreddit: 'programming',
        kind: 'link',
        url: 'https://example.org/launch',
        flairId: 'fl-9',
        flairText: 'Release',
        nsfw: false,
        spoiler: true,
      },
    }, defaults)
    expect(fields.redditSubreddit).toBe('programming')
    expect(fields.redditKind).toBe('link')
    expect(fields.redditSpoiler).toBe(true)

    const serialized = readNetworkOptions(fields, { mastodon: false, bluesky: false, blog: false, reddit: true })
    expect(serialized.reddit_subreddit).toBe('programming')
    expect(serialized.reddit_kind).toBe('link')
    expect(serialized.reddit_url).toBe('https://example.org/launch')
    expect(serialized.reddit_flair_id).toBe('fl-9')
    expect(serialized.reddit_flair_text).toBe('Release')
    expect(serialized.reddit_spoiler).toBe('1')

    const cards = composerPreviewCards({
      networks: [{
        key: 'reddit:1',
        provider: 'reddit',
        connected: true,
        canPublish: true,
        handle: 'matcha_dev',
        displayName: 'Matcha Dev',
        characterLimit: REDDIT_CHARACTER_LIMIT,
        authStatus: 'connected',
        account: null,
        multi: false,
      }],
      segments: [{ id: 1, text: 'Hello Reddit!', preview: null }],
      variants: {},
      images: [],
      title: 'Shipping Postline Reddit support',
      spoiler: '',
      blogHtml: new Map(),
      reddit: { subreddit: 'r/programming', kind: 'link', url: 'https://example.org/launch', flairText: 'Release', spoiler: true },
    })
    expect(cards[0]).toMatchObject({
      provider: 'reddit',
      layout: 'reddit',
      redditTarget: 'r/programming',
      redditFlair: 'Release',
      redditLink: 'https://example.org/launch',
      redditSpoiler: true,
      handle: 'u/matcha_dev',
      chained: false,
    })
    expect(cards[0]?.posts[0]?.title).toBe('Shipping Postline Reddit support')
  })
})

describe('RedditDriver HTTP protocol', () => {
  test('builds OAuth URL, exchanges/refreshes with Basic auth, and resolves account', async () => {
    const calls: Array<{ url: string, auth: string | null, ua: string | null, body: string }> = []
    const driver = new RedditDriver({
      userAgent: 'desktop:org.stacksjs.postline:test (by /u/tester)',
      fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const headers = new Headers(init?.headers)
        calls.push({ url, auth: headers.get('authorization'), ua: headers.get('user-agent'), body: String(init?.body ?? '') })

        if (url.endsWith('/api/v1/access_token')) {
          return Response.json({ access_token: 'rd_access_1', refresh_token: 'rd_refresh_1', expires_in: 3600, scope: 'identity submit' })
        }
        if (url.endsWith('/api/v1/me')) {
          return Response.json({ id: 'u99', name: 'matcha_dev', subreddit: { title: 'Matcha Dev' } })
        }
        return new Response('Not found', { status: 404 })
      }) as unknown as typeof fetch,
    })

    const authUrl = new URL(driver.getAuthUrl({
      clientId: 'pub-client',
      redirectUrl: 'https://postline.localhost/api/postline/reddit/callback',
      scopes: ['identity', 'submit'],
      state: 'st-123',
    }))
    expect(authUrl.origin + authUrl.pathname).toBe('https://www.reddit.com/api/v1/authorize')
    expect(authUrl.searchParams.get('duration')).toBe('permanent')
    expect(authUrl.searchParams.get('scope')).toBe('identity submit')

    const token = await driver.exchangeCode({
      clientId: 'pub-client',
      clientSecret: '',
      redirectUrl: 'https://postline.localhost/api/postline/reddit/callback',
      code: 'auth-code',
    })
    expect(token).toMatchObject({ accessToken: 'rd_access_1', refreshToken: 'rd_refresh_1', expiresIn: 3600 })
    expect(calls[0]?.auth).toBe(`Basic ${Buffer.from('pub-client:').toString('base64')}`)
    expect(calls[0]?.ua).toBe('desktop:org.stacksjs.postline:test (by /u/tester)')

    const account = await driver.resolveAccount(token.accessToken)
    expect(account).toEqual({ id: 'u99', username: 'matcha_dev', displayName: 'Matcha Dev' })
  })

  test('publishes self, link, and 3-step native image posts, and handles Reddit JSON errors', async () => {
    const requests: Array<{ url: string, body: string }> = []
    let mode: 'ok' | 'flair-required' | 'ratelimit' = 'ok'

    const driver = new RedditDriver({
      fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const body = typeof init?.body === 'string' ? init.body : '[form-data]'
        requests.push({ url, body })

        if (url.endsWith('/api/media/asset.json')) {
          return Response.json({
            args: {
              action: '//reddit-uploaded-media.s3-accelerate.amazonaws.com',
              fields: [{ name: 'key', value: 'uploads/asset99.png' }],
            },
            asset: { asset_id: 'asset99' },
          })
        }
        if (url.startsWith('https://reddit-uploaded-media.s3-accelerate.amazonaws.com')) {
          return new Response('', { status: 201 })
        }
        if (url.endsWith('/api/submit')) {
          if (mode === 'flair-required') {
            return Response.json({ json: { errors: [['FLAIR_REQUIRED', 'Your post must contain post flair']] } })
          }
          if (mode === 'ratelimit') {
            return Response.json(
              { json: { errors: [['RATELIMIT', 'Looks like you have been doing that a lot.']] } },
              { headers: { 'retry-after': '45' } },
            )
          }
          return Response.json({
            json: {
              errors: [],
              data: { id: 'abc77', name: 't3_abc77', url: 'https://www.reddit.com/r/typescript/comments/abc77/hello/' },
            },
          })
        }
        return new Response('Not found', { status: 404 })
      }) as unknown as typeof fetch,
    })

    const selfPost = await driver.publish(
      { handle: 'matcha_dev', accessToken: 'tok-1' },
      {
        title: 'A'.repeat(320),
        text: '{font:serif}Body **markdown**{/font}',
      },
    )
    expect(selfPost).toEqual({
      provider: 'reddit',
      uri: 't3_abc77',
      cid: 'abc77',
      url: 'https://www.reddit.com/r/typescript/comments/abc77/hello/',
    })
    const selfParams = new URLSearchParams(requests[0]!.body)
    expect(selfParams.get('sr')).toBe('u_matcha_dev')
    expect(selfParams.get('kind')).toBe('self')
    expect(selfParams.get('title')?.length).toBe(REDDIT_TITLE_LIMIT)
    expect(selfParams.get('text')).toBe('Body **markdown**')

    await driver.publish(
      { handle: 'matcha_dev', accessToken: 'tok-1' },
      {
        title: 'Check this link',
        text: 'Ignored for link body',
        reddit: { subreddit: 'r/typescript', kind: 'link', url: 'https://stacksjs.org', flairId: 'f1', nsfw: true, spoiler: true },
      },
    )
    const linkParams = new URLSearchParams(requests[1]!.body)
    expect(linkParams.get('sr')).toBe('typescript')
    expect(linkParams.get('kind')).toBe('link')
    expect(linkParams.get('url')).toBe('https://stacksjs.org')
    expect(linkParams.get('flair_id')).toBe('f1')
    expect(linkParams.get('nsfw')).toBe('true')
    expect(linkParams.get('spoiler')).toBe('true')

    await driver.publish(
      { handle: 'matcha_dev', accessToken: 'tok-1' },
      {
        title: 'Photo post',
        text: 'Caption',
        media: [{ bytes: tinyPng, mimeType: 'image/png' }],
        reddit: { subreddit: 'pics' },
      },
    )
    const imageSubmitParams = new URLSearchParams(requests[requests.length - 1]!.body)
    expect(imageSubmitParams.get('kind')).toBe('image')
    expect(imageSubmitParams.get('url')).toBe('https://i.redd.it/asset99.png')

    mode = 'flair-required'
    await expect(driver.publish({ handle: 'matcha_dev', accessToken: 'tok-1' }, { title: 'Hi', text: 'Body', reddit: { subreddit: 'pics' } }))
      .rejects.toThrow('requires a post flair')

    mode = 'ratelimit'
    try {
      await driver.publish({ handle: 'matcha_dev', accessToken: 'tok-1' }, { title: 'Hi', text: 'Body', reddit: { subreddit: 'pics' } })
      throw new Error('Expected rate limit error')
    }
    catch (error) {
      expect(error).toBeInstanceOf(RedditApiError)
      expect((error as RedditApiError).status).toBe(429)
      expect((error as RedditApiError).retryAfter).toBe('45')
    }
  })

  test('uploadImage rejects private or internal media lease URLs and pins public uploads via fetchPublicUrl', async () => {
    for (const badAction of ['https://169.254.169.254/upload', 'https://10.0.0.1/upload', 'https://metadata.internal/upload']) {
      let uploadCalled = false
      const driver = new RedditDriver({
        fetcher: (async (input: string | URL | Request) => {
          const url = String(input)
          if (url.endsWith('/api/media/asset.json')) {
            return Response.json({
              args: { action: badAction, fields: [{ name: 'key', value: 'uploads/a.png' }] },
              asset: { asset_id: 'asset1' },
            })
          }
          uploadCalled = true
          return new Response('', { status: 201 })
        }) as unknown as typeof fetch,
      })
      await expect(driver.uploadImage('tok-1', { bytes: tinyPng, mimeType: 'image/png' }))
        .rejects.toThrow('unsafe media upload URL')
      expect(uploadCalled).toBe(false)
    }

    const realFetch = globalThis.fetch
    const publicCalls: Array<{ url: string, maxRedirects?: number }> = []
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/api/media/asset.json')) {
        return Response.json({
          args: { action: '//reddit-uploaded-media.s3-accelerate.amazonaws.com', fields: [{ name: 'key', value: 'uploads/a.png' }] },
          asset: { asset_id: 'asset2' },
        })
      }
      throw new Error(`Unexpected raw fetch to ${url}`)
    }) as unknown as typeof fetch
    const publicSpy = spyOn(security, 'fetchPublicUrl').mockImplementation(async (url, _init, options) => {
      publicCalls.push({ url, maxRedirects: options?.maxRedirects })
      return new Response('', { status: 201 })
    })
    try {
      const driver = new RedditDriver()
      const uploaded = await driver.uploadImage('tok-1', { bytes: tinyPng, mimeType: 'image/png' })
      expect(uploaded.url).toBe('https://i.redd.it/asset2.png')
      expect(publicCalls).toEqual([{ url: 'https://reddit-uploaded-media.s3-accelerate.amazonaws.com/', maxRedirects: 0 }])
    }
    finally {
      publicSpy.mockRestore()
      globalThis.fetch = realFetch
    }
  })

  test('lists subreddits, flairs, authored posts, metrics, and deletes posts', async () => {
    const deleted: string[] = []
    const driver = new RedditDriver({
      fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/subreddits/mine/subscriber')) {
          return Response.json({
            data: {
              children: [
                { data: { display_name: 'typescript', title: 'TypeScript', subscribers: 100000, subreddit_type: 'public' } },
                { data: { display_name: 'u_matcha_dev', title: 'Profile', subreddit_type: 'user' } },
                { data: { display_name: 'bunjs', title: 'Bun', subscribers: 25000, subreddit_type: 'public' } },
              ],
            },
          })
        }
        if (url.includes('/r/typescript/api/link_flair_v2')) {
          return Response.json([{ id: 'fl-1', text: 'Showcase' }, { id: 'fl-2', text: 'Question' }])
        }
        if (url.includes('/r/private_sub/api/link_flair_v2')) {
          return Response.json({ message: 'Forbidden' }, { status: 403 })
        }
        if (url.includes('/user/matcha_dev/submitted')) {
          return Response.json({
            data: {
              after: 't3_next',
              children: [{ data: { name: 't3_abc1', id: 'abc1', title: 'First', selftext: 'Hello', permalink: '/r/bunjs/comments/abc1/first/', created_utc: 1700000000 } }],
            },
          })
        }
        if (url.includes('/api/info')) {
          return Response.json({
            data: {
              children: [{ data: { name: 't3_abc1', score: 42, num_comments: 9, num_crossposts: 3 } }],
            },
          })
        }
        if (url.endsWith('/api/del')) {
          const body = new URLSearchParams(String(init?.body ?? ''))
          deleted.push(body.get('id') || '')
          return Response.json({})
        }
        return new Response('Not found', { status: 404 })
      }) as unknown as typeof fetch,
    })

    const subs = await driver.listSubreddits('tok')
    expect(subs.map(s => s.name)).toEqual(['bunjs', 'typescript'])

    expect(await driver.listFlairs('tok', 'r/typescript')).toEqual([
      { id: 'fl-1', text: 'Showcase' },
      { id: 'fl-2', text: 'Question' },
    ])
    expect(await driver.listFlairs('tok', 'private_sub')).toEqual([])

    const page = await driver.listAuthoredPosts({ handle: 'matcha_dev', accessToken: 'tok' })
    expect(page.cursor).toBe('t3_next')
    expect(page.posts).toEqual([{
      uri: 't3_abc1',
      cid: 'abc1',
      text: 'First\n\nHello',
      postedAt: new Date(1700000000 * 1000).toISOString(),
      url: 'https://www.reddit.com/r/bunjs/comments/abc1/first/',
    }])

    expect(await driver.metrics({ handle: 'matcha_dev', accessToken: 'tok' }, ['t3_abc1'])).toEqual([
      { uri: 't3_abc1', likes: 42, replies: 9, reposts: 3 },
    ])

    await driver.deletePost({ handle: 'matcha_dev', accessToken: 'tok' }, { uri: 'abc1' })
    expect(deleted).toEqual(['t3_abc1'])
  })

  test('enforces redirect: error, rejects unsafe upload leases and URLs, and sanitizes remote errors', async () => {
    const seenRedirects: Array<RequestRedirect | undefined> = []
    let leaseAction = 'http://169.254.169.254/latest/meta-data/'
    let leaseAssetId = 'asset99'
    const driver = new RedditDriver({
      fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
        seenRedirects.push(init?.redirect)
        const url = String(input)
        if (url.endsWith('/api/media/asset.json')) {
          return Response.json({
            args: { action: leaseAction, fields: [{ name: 'key', value: 'uploads/a.png' }] },
            asset: { asset_id: leaseAssetId },
          })
        }
        if (url.endsWith('/api/submit')) {
          return Response.json({
            json: {
              errors: [],
              data: { id: 'safe42', name: 't3_safe42', url: 'javascript:alert(1)' },
            },
          })
        }
        if (url.endsWith('/api/v1/me')) {
          return Response.json({ message: '<html><body>Internal trace\n at secret.ts:1</body></html>' }, { status: 500 })
        }
        return new Response('Not found', { status: 404 })
      }) as unknown as typeof fetch,
    })

    // Non-HTTPS media upload lease is rejected before bytes leave the host
    await expect(driver.uploadImage('tok', { bytes: tinyPng, mimeType: 'image/png' }))
      .rejects.toThrow('unsafe media upload URL')
    expect(seenRedirects.every(mode => mode === 'error')).toBe(true)

    // Embedded credentials in upload lease are rejected
    leaseAction = 'https://user:pass@reddit-uploaded-media.s3.amazonaws.com/'
    await expect(driver.uploadImage('tok', { bytes: tinyPng, mimeType: 'image/png' }))
      .rejects.toThrow('unsafe media upload URL')

    // Path traversal in asset_id is rejected
    leaseAction = 'https://reddit-uploaded-media.s3.amazonaws.com/'
    leaseAssetId = '../evil'
    await expect(driver.uploadImage('tok', { bytes: tinyPng, mimeType: 'image/png' }))
      .rejects.toThrow('valid media upload lease')

    // javascript: link or media URLs are rejected before calling Reddit
    await expect(driver.publish(
      { handle: 'matcha_dev', accessToken: 'tok' },
      { title: 'Bad link', text: '', reddit: { subreddit: 'typescript', kind: 'link', url: 'javascript:alert(1)' } },
    )).rejects.toThrow('valid http or https URL')

    await expect(driver.publish(
      { handle: 'matcha_dev', accessToken: 'tok' },
      { title: 'Bad image', text: '', media: [{ url: 'javascript:alert(1)' }], reddit: { subreddit: 'typescript' } },
    )).rejects.toThrow('valid http or https image URL')

    // Compromised remote url in /api/submit falls back to canonical reddit.com permalink
    const published = await driver.publish(
      { handle: 'matcha_dev', accessToken: 'tok' },
      { title: 'Safe fallback', text: 'Body', reddit: { subreddit: 'typescript' } },
    )
    expect(published.url).toBe('https://www.reddit.com/comments/safe42')

    // Raw HTML/stack payloads from Reddit are never surfaced to users
    await expect(driver.resolveAccount('tok')).rejects.toThrow('Reddit returned a server error. Try again shortly.')
  })
})

describe('RedditService persistence, refresh, publishing, purge, and metrics', () => {
  const createdPostIds: number[] = []
  const createdIdentityIds: number[] = []

  afterEach(async () => {
    for (const postId of createdPostIds.splice(0)) {
      await database.deleteFrom('post_targets').where('post_id', '=', postId).execute()
      await database.deleteFrom('posts').where('id', '=', postId).execute()
    }
    for (const id of createdIdentityIds.splice(0)) {
      await database.deleteFrom('social_identities').where('id', '=', id).execute()
    }
    await networkApps.clear('reddit')
  })

  test('saves public Reddit app, exchanges OAuth code with sealed tokens, publishes, refreshes, purges, and syncs metrics', async () => {
    let refreshed = false
    const deletedIds: string[] = []
    const driver = new RedditDriver({
      fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : '')
        if (url.endsWith('/api/v1/access_token')) {
          if (body.get('grant_type') === 'refresh_token') {
            refreshed = true
            return Response.json({ access_token: 'rd_fresh_tok', refresh_token: 'rd_refresh_2', expires_in: 3600 })
          }
          return Response.json({ access_token: 'rd_initial_tok', refresh_token: 'rd_refresh_1', expires_in: 120 })
        }
        if (url.endsWith('/api/v1/me')) {
          return Response.json({ id: 'rd-user-1', name: 'postline_reddit_test', subreddit: { title: 'Postline Tester' } })
        }
        if (url.endsWith('/api/submit')) {
          return Response.json({
            json: {
              errors: [],
              data: { id: 'p900', name: 't3_p900', url: 'https://www.reddit.com/r/typescript/comments/p900/hello/' },
            },
          })
        }
        if (url.includes('/api/info')) {
          return Response.json({ data: { children: [{ data: { name: 't3_p900', score: 17, num_comments: 4, num_crossposts: 2 } }] } })
        }
        if (url.includes('/user/postline_reddit_test/submitted')) {
          return Response.json({ data: { children: [{ data: { name: 't3_p900', id: 'p900', title: 'Hello', selftext: 'World', created_utc: 1700000000 } }] } })
        }
        if (url.endsWith('/api/del')) {
          deletedIds.push(body.get('id') || '')
          return Response.json({})
        }
        return new Response('Not found', { status: 404 })
      }) as unknown as typeof fetch,
    })

    const service = new RedditService(driver)
    const appSummary = await networkApps.save('reddit', { clientId: 'reddit-public-id', publicClient: true, engagementMetrics: true })
    expect(appSummary.configured).toBe(true)
    expect(appSummary.publicClient).toBe(true)

    const identity = await service.exchangeAuthorizationCode('oauth-code-1')
    expect(identity?.connected).toBe(true)
    expect(identity?.handle).toBe('postline_reddit_test')
    createdIdentityIds.push(identity!.id!)

    const rawRow = await database.selectFrom('social_identities').selectAll().where('id', '=', identity!.id).executeTakeFirstOrThrow()
    expect(isSealed(rawRow.access_token)).toBe(true)
    expect(isSealed(rawRow.refresh_token)).toBe(true)

    const postUuid = crypto.randomUUID()
    const insertedPost = await database.insertInto('posts').values({
      uuid: postUuid,
      title: 'Reddit post',
      body: 'Hello from Postline!',
      status: 'publishing',
      timezone: 'UTC',
      source: 'composer',
      account_id: rawRow.account_id,
      created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
      updated_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    }).returning('id').executeTakeFirstOrThrow()
    const postId = Number(insertedPost.id)
    createdPostIds.push(postId)

    // Token expires in 120s (< 10 min Reddit refresh window), so publishing refreshes first.
    const published = await service.publishToPost(
      { id: postId, body: 'Hello from Postline!' },
      { title: 'Reddit launch', options: { reddit: { subreddit: 'r/typescript' } } },
      identity!.id,
    )
    expect(refreshed).toBe(true)
    expect(published).toMatchObject({
      provider: 'reddit',
      ok: true,
      uri: 't3_p900',
      cid: 'p900',
      url: 'https://www.reddit.com/r/typescript/comments/p900/hello/',
    })

    const synced = await service.syncMetrics()
    expect(synced.synced).toBeGreaterThanOrEqual(1)
    const targetRow = await database.selectFrom('post_targets').selectAll().where('id', '=', published.targetId).executeTakeFirstOrThrow()
    expect(targetRow.remote_url).toBe('https://www.reddit.com/r/typescript/comments/p900/hello/')
    expect(JSON.parse(targetRow.metrics)).toMatchObject({ likes: 17, replies: 4, reposts: 2 })

    const adapter = await service.purgeAdapter(identity!.id)
    const page = await adapter.listPage()
    expect(page.posts.length).toBe(1)
    await adapter.deletePost({ uri: page.posts[0]!.uri })
    expect(deletedIds).toEqual(['t3_p900'])
  })
})
