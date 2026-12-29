import type { RequestInstance } from '@stacksjs/types'
import type { AppNetwork } from '../../app/Services/NetworkAppService'
import type { NetworkOAuthExchangeOptions } from '../../app/Support/Social/network-oauth'
import { describe, expect, mock, spyOn, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { oauthFlowDigest } from '@stacksjs/socials'
import desktopConfig from '../../config/desktop'
import { APP_NETWORKS } from '../../app/Services/NetworkAppService'
import { ThreadsDriver } from '../../app/Services/Social/Drivers/ThreadsDriver'
import { threads } from '../../app/Services/Social/ThreadsService'
import { workspaceLocale } from '../../app/Support/Localization/workspace'
import { finishNetworkConsent, redirectToNetworkConsent } from '../../app/Support/Social/network-oauth'

function request(fields: Record<string, string> = {}, cookie = '', ownerId = 7): RequestInstance {
  return {
    get: (key: string) => fields[key],
    headers: new Headers({ cookie }),
    user: async () => ({ id: ownerId }),
  } as unknown as RequestInstance
}

async function start(provider: AppNetwork, codeVerifier?: string, testOnly = false) {
  const reply = await redirectToNetworkConsent(request(testOnly ? { test: '1' } : {}), provider, async () => ({
    url: 'https://network.example/authorize?scope=publish',
    codeVerifier,
  }))
  expect(reply.status).toBe(302)
  expect(reply.headers.get('Cache-Control')).toBe('no-store')
  const location = new URL(reply.headers.get('Location')!)
  const state = location.searchParams.get('state')!
  const cookie = reply.headers.get('Set-Cookie')!
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain(`Path=/api/postline/${provider}/callback`)
  expect(location.searchParams.get('scope')).toBe('publish')
  return { state, cookie: cookie.split(';')[0]! }
}

describe('network OAuth flow state', () => {
  test.each(APP_NETWORKS)('%s completes only a pending browser-bound flow', async (provider) => {
    const { state, cookie } = await start(provider)
    const exchange = mock<(code: string, options: NetworkOAuthExchangeOptions, owner: number | null) => Promise<void>>(async () => {})
    const fields = { code: 'test-code', state }
    const unbound = await finishNetworkConsent(request(fields), provider, exchange)
    expect(unbound.headers.get('Location')).toStartWith(`/settings?pane=channels&${provider}=error&`)
    expect(exchange).not.toHaveBeenCalled()

    const finished = await finishNetworkConsent(request(fields, cookie), provider, exchange)
    expect(finished.headers.get('Location')).toBe(`/settings?pane=channels&${provider}=connected`)
    expect(finished.headers.get('Set-Cookie')).toContain('Max-Age=0')
    expect(exchange).toHaveBeenCalledTimes(1)
    expect(exchange).toHaveBeenCalledWith('test-code', { codeVerifier: undefined, testOnly: false }, 7)

    const repeated = await finishNetworkConsent(request(fields, cookie), provider, exchange)
    expect(repeated.headers.get('Location')).toStartWith(`/settings?pane=channels&${provider}=error&`)
    expect(exchange).toHaveBeenCalledTimes(1)
  })

  test.each(APP_NETWORKS)('%s refuses a callback whose flow is missing from storage', async (provider) => {
    const { state, cookie } = await start(provider)
    await db.unsafe('DELETE FROM oauth_flows WHERE state_digest = ?', [oauthFlowDigest(state)]).execute()
    const exchange = mock(async () => {})

    const reply = await finishNetworkConsent(request({ state, code: 'test-code' }, cookie), provider, exchange)
    expect(reply.headers.get('Location')).toStartWith(`/settings?pane=channels&${provider}=error&`)
    expect(reply.headers.get('Set-Cookie')).toContain('Max-Age=0')
    expect(exchange).not.toHaveBeenCalled()
  })

  test('keeps simultaneous PKCE flows separate in the database', async () => {
    const first = await start('twitter', 'first-verifier')
    const second = await start('twitter', 'second-verifier')
    const rows = await db.unsafe(
      'SELECT state_digest, user_id FROM oauth_flows WHERE state_digest IN (?, ?)',
      [oauthFlowDigest(first.state), oauthFlowDigest(second.state)],
    )
    expect(rows).toHaveLength(2)
    expect(rows.every(row => row.user_id === 7)).toBe(true)

    const exchange = mock<(code: string, options: NetworkOAuthExchangeOptions, owner: number | null) => Promise<void>>(async () => {})
    const one = await finishNetworkConsent(request({ code: 'one', state: first.state }, first.cookie), 'twitter', exchange)
    const two = await finishNetworkConsent(request({ code: 'two', state: second.state }, second.cookie), 'twitter', exchange)
    expect(one.headers.get('Location')).toBe('/settings?pane=channels&twitter=connected')
    expect(two.headers.get('Location')).toBe('/settings?pane=channels&twitter=connected')
    expect(exchange.mock.calls).toEqual([
      ['one', { codeVerifier: 'first-verifier', testOnly: false }, 7],
      ['two', { codeVerifier: 'second-verifier', testOnly: false }, 7],
    ])
  })

  test('clears a cancelled flow and does not exchange a code', async () => {
    const { state, cookie } = await start('instagram')
    const exchange = mock(async () => {})
    const reply = await finishNetworkConsent(request({ state, error: 'access_denied' }, cookie), 'instagram', exchange)
    expect(reply.headers.get('Location')).toStartWith('/settings?pane=channels&instagram=error&')
    expect(reply.headers.get('Set-Cookie')).toContain('Max-Age=0')
    expect(exchange).not.toHaveBeenCalled()
  })

  test('explains rejected OAuth scopes and app configuration errors without exposing raw provider copy', async () => {
    const first = await start('linkedin')
    const exchange = mock(async () => {})
    const scopeReply = await finishNetworkConsent(request({
      state: first.state,
      error: 'unauthorized_scope_error',
      error_description: 'Scope "w_member_social" is not authorized for your application',
    }, first.cookie), 'linkedin', exchange)
    const scopeDest = new URL(scopeReply.headers.get('Location')!, 'https://postline.example')
    expect(scopeDest.searchParams.get('linkedin')).toBe('error')
    expect(scopeDest.searchParams.get('message')).toContain('LinkedIn')
    expect(scopeDest.searchParams.get('message')).toContain('w_member_social')

    const second = await start('linkedin')
    const configReply = await finishNetworkConsent(request({
      state: second.state,
      error: 'invalid_request',
      error_description: 'raw internal detail',
    }, second.cookie), 'linkedin', exchange)
    const configDest = new URL(configReply.headers.get('Location')!, 'https://postline.example')
    expect(configDest.searchParams.get('linkedin')).toBe('error')
    expect(configDest.searchParams.get('message')).toContain('LinkedIn')
    expect(configDest.searchParams.get('message')).not.toContain('raw internal detail')

    // Untrusted non-scope strings in error_description must not be reflected into the Channels UI banner,
    // and control characters or oversized values must be stripped/bounded before logging.
    const spoofed = await start('linkedin')
    const warnSpy = spyOn(log, 'warn').mockImplementation(async () => {})
    try {
      const spoofedReply = await finishNetworkConsent(request({
        state: spoofed.state,
        error: 'invalid_scope',
        error_description: `Scope "visit-evil.example" is not authorized for your profile email\r\nforged log line ${'x'.repeat(300)}`,
      }, spoofed.cookie), 'linkedin', exchange)
      const spoofedDest = new URL(spoofedReply.headers.get('Location')!, 'https://postline.example')
      expect(spoofedDest.searchParams.get('linkedin')).toBe('error')
      expect(spoofedDest.searchParams.get('message')).toContain('LinkedIn')
      expect(spoofedDest.searchParams.get('message')).not.toContain('visit-evil.example')
      expect(spoofedDest.searchParams.get('message')).not.toContain('forged')
      expect(spoofedDest.searchParams.get('message')).not.toContain('(profile)')
      expect(spoofedDest.searchParams.get('message')).not.toContain('(email)')

      const logged = String(warnSpy.mock.calls.at(-1)?.[0] ?? '')
      expect(logged).not.toMatch(/[\r\n]/)
      expect(logged.length).toBeLessThan(320)
    }
    finally {
      warnSpy.mockRestore()
    }
    expect(exchange).not.toHaveBeenCalled()
  })

  test('reports an incomplete response from the provider before attempting an exchange', async () => {
    const { state, cookie } = await start('linkedin')
    const exchange = mock(async () => {})
    const reply = await finishNetworkConsent(request({ state }, cookie), 'linkedin', exchange)
    const destination = new URL(reply.headers.get('Location')!, 'https://postline.example')
    expect(destination.searchParams.get('linkedin')).toBe('error')
    expect(destination.searchParams.get('message')).toBe(workspaceLocale === 'es'
      ? 'La red no envió un código de autorización. Vuelve a intentarlo desde Canales.'
      : 'The network did not send an authorization code. Try connecting again from Channels.')
    expect(reply.headers.get('Set-Cookie')).toContain('Max-Age=0')
    expect(exchange).not.toHaveBeenCalled()
  })

  test('confines a consent flow to its network and signed-in owner', async () => {
    const { state, cookie } = await start('linkedin')
    const exchange = mock(async () => {})
    const fields = { state, code: 'test-code' }
    const otherNetwork = await finishNetworkConsent(request(fields, cookie), 'threads', exchange)
    expect(otherNetwork.headers.get('Location')).toStartWith('/settings?pane=channels&threads=error&')
    const otherOwner = await finishNetworkConsent(request(fields, cookie, 8), 'linkedin', exchange)
    expect(otherOwner.headers.get('Location')).toStartWith('/settings?pane=channels&linkedin=error&')
    expect(exchange).not.toHaveBeenCalled()
  })

  test('preserves the existing Threads account when a new OAuth grant cannot be upgraded', async () => {
    const memberId = 'oauth-durable-threads-fixture'
    const token = spyOn(ThreadsDriver.prototype, 'exchangeCode').mockResolvedValue({ accessToken: 'short-lived-fixture', expiresIn: 3600 })
    const durable = spyOn(ThreadsDriver.prototype, 'exchangeLongLivedToken')
      .mockResolvedValueOnce({ accessToken: 'durable-fixture', expiresIn: 5184000 })
      .mockResolvedValueOnce({ accessToken: 'durable-test-fixture', expiresIn: 5184000 })
      .mockRejectedValue(new Error('Internal exchange failure'))
    const resolve = spyOn(ThreadsDriver.prototype, 'resolveAccount').mockImplementation(async accessToken => ({
      threadsUserId: memberId, username: memberId, accessToken,
    }))
    const finish = async (testOnly: boolean) => {
      const { state, cookie } = await start('threads', undefined, testOnly)
      const reply = await finishNetworkConsent(request({ state, code: 'test-code' }, cookie), 'threads',
        (code, options) => threads.exchangeAuthorizationCode(code, options))
      expect(reply.headers.get('Set-Cookie')).toContain('Max-Age=0')
      return new URL(reply.headers.get('Location')!, 'https://postline.example')
    }
    const readAccount = () => db.unsafe(
      'SELECT id, access_token, token_expires_at, auth_status FROM social_identities WHERE provider = ? AND external_id = ?',
      ['threads', memberId],
    )
    try {
      expect((await finish(false)).searchParams.get('threads')).toBe('connected')
      const prior = await readAccount()
      expect(prior).toHaveLength(1)
      expect(prior[0]).toMatchObject({ auth_status: 'connected' })
      expect((await finish(true)).searchParams.get('threads')).toBe('tested')
      expect(await readAccount()).toEqual(prior)
      for (const testOnly of [false, true]) {
        const result = await finish(testOnly)
        expect(result.searchParams.get('threads')).toBe('error')
        expect(result.searchParams.get('message')).toBe(workspaceLocale === 'es'
          ? 'Threads no emitió un token de larga duración. Revisa la app de desarrollador y vuelve a intentarlo.'
          : 'Threads did not issue a lasting token. Check the developer app and try again.')
        expect(await readAccount()).toEqual(prior)
      }
      expect(resolve.mock.calls).toEqual([['durable-fixture'], ['durable-test-fixture']])
    }
    finally {
      for (const stub of [token, durable, resolve]) stub.mockRestore()
      await db.unsafe('DELETE FROM social_identities WHERE provider = ? AND external_id = ?', ['threads', memberId])
    }
  })

  test('carries the requested connection test through the stored flow', async () => {
    const { state, cookie } = await start('twitter', 'test-verifier', true)
    const exchange = mock(async () => {})
    const reply = await finishNetworkConsent(request({ state, code: 'test-code' }, cookie), 'twitter', exchange)
    expect(reply.headers.get('Location')).toBe('/settings?pane=channels&twitter=tested')
    expect(exchange).toHaveBeenCalledWith('test-code', { codeVerifier: 'test-verifier', testOnly: true }, 7)
  })

  test('desktop agent publicPaths exposes every OAuth network callback for system-browser sign-in', () => {
    const publicPaths = desktopConfig.webview.agent.publicPaths ?? []
    for (const provider of APP_NETWORKS)
      expect(publicPaths).toContain(`/api/postline/${provider}/callback`)
  })
})
