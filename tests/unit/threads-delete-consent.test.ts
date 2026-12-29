/**
 * A Threads account remembers whether its sign-in asked for `threads_delete`
 * (#291), so Cleanup can ask for a reconnect at preview instead of failing
 * every deletion in an approved run.
 */
import type { RequestInstance } from '@stacksjs/types'
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { networkApps } from '../../app/Services/NetworkAppService'
import { ThreadsApiError, ThreadsDriver } from '../../app/Services/Social/Drivers/ThreadsDriver'
import { threads } from '../../app/Services/Social/ThreadsService'
import { workspaceCleanupErrors, workspaceText } from '../../app/Support/Localization/workspace'
import { beginNativeNetworkConsent, launchNativeNetworkConsent, nativeNetworkConsentResult } from '../../app/Support/Social/native-network-consent'
import { finishNetworkConsent, redirectToNetworkConsent } from '../../app/Support/Social/network-oauth'

const database = db as any
const externalId = '291001'

afterEach(async () => {
  await database.deleteFrom('social_identities').where('provider', '=', 'threads').where('external_id', '=', externalId).execute()
  await networkApps.clear('threads')
})

function request(fields: Record<string, string> = {}, cookie = '', native = false): RequestInstance {
  return {
    get: (key: string) => fields[key],
    headers: new Headers({ cookie }),
    user: async () => (native ? null : { id: 7 }),
  } as unknown as RequestInstance
}

async function saveApp(threadsCleanup: boolean, engagementMetrics = false) {
  await networkApps.save('threads', { clientId: 'threads-client', clientSecret: 'threads-secret', threadsCleanup, engagementMetrics })
}

async function connect(threadsCleanup: boolean, cleanupAtCallback = threadsCleanup, options: { testOnly?: boolean } = {}): Promise<number> {
  await saveApp(threadsCleanup)
  const redirect = await redirectToNetworkConsent(request(options.testOnly ? { test: '1' } : {}), 'threads', () => threads.prepareAuthorization())
  const state = new URL(redirect.headers.get('Location')!).searchParams.get('state')!
  const cookie = redirect.headers.get('Set-Cookie')!.split(';')[0]!
  if (cleanupAtCallback !== threadsCleanup) await saveApp(cleanupAtCallback)
  const mocks = [
    spyOn(ThreadsDriver.prototype, 'exchangeCode').mockResolvedValue({ accessToken: 'short-token', expiresIn: 3600 } as any),
    spyOn(ThreadsDriver.prototype, 'exchangeLongLivedToken').mockResolvedValue({ accessToken: 'long-token', expiresIn: 5_184_000 } as any),
    spyOn(ThreadsDriver.prototype, 'resolveAccount').mockResolvedValue({ accessToken: 'long-token', threadsUserId: externalId, username: 'consent.fixture' } as any),
  ]
  try {
    const reply = await finishNetworkConsent(request({ state, code: 'consent-code' }, cookie), 'threads',
      (code, exchangeOptions) => threads.exchangeAuthorizationCode(code, exchangeOptions))
    expect(reply.headers.get('Location')).toBe(`/settings?pane=channels&threads=${options.testOnly ? 'tested' : 'connected'}`)
  }
  finally {
    for (const mock of mocks) mock.mockRestore()
  }
  const row = await database.selectFrom('social_identities').select('threads_delete_consent').where('provider', '=', 'threads').where('external_id', '=', externalId).executeTakeFirst()
  return Number(row?.threads_delete_consent ?? 0)
}

function authScopes(url: string): string[] {
  return (new URL(url).searchParams.get('scope') ?? '').split(',').filter(Boolean)
}

describe('Threads OAuth scope selection (#291)', () => {
  test('default connect requests only minimal publishing scopes without threads_delete', async () => {
    await saveApp(false, false)
    const minimal = await threads.prepareAuthorization()
    expect(minimal.requestedScopes).toEqual(['threads_basic', 'threads_content_publish'])
    expect(authScopes(minimal.url)).toEqual(['threads_basic', 'threads_content_publish'])

    await saveApp(false, true)
    const withInsights = await threads.prepareAuthorization()
    expect(withInsights.requestedScopes).toEqual(['threads_basic', 'threads_content_publish', 'threads_manage_insights'])
    expect(authScopes(withInsights.url)).toEqual(['threads_basic', 'threads_content_publish', 'threads_manage_insights'])
    expect(authScopes(withInsights.url)).not.toContain('threads_delete')
  })

  test('opt-in cleanup reconnect adds threads_delete alongside base and insights scopes', async () => {
    await saveApp(true, false)
    const cleanupOnly = await threads.prepareAuthorization()
    expect(cleanupOnly.requestedScopes).toEqual(['threads_basic', 'threads_content_publish', 'threads_delete'])
    expect(authScopes(cleanupOnly.url)).toEqual(['threads_basic', 'threads_content_publish', 'threads_delete'])

    await saveApp(true, true)
    const cleanupAndInsights = await threads.prepareAuthorization()
    expect(cleanupAndInsights.requestedScopes).toEqual(['threads_basic', 'threads_content_publish', 'threads_manage_insights', 'threads_delete'])
    expect(authScopes(cleanupAndInsights.url)).toEqual(['threads_basic', 'threads_content_publish', 'threads_manage_insights', 'threads_delete'])
  })

  test('honors THREADS_CLEANUP=true environment fallback when no network app row is stored', async () => {
    const prev = {
      id: process.env.THREADS_CLIENT_ID,
      secret: process.env.THREADS_CLIENT_SECRET,
      cleanup: process.env.THREADS_CLEANUP,
    }
    try {
      await networkApps.clear('threads')
      process.env.THREADS_CLIENT_ID = 'env-threads-id'
      process.env.THREADS_CLIENT_SECRET = 'env-threads-secret'
      process.env.THREADS_CLEANUP = 'false'
      expect((await threads.prepareAuthorization()).requestedScopes).toEqual(['threads_basic', 'threads_content_publish'])

      process.env.THREADS_CLEANUP = 'true'
      const optIn = await threads.prepareAuthorization()
      expect(optIn.requestedScopes).toEqual(['threads_basic', 'threads_content_publish', 'threads_delete'])
      expect(authScopes(optIn.url)).toContain('threads_delete')
    }
    finally {
      if (prev.id === undefined) delete process.env.THREADS_CLIENT_ID
      else process.env.THREADS_CLIENT_ID = prev.id
      if (prev.secret === undefined) delete process.env.THREADS_CLIENT_SECRET
      else process.env.THREADS_CLIENT_SECRET = prev.secret
      if (prev.cleanup === undefined) delete process.env.THREADS_CLEANUP
      else process.env.THREADS_CLEANUP = prev.cleanup
    }
  })
})

describe('Threads callback scope validation (#291)', () => {
  test.each([
    ['invalid_scope', 'Invalid Scopes: threads_delete. This message is only shown to developers.'],
    ['invalid_scope', 'Invalid Scope: threads_delete'],
    ['invalid_scope', 'Invalid Scopes: threads_basic, threads_delete'],
    ['unauthorized_scope_error', 'Missing permission: threads_delete'],
  ])('names threads_delete for %s (%s) without exchanging a code', async (errorCode, description) => {
    await saveApp(true)
    const redirect = await redirectToNetworkConsent(request(), 'threads', () => threads.prepareAuthorization())
    const state = new URL(redirect.headers.get('Location')!).searchParams.get('state')!
    const cookie = redirect.headers.get('Set-Cookie')!.split(';')[0]!
    const exchange = mock(async () => {})

    const reply = await finishNetworkConsent(request({
      state,
      error: errorCode,
      error_description: description,
    }, cookie), 'threads', exchange)

    const destination = new URL(reply.headers.get('Location')!, 'https://postline.example')
    expect(destination.searchParams.get('threads')).toBe('error')
    expect(destination.searchParams.get('message')).toBe(
      workspaceText('workspace.networkConsent.unauthorizedScopeNamed', { network: 'Threads', scope: 'threads_delete' }),
    )
    expect(exchange).not.toHaveBeenCalled()
  })
})

describe('Threads delete consent tracking and cleanup gating (#291)', () => {
  test('a sign-in with Cleanup off records no delete grant and exposes threadsDeleteConsent false', async () => {
    expect(await connect(false)).toBe(0)
    const account = (await threads.status()).accounts.find(entry => entry.handle === 'consent.fixture')
    expect(account).toMatchObject({ connected: true, threadsDeleteConsent: false })
    await expect(threads.purgeAdapter(account?.id)).rejects.toThrow(workspaceCleanupErrors.threadsDeletePermission)
  })

  test('a sign-in with Cleanup on records the delete grant, exposes threadsDeleteConsent true, and reconnecting without it clears it', async () => {
    expect(await connect(true)).toBe(1)
    const enabledAccount = (await threads.status()).accounts.find(entry => entry.handle === 'consent.fixture')!
    expect(enabledAccount).toMatchObject({ connected: true, threadsDeleteConsent: true })
    expect((await threads.purgeAdapter(enabledAccount.id)).identityId).toBe(enabledAccount.id)

    expect(await connect(false)).toBe(0)
    const minimalAccount = (await threads.status()).accounts.find(entry => entry.handle === 'consent.fixture')
    expect(minimalAccount).toMatchObject({ connected: true, threadsDeleteConsent: false })
  })

  test('turning Cleanup on after a minimal sign-in still gates purgeAdapter until opt-in reconnect completes', async () => {
    expect(await connect(false)).toBe(0)
    const account = (await threads.status()).accounts.find(entry => entry.handle === 'consent.fixture')!
    await saveApp(true)
    expect((await threads.status()).accounts.find(entry => entry.id === account.id)?.threadsDeleteConsent).toBe(false)
    await expect(threads.purgeAdapter(account.id)).rejects.toThrow(workspaceCleanupErrors.threadsDeletePermission)

    expect(await connect(true)).toBe(1)
    expect((await threads.status()).accounts.find(entry => entry.id === account.id)?.threadsDeleteConsent).toBe(true)
    expect((await threads.purgeAdapter(account.id)).identityId).toBe(account.id)
  })

  test('a connection test (?test=1) does not overwrite existing delete consent', async () => {
    expect(await connect(true)).toBe(1)
    expect(await connect(false, false, { testOnly: true })).toBe(1)
  })

  test('disconnecting clears threads_delete_consent on the revoked row', async () => {
    expect(await connect(true)).toBe(1)
    const account = (await threads.status()).accounts.find(entry => entry.handle === 'consent.fixture')!
    const revoked = await threads.disconnect(account.id)
    expect(revoked).toMatchObject({ connected: false, authStatus: 'revoked', threadsDeleteConsent: false })
    const row = await database.selectFrom('social_identities').select('threads_delete_consent').where('id', '=', account.id).executeTakeFirst()
    expect(Number(row?.threads_delete_consent ?? 0)).toBe(0)
  })

  test('changing Cleanup while the consent page is open does not change what was requested', async () => {
    expect(await connect(false, true)).toBe(0)
    expect(await connect(true, false)).toBe(1)
  })

  test('desktop native consent preserves requested threads_delete scopes when the toggle flips mid-consent', async () => {
    const prev = {
      appUrl: process.env.APP_URL,
      desktop: process.env.POSTLINE_DESKTOP_AGENT,
    }
    process.env.APP_URL = 'http://127.0.0.1:38491'
    process.env.POSTLINE_DESKTOP_AGENT = '1'
    const mocks = [
      spyOn(ThreadsDriver.prototype, 'exchangeCode').mockResolvedValue({ accessToken: 'desktop-short', expiresIn: 3600 } as any),
      spyOn(ThreadsDriver.prototype, 'exchangeLongLivedToken').mockResolvedValue({ accessToken: 'desktop-long', expiresIn: 5_184_000 } as any),
      spyOn(ThreadsDriver.prototype, 'resolveAccount').mockResolvedValue({ accessToken: 'desktop-long', threadsUserId: externalId, username: 'consent.fixture' } as any),
    ]
    try {
      await saveApp(true)
      const authorization = await threads.prepareAuthorization()
      const begun = beginNativeNetworkConsent('threads', authorization, false)
      const launched = await launchNativeNetworkConsent(begun.id)
      expect(launched).toBeDefined()
      const state = new URL(launched!.url).searchParams.get('state')!
      const cookie = (launched!.cookie ?? '').split(';')[0]!

      // Flip Cleanup off in settings while the system browser tab is open.
      await saveApp(false)

      const callbackReply = await finishNetworkConsent(request({ state, code: 'desktop-code' }, cookie, true), 'threads',
        (code, exchangeOptions) => threads.exchangeAuthorizationCode(code, exchangeOptions))
      expect(callbackReply.status).toBe(200)

      const handoff = await nativeNetworkConsentResult(begun.id).json() as { data: { state: string, location: string } }
      expect(handoff.data).toEqual({ state: 'complete', location: '/settings?pane=channels&threads=connected' })

      const row = await database.selectFrom('social_identities').select('threads_delete_consent').where('provider', '=', 'threads').where('external_id', '=', externalId).executeTakeFirst()
      expect(Number(row?.threads_delete_consent ?? 0)).toBe(1)
    }
    finally {
      for (const m of mocks) m.mockRestore()
      if (prev.appUrl === undefined) delete process.env.APP_URL
      else process.env.APP_URL = prev.appUrl
      if (prev.desktop === undefined) delete process.env.POSTLINE_DESKTOP_AGENT
      else process.env.POSTLINE_DESKTOP_AGENT = prev.desktop
    }
  })

  test('a stale permission refusal does not clear consent after a reconnect', async () => {
    await connect(true)
    const previous = await threads.purgeAdapter()
    const network = Promise.withResolvers<void>()
    const remove = spyOn(ThreadsDriver.prototype, 'deletePost').mockReturnValueOnce(network.promise)
    try {
      const deletion = previous.deletePost({ uri: '291002' })
      expect(remove).toHaveBeenCalledTimes(1)
      // A reconnect rotates the stored credential even if Meta returns the same token.
      await connect(true)
      network.reject(new ThreadsApiError('Threads refused deletion', 403, '{"error":{"message":"Missing permission: threads_delete"}}'))
      await expect(deletion).rejects.toThrow(workspaceCleanupErrors.threadsDeletePermission)
      expect((await threads.purgeAdapter()).identityId).toBe(previous.identityId)
    }
    finally {
      network.resolve()
      remove.mockRestore()
    }
  })
})
