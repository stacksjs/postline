import type { RequestInstance } from '@stacksjs/types'
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from 'bun:test'
import process from 'node:process'
import { db } from '@stacksjs/database'
import {
  BlueskyApiError,
  LinkedInApiError,
  MastodonApiError,
  ThreadsApiError,
  TwitterApiError,
} from '@stacksjs/socials'
import BlueskyConnectAction from '../../app/Actions/Postline/BlueskyConnectAction'
import MastodonConnectAction from '../../app/Actions/Postline/MastodonConnectAction'
import OpenTimesConnectAction from '../../app/Actions/Postline/OpenTimesConnectAction'
import RedditConnectAction from '../../app/Actions/Postline/RedditConnectAction'
import TwitterConnectAction from '../../app/Actions/Postline/TwitterConnectAction'
import { bluesky } from '../../app/Services/Social/BlueskyService'
import { BlueskyDriver } from '../../app/Services/Social/Drivers/BlueskyDriver'
import { MastodonDriver } from '../../app/Services/Social/Drivers/MastodonDriver'
import { OpenTimesDriver } from '../../app/Services/Social/Drivers/OpenTimesDriver'
import { RedditApiError } from '../../app/Services/Social/Drivers/RedditDriver'
import { mastodon } from '../../app/Services/Social/MastodonService'
import { openTimes } from '../../app/Services/Social/OpenTimesService'
import { reddit } from '../../app/Services/Social/RedditService'
import { twitter } from '../../app/Services/Social/TwitterService'
import { upsertIdentityRow } from '../../app/Services/Social/identities'
import { workspaceLocale, workspaceNetworkConsentText, workspaceText } from '../../app/Support/Localization/workspace'
import * as blueskyServer from '../../app/Support/Social/bluesky-server'
import { finishNetworkConsent, redirectToNetworkConsent } from '../../app/Support/Social/network-oauth'

function makeRequest(fields: Record<string, string> = {}, cookie = '', ownerId = 19): RequestInstance {
  return {
    get: (key: string) => fields[key],
    headers: new Headers({ cookie }),
    user: async () => ({ id: ownerId }),
  } as unknown as RequestInstance
}

async function startFlow(provider: 'twitter' | 'linkedin' | 'instagram' | 'threads' | 'reddit') {
  const reply = await redirectToNetworkConsent(makeRequest(), provider, async () => ({
    url: 'https://network.example/oauth/authorize',
  }))
  const location = new URL(reply.headers.get('Location')!)
  const state = location.searchParams.get('state')!
  const cookie = reply.headers.get('Set-Cookie')!.split(';')[0]!
  return { state, cookie }
}

afterEach(() => {
  mock.restore()
})

describe('Bluesky and Mastodon connect error surfacing', () => {
  test('BlueskyConnectAction returns 422 with clear guidance on invalid credentials instead of 500', async () => {
    spyOn(blueskyServer, 'resolveBlueskyServer').mockResolvedValue(blueskyServer.DEFAULT_BLUESKY_SERVER)
    spyOn(BlueskyDriver.prototype, 'createSession').mockRejectedValue(
      new BlueskyApiError('Bluesky API failed (401)', 401, '{"error":"AuthenticationRequired","message":"Invalid identifier or password"}'),
    )

    const res = await BlueskyConnectAction.handle(makeRequest({
      identifier: 'alice.bsky.social',
      password: 'wrong-app-password',
    })) as Response

    expect(res.status).toBe(422)
    const body = await res.json() as { ok: boolean, error: string, code: string }
    expect(body.ok).toBe(false)
    expect(body.code).not.toBe('internal_error')
    expect(body.error).toBe(workspaceText('workspace.networkErrors.blueskyCredentialsInvalid'))
    expect(body.error).not.toContain('{')
  })

  test('BlueskyConnectAction rejects partial credentials with 422 before contacting the network', async () => {
    const resolve = spyOn(blueskyServer, 'resolveBlueskyServer')
    const create = spyOn(BlueskyDriver.prototype, 'createSession')

    const missingPassword = await BlueskyConnectAction.handle(makeRequest({ identifier: 'alice.bsky.social' })) as Response
    expect(missingPassword.status).toBe(422)
    expect(((await missingPassword.json()) as { error: string }).error)
      .toBe(workspaceText('workspace.networkErrors.blueskyCredentialsRequired'))

    const missingHandle = await BlueskyConnectAction.handle(makeRequest({ password: 'abcd-efgh-ijkl-mnop' })) as Response
    expect(missingHandle.status).toBe(422)
    expect(((await missingHandle.json()) as { error: string }).error)
      .toBe(workspaceText('workspace.networkErrors.blueskyCredentialsRequired'))

    expect(resolve).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  test('BlueskyService.connect trims accidental whitespace around app passwords', async () => {
    const did = 'did:plc:trim-password-fixture'
    const handle = 'trim-fixture.bsky.social'
    spyOn(blueskyServer, 'resolveBlueskyServer').mockResolvedValue(blueskyServer.DEFAULT_BLUESKY_SERVER)
    const create = spyOn(BlueskyDriver.prototype, 'createSession').mockResolvedValue({
      did,
      handle,
      accessJwt: 'access-fixture',
      refreshJwt: 'refresh-fixture',
    })

    try {
      await bluesky.connect(' @trim-fixture.bsky.social ', '  abcd-efgh-ijkl-mnop \n ')
      expect(create).toHaveBeenCalledWith({
        identifier: handle,
        password: 'abcd-efgh-ijkl-mnop',
      })
    }
    finally {
      await db.deleteFrom('social_identities').where('external_id', '=', did).execute()
    }
  })

  test('BlueskyConnectAction still withholds unexpected internal runtime errors as 500', async () => {
    spyOn(bluesky, 'connect').mockRejectedValue(new TypeError("Cannot read properties of undefined (reading 'did')"))

    const res = await BlueskyConnectAction.handle(makeRequest({
      identifier: 'alice.bsky.social',
      password: 'abcd-efgh-ijkl-mnop',
    })) as Response

    expect(res.status).toBe(500)
    const body = await res.json() as { ok: boolean, code: string, error: string }
    expect(body.ok).toBe(false)
    expect(body.code).toBe('internal_error')
    expect(body.error).not.toContain('Cannot read properties')
  })

  test('MastodonConnectAction returns 422 with clear guidance on rejected token instead of 500', async () => {
    spyOn(MastodonDriver.prototype, 'verifyCredentials').mockRejectedValue(
      new MastodonApiError('Mastodon API failed (401)', 401, '{"error":"The access token is invalid"}'),
    )

    const res = await MastodonConnectAction.handle(makeRequest({
      instance: 'https://mastodon.example',
      access_token: 'bad-token',
    })) as Response

    expect(res.status).toBe(422)
    const body = await res.json() as { ok: boolean, error: string, code: string }
    expect(body.ok).toBe(false)
    expect(body.code).not.toBe('internal_error')
    expect(body.error).toBe(workspaceText('workspace.networkErrors.mastodonTokenInvalid'))
  })

  test('MastodonService.status falls back to default character limit when instanceLimits fails', async () => {
    const handle = '@resilient@mastodon.example'
    const identity = await upsertIdentityRow('mastodon', { handle }, {
      handle,
      external_id: 'https://mastodon.example',
      auth_status: 'connected',
      access_token: 'fixture-token',
    })
    spyOn(MastodonDriver.prototype, 'instanceLimits').mockRejectedValue(new Error('instance offline'))

    try {
      const status = await mastodon.status()
      expect(status.connected).toBe(true)
      expect(status.characterLimit).toBe(500)
    }
    finally {
      await db.deleteFrom('social_identities').where('id', '=', Number(identity.id)).execute()
    }
  })
})

describe('OAuth callback and env-token connect error surfacing', () => {
  test('finishNetworkConsent surfaces safe API reasons across X, LinkedIn, Reddit, Threads, and Instagram', async () => {
    const cases: Array<{
      provider: 'twitter' | 'linkedin' | 'reddit' | 'threads' | 'instagram'
      error: unknown
      expectedSubstring: string
    }> = [
      {
        provider: 'twitter',
        error: new TwitterApiError('Twitter API failed (400)', 400, '{"error":"invalid_request","error_description":"Value passed for the token was invalid."}'),
        expectedSubstring: 'Value passed for the token was invalid',
      },
      {
        provider: 'linkedin',
        error: new LinkedInApiError('LinkedIn API failed (401)', 401, '{"error":"invalid_client","error_description":"Client authentication failed"}'),
        expectedSubstring: 'Client authentication failed',
      },
      {
        provider: 'reddit',
        error: new RedditApiError('The authorization code has expired.', 400, {
          code: 'invalid_grant',
          body: JSON.stringify({ error: 'invalid_grant', error_description: 'The authorization code has expired.' }),
        }),
        expectedSubstring: 'The authorization code has expired',
      },
      {
        provider: 'threads',
        error: new ThreadsApiError('Threads API failed (503)', 503, '<html><body>Service Unavailable</body></html>'),
        expectedSubstring: '(503)',
      },
      {
        provider: 'instagram',
        error: new TypeError('fetch failed'),
        expectedSubstring: workspaceLocale === 'es' ? 'no pudo conectarse con Instagram' : 'could not reach Instagram',
      },
    ]

    for (const { provider, error, expectedSubstring } of cases) {
      const { state, cookie } = await startFlow(provider)
      const reply = await finishNetworkConsent(makeRequest({ state, code: 'oauth-code' }, cookie), provider, async () => {
        throw error
      })
      const destination = new URL(reply.headers.get('Location')!, 'https://postline.example')
      expect(destination.searchParams.get(provider)).toBe('error')
      const message = destination.searchParams.get('message') || ''
      expect(message).toContain(expectedSubstring)
      expect(message).not.toMatch(/[{}<>]/)
    }
  })

  test('finishNetworkConsent still withholds unexpected internal bugs behind generic consent copy', async () => {
    const { state, cookie } = await startFlow('twitter')
    const reply = await finishNetworkConsent(makeRequest({ state, code: 'oauth-code' }, cookie), 'twitter', async () => {
      throw new TypeError("Cannot read properties of undefined (reading 'accessToken')")
    })
    const destination = new URL(reply.headers.get('Location')!, 'https://postline.example')
    expect(destination.searchParams.get('twitter')).toBe('error')
    expect(destination.searchParams.get('message')).toBe(workspaceNetworkConsentText.failed)
  })

  test('env-token connect actions surface driver 401 failures as 422 instead of 500', async () => {
    spyOn(reddit, 'connectFromEnv').mockRejectedValue(
      new RedditApiError('Unauthorized', 401, { body: '{"error":"invalid_token"}' }),
    )
    const redditRes = await RedditConnectAction.handle(makeRequest() as never) as Response
    expect(redditRes.status).toBe(422)
    expect(((await redditRes.json()) as { code: string }).code).not.toBe('internal_error')

    spyOn(twitter, 'connectFromEnv').mockRejectedValue(
      new TwitterApiError('Twitter API failed (401)', 401, '{"title":"Unauthorized"}'),
    )
    const twitterRes = await TwitterConnectAction.handle(makeRequest() as never) as Response
    expect(twitterRes.status).toBe(422)
    expect(((await twitterRes.json()) as { code: string }).code).not.toBe('internal_error')
  })
})

describe('Open Times connection hardening', () => {
  let server: ReturnType<typeof Bun.serve>
  let siteUrl: string
  let pubName = 'Channel Connect Journal'
  let pubPublicUrl = ''
  const slug = 'channel-connect-kyoto-journal'

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/api/v1/publication') {
          if (req.headers.get('authorization') !== 'Bearer ot_valid_connect_token') {
            return Response.json({ ok: false, error: 'Invalid Open Times API token.' }, { status: 401 })
          }
          return Response.json({
            ok: true,
            data: {
              publication: {
                id: 1,
                name: pubName,
                slug,
                tagline: 'Daily notes',
                domain: null,
                siteUrl,
                publicUrl: pubPublicUrl || `${siteUrl}/p/${slug}`,
                listed: true,
              },
            },
          })
        }
        return Response.json({ ok: false, error: 'Not found' }, { status: 404 })
      },
    })
    siteUrl = `http://127.0.0.1:${server.port}`
    openTimes.driver = new OpenTimesDriver({ allowLocal: true })
  })

  afterEach(async () => {
    pubName = 'Channel Connect Journal'
    pubPublicUrl = ''
    await openTimes.disconnect()
    await db.deleteFrom('social_identities').where('social_identities.provider', '=', 'opentimes').where('social_identities.external_id', 'like', `%|${slug}|%`).execute()
  })

  afterAll(() => {
    server.stop(true)
    openTimes.driver = new OpenTimesDriver()
  })

  test('OpenTimesConnectAction connects from environment when called with an empty body', async () => {
    const prevUrl = process.env.OPENTIMES_SITE_URL
    const prevToken = process.env.OPENTIMES_ACCESS_TOKEN
    process.env.OPENTIMES_SITE_URL = siteUrl
    process.env.OPENTIMES_ACCESS_TOKEN = 'ot_valid_connect_token'

    try {
      const res = await OpenTimesConnectAction.handle(makeRequest()) as Response
      expect(res.status).toBe(200)
      const body = await res.json() as { ok: boolean, data: { connected: boolean, publicationSlug: string } }
      expect(body.ok).toBe(true)
      expect(body.data.connected).toBe(true)
      expect(body.data.publicationSlug).toBe(slug)
    }
    finally {
      if (prevUrl === undefined) delete process.env.OPENTIMES_SITE_URL
      else process.env.OPENTIMES_SITE_URL = prevUrl
      if (prevToken === undefined) delete process.env.OPENTIMES_ACCESS_TOKEN
      else process.env.OPENTIMES_ACCESS_TOKEN = prevToken
    }
  })

  test('OpenTimesConnectAction rejects malformed tokens with whitespace or non-ASCII as 422 before fetch', async () => {
    const res = await OpenTimesConnectAction.handle(makeRequest({
      site_url: siteUrl,
      access_token: 'ot_token\nwith-newline',
    })) as Response
    expect(res.status).toBe(422)
    const body = await res.json() as { ok: boolean, error: string, code: string }
    expect(body.ok).toBe(false)
    expect(body.code).not.toBe('internal_error')
    expect(body.error).toBe(workspaceText('workspace.networkErrors.openTimesTokenInvalid'))

    const unicodeRes = await OpenTimesConnectAction.handle(makeRequest({
      site_url: siteUrl,
      access_token: 'ot_token“smartquote”',
    })) as Response
    expect(unicodeRes.status).toBe(422)
    expect(((await unicodeRes.json()) as { error: string }).error)
      .toBe(workspaceText('workspace.networkErrors.openTimesTokenInvalid'))
  })

  test('OpenTimesDriver explains redirected site addresses clearly', async () => {
    const driver = new OpenTimesDriver({
      allowLocal: true,
      fetcher: (async () => {
        throw new TypeError('Unable to follow redirect because redirect mode is error')
      }) as unknown as typeof fetch,
    })

    await expect(driver.verifyPublication({
      siteUrl: 'https://www.theopentimes.org',
      accessToken: 'ot_valid_connect_token',
    })).rejects.toThrow(workspaceText('workspace.networkErrors.openTimesRedirected'))
  })

  test('reconnecting an Open Times publication after its publicUrl or title changes updates the existing row in place', async () => {
    const first = await openTimes.connect({ siteUrl, accessToken: 'ot_valid_connect_token' })
    expect(first.accounts).toHaveLength(1)
    const originalId = first.accounts[0]!.id

    pubName = 'Kyoto Matcha Dispatch'
    pubPublicUrl = 'https://kyotomatcha.example'
    const second = await openTimes.connect({ siteUrl, accessToken: 'ot_valid_connect_token' })
    expect(second.accounts).toHaveLength(1)
    expect(second.accounts[0]!.id).toBe(originalId)
    expect(second.publicationName).toBe('Kyoto Matcha Dispatch')
    expect(second.publicUrl).toBe('https://kyotomatcha.example')
  })
})
