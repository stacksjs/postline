/**
 * A Threads account remembers whether its sign-in asked for `threads_delete`
 * (#291), so Cleanup can ask for a reconnect at preview instead of failing
 * every deletion in an approved run.
 */
import type { RequestInstance } from '@stacksjs/types'
import { afterEach, expect, spyOn, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { networkApps } from '../../app/Services/NetworkAppService'
import { ThreadsApiError, ThreadsDriver } from '../../app/Services/Social/Drivers/ThreadsDriver'
import { threads } from '../../app/Services/Social/ThreadsService'
import { workspaceCleanupErrors } from '../../app/Support/Localization/workspace'
import { finishNetworkConsent, redirectToNetworkConsent } from '../../app/Support/Social/network-oauth'

const database = db as any
const externalId = '291001'

afterEach(async () => {
  await database.deleteFrom('social_identities').where('provider', '=', 'threads').where('external_id', '=', externalId).execute()
  await networkApps.clear('threads')
})

function request(fields: Record<string, string> = {}, cookie = ''): RequestInstance {
  return {
    get: (key: string) => fields[key],
    headers: new Headers({ cookie }),
    user: async () => ({ id: 7 }),
  } as unknown as RequestInstance
}

async function saveApp(threadsCleanup: boolean) {
  await networkApps.save('threads', { clientId: 'threads-client', clientSecret: 'threads-secret', threadsCleanup })
}

async function connect(threadsCleanup: boolean, cleanupAtCallback = threadsCleanup): Promise<number> {
  await saveApp(threadsCleanup)
  const redirect = await redirectToNetworkConsent(request(), 'threads', () => threads.prepareAuthorization())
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
      (code, options) => threads.exchangeAuthorizationCode(code, options))
    expect(reply.headers.get('Location')).toBe('/settings?pane=channels&threads=connected')
  }
  finally {
    for (const mock of mocks) mock.mockRestore()
  }
  const row = await database.selectFrom('social_identities').select('threads_delete_consent').where('provider', '=', 'threads').where('external_id', '=', externalId).executeTakeFirst()
  return Number(row?.threads_delete_consent)
}

test('a sign-in with Cleanup off records no delete grant', async () => {
  expect(await connect(false)).toBe(0)
})

test('a sign-in with Cleanup on records the delete grant, and reconnecting without it clears it', async () => {
  expect(await connect(true)).toBe(1)
  expect(await connect(false)).toBe(0)
})

test('changing Cleanup while the consent page is open does not change what was requested', async () => {
  expect(await connect(false, true)).toBe(0)
  expect(await connect(true, false)).toBe(1)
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
