/**
 * A Threads account remembers whether its sign-in asked for `threads_delete`
 * (#291), so Cleanup can ask for a reconnect at preview instead of failing
 * every deletion in an approved run.
 */
import { afterEach, expect, spyOn, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { networkApps } from '../../app/Services/NetworkAppService'
import { ThreadsDriver } from '../../app/Services/Social/Drivers/ThreadsDriver'
import { threads } from '../../app/Services/Social/ThreadsService'

const database = db as any
const externalId = '291001'

afterEach(async () => {
  await database.deleteFrom('social_identities').where('provider', '=', 'threads').where('external_id', '=', externalId).execute()
  await networkApps.clear('threads')
})

async function connect(threadsCleanup: boolean): Promise<number> {
  await networkApps.save('threads', { clientId: 'threads-client', clientSecret: 'threads-secret', threadsCleanup })
  const mocks = [
    spyOn(ThreadsDriver.prototype, 'exchangeCode').mockResolvedValue({ accessToken: 'short-token', expiresIn: 3600 } as any),
    spyOn(ThreadsDriver.prototype, 'exchangeLongLivedToken').mockResolvedValue({ accessToken: 'long-token', expiresIn: 5_184_000 } as any),
    spyOn(ThreadsDriver.prototype, 'resolveAccount').mockResolvedValue({ accessToken: 'long-token', threadsUserId: externalId, username: 'consent.fixture' } as any),
  ]
  try {
    await threads.exchangeAuthorizationCode('consent-code')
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
