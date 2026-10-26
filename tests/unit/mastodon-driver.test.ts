import { afterEach, describe, expect, test } from 'bun:test'
import { MastodonApiError, MastodonPublishingDriver, normalizeInstance } from '../../app/Services/Social/Drivers/MastodonDriver'
import { connectFailureMessage, MastodonService, parseMaxCharacters } from '../../app/Services/Social/MastodonService'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const creds = { handle: '@glenn@mastodon.social', did: 'https://mastodon.social', accessToken: 'tok' }

interface Captured { url: string, method: string, body: any, headers: any }

function mockApi(captured: Captured[], overrides: (url: string) => Response | null = () => null): void {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input)
    const over = overrides(url)
    if (over) { captured.push({ url, method: init.method || 'GET', body: init.body, headers: init.headers }); return over }

    if (url.includes('verify_credentials')) {
      captured.push({ url, method: 'GET', body: undefined, headers: init.headers })
      return new Response(JSON.stringify({ id: '42', username: 'glenn', display_name: 'Glenn', url: 'https://mastodon.social/@glenn' }), { status: 200 })
    }
    if (url.includes('/api/v2/media')) {
      captured.push({ url, method: 'POST', body: init.body, headers: init.headers })
      return new Response(JSON.stringify({ id: `media${captured.length}` }), { status: 200 })
    }
    // statuses
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    captured.push({ url, method: init.method, body, headers: init.headers })
    return new Response(JSON.stringify({ id: `sid${captured.length}`, url: `https://mastodon.social/@glenn/sid${captured.length}` }), { status: 200 })
  }) as typeof fetch
}

describe('normalizeInstance', () => {
  test('adds https and strips trailing slash / path', () => {
    expect(normalizeInstance('mastodon.social')).toBe('https://mastodon.social')
    expect(normalizeInstance('https://fosstodon.org/')).toBe('https://fosstodon.org')
    expect(normalizeInstance('https://hachyderm.io/home')).toBe('https://hachyderm.io')
  })
  test('rejects empty', () => {
    expect(() => normalizeInstance('')).toThrow(/required/i)
  })
})

describe('MastodonPublishingDriver', () => {
  test('verifyCredentials returns the account', async () => {
    const cap: Captured[] = []; mockApi(cap)
    const driver = new MastodonPublishingDriver()
    const account = await driver.verifyCredentials(creds)
    expect(cap[0].url).toContain('/api/v1/accounts/verify_credentials')
    expect(account).toEqual({ accountId: '42', username: 'glenn', displayName: 'Glenn', url: 'https://mastodon.social/@glenn' })
  })

  test('publishes a plain status', async () => {
    const cap: Captured[] = []; mockApi(cap)
    const driver = new MastodonPublishingDriver()
    const result = await driver.publish(creds, { text: 'hello fediverse' })
    const post = cap.find(c => c.url.endsWith('/api/v1/statuses'))
    expect(post?.body.status).toBe('hello fediverse')
    expect(post?.body.visibility).toBe('public')
    expect(post?.body.media_ids).toBeUndefined()
    expect(result.uri).toBe(result.cid) // status id doubles as both
    expect(result.url).toContain('mastodon.social/@glenn')
  })

  test('uploads image bytes and attaches media_ids', async () => {
    const cap: Captured[] = []; mockApi(cap)
    const driver = new MastodonPublishingDriver()
    await driver.publish(creds, { text: 'photo', media: [{ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png', altText: 'chart' }] })
    const upload = cap.find(c => c.url.includes('/api/v2/media'))
    expect(upload).toBeDefined()
    const post = cap.find(c => c.url.endsWith('/api/v1/statuses'))
    expect(post?.body.media_ids).toHaveLength(1)
  })

  test('threads via in_reply_to_id from reply.parent.uri', async () => {
    const cap: Captured[] = []; mockApi(cap)
    const driver = new MastodonPublishingDriver()
    await driver.publish(creds, {
      text: 'second toot',
      reply: { root: { uri: 'sid1', cid: 'sid1' }, parent: { uri: 'sid1', cid: 'sid1' } },
    })
    const post = cap.find(c => c.url.endsWith('/api/v1/statuses'))
    expect(post?.body.in_reply_to_id).toBe('sid1')
  })

  test('rejects text over the character limit before calling the API', async () => {
    const cap: Captured[] = []; mockApi(cap)
    const driver = new MastodonPublishingDriver()
    await expect(driver.publish(creds, { text: 'x'.repeat(501) })).rejects.toThrow(/500 characters/)
    expect(cap).toHaveLength(0)
  })

  test('surfaces API errors as MastodonApiError with status', async () => {
    const cap: Captured[] = []
    mockApi(cap, url => url.endsWith('/api/v1/statuses') ? new Response('{"error":"Unauthorized"}', { status: 401 }) : null)
    const driver = new MastodonPublishingDriver()
    let caught: unknown
    await driver.publish(creds, { text: 'hi' }).catch((e) => { caught = e })
    expect(caught).toBeInstanceOf(MastodonApiError)
    expect((caught as MastodonApiError).status).toBe(401)
    expect((caught as MastodonApiError).isAuthError).toBe(true)
  })
})

/**
 * Instance limits.
 *
 * Mastodon's 500 characters is a per-instance default that many instances
 * raise, so the number has to come from the instance rather than the driver.
 * The parsing is separated out because it has to survive two API shapes, forks
 * that answer neither, and a value that is a string, a float or missing.
 */
describe('parseMaxCharacters', () => {
  test('reads the limit out of either API shape', () => {
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: 5000 } } })).toBe(5000)
    // A string is what several forks answer with.
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: '1000' } } })).toBe(1000)
  })

  test('rejects anything that is not a usable limit', () => {
    expect(parseMaxCharacters({})).toBeNull()
    expect(parseMaxCharacters(null)).toBeNull()
    expect(parseMaxCharacters('not json')).toBeNull()
    expect(parseMaxCharacters({ configuration: {} })).toBeNull()
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: 'lots' } } })).toBeNull()
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: 500.5 } } })).toBeNull()
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: 0 } } })).toBeNull()
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: -1 } } })).toBeNull()
  })

  // The number decides whether text is handed to an API, and it comes from a
  // remote host, so an implausible claim is refused rather than trusted.
  test('refuses an implausible limit', () => {
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: 1e9 } } })).toBeNull()
    expect(parseMaxCharacters({ configuration: { statuses: { max_characters: 100_000 } } })).toBe(100_000)
  })
})

describe('characterLimitFor', () => {
  const instanceBody = (max: number) => JSON.stringify({ configuration: { statuses: { max_characters: max } } })

  test('reads the limit from the instance', async () => {
    globalThis.fetch = (async (input: any) => String(input).includes('/api/v2/instance')
      ? new Response(instanceBody(5000), { status: 200 })
      : new Response('no', { status: 404 })) as typeof fetch

    expect(await new MastodonService().characterLimitFor('fosstodon.org')).toBe(5000)
  })

  // v1 is deprecated, but an older instance or a fork may be all that answers.
  test('falls back to the deprecated v1 shape', async () => {
    const asked: string[] = []
    globalThis.fetch = (async (input: any) => {
      asked.push(String(input))
      return String(input).includes('/api/v1/instance')
        ? new Response(instanceBody(1024), { status: 200 })
        : new Response('gone', { status: 404 })
    }) as typeof fetch

    expect(await new MastodonService().characterLimitFor('https://old.example')).toBe(1024)
    expect(asked.some(url => url.includes('/api/v2/instance'))).toBe(true)
  })

  // Too low only rejects a post, visibly. Guessing high hands text to an API
  // that refuses it, after the target row already says `publishing`.
  test('falls back to 500 when the instance cannot be asked', async () => {
    globalThis.fetch = (async () => { throw new Error('ECONNREFUSED') }) as typeof fetch
    expect(await new MastodonService().characterLimitFor('unreachable.example')).toBe(500)

    globalThis.fetch = (async () => new Response('<html>not an instance</html>', { status: 200 })) as typeof fetch
    expect(await new MastodonService().characterLimitFor('not-mastodon.example')).toBe(500)
  })

  test('falls back to 500 for an instance URL it cannot parse', async () => {
    let called = 0
    globalThis.fetch = (async () => { called += 1; return new Response(instanceBody(5000), { status: 200 }) }) as typeof fetch

    expect(await new MastodonService().characterLimitFor('')).toBe(500)
    expect(await new MastodonService().characterLimitFor(null)).toBe(500)
    expect(called).toBe(0)
  })

  test('asks an instance once, then answers from the cache', async () => {
    let called = 0
    globalThis.fetch = (async () => { called += 1; return new Response(instanceBody(2000), { status: 200 }) }) as typeof fetch

    const service = new MastodonService()
    expect(await service.characterLimitFor('mastodon.social')).toBe(2000)
    expect(await service.characterLimitFor('https://mastodon.social/')).toBe(2000)
    expect(called).toBe(1)
  })
})

/**
 * Connect failures.
 *
 * Putting a handle in the instance field is the first mistake most people
 * make — Bluesky handles really are hostnames, so the shape carries over — and
 * what it produced was `getaddrinfo ENOTFOUND`, which names the problem two
 * layers down and not the fix.
 */
describe('connectFailureMessage', () => {
  test('explains a hostname that does not resolve', () => {
    const message = connectFailureMessage(
      new Error('getaddrinfo ENOTFOUND gtorregosa.mastodon.social'),
      'https://gtorregosa.mastodon.social',
    )
    expect(message).toContain('gtorregosa.mastodon.social')
    expect(message).toContain('not your @handle')
    expect(message).not.toContain('getaddrinfo')
  })

  test('covers the other ways a host fails to answer', () => {
    for (const raw of ['EAI_AGAIN host', 'ECONNREFUSED 1.2.3.4:443', 'Unable to connect']) {
      expect(connectFailureMessage(new Error(raw), 'https://example.social')).toContain('No Mastodon server answered')
    }
  })

  // The instance knows why it refused a token far better than we do.
  test('passes an instance error through untouched', () => {
    const api = new MastodonApiError('The access token is invalid', 401, '{}')
    expect(connectFailureMessage(api, 'https://mastodon.social')).toBe('The access token is invalid')
  })

  test('still names the host for anything unrecognised', () => {
    const message = connectFailureMessage(new Error('socket hang up'), 'https://mastodon.social')
    expect(message).toBe('Could not reach mastodon.social: socket hang up')
  })
})
