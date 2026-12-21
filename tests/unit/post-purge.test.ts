import { describe, expect, spyOn, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { networkApps } from '../../app/Services/NetworkAppService'
import { ThreadsApiError, ThreadsDriver } from '../../app/Services/Social/Drivers/ThreadsDriver'
import { upsertIdentityRow } from '../../app/Services/Social/identities'
import { ensureAccount } from '../../app/Services/Social/support'
import { PurgeService, postPurge, PURGEABLE_PROVIDERS, purgeConfirmationFor, readPreviewToken } from '../../app/Services/Social/PurgeService'
import { workspaceCleanupErrors, workspaceLocale, workspaceText } from '../../app/Support/Localization/workspace'

/**
 * Purge safeguards. The per-provider delete and enumeration calls moved into
 * `@stacksjs/socials` and are pinned by its own suite
 * (stacks/tests/unit/socials-deletion.test.ts); what belongs here is the
 * app-level policy around them — what may be purged, and what has to be true
 * before anything is deleted.
 */

describe('purge safeguards', () => {
  test('only providers whose API can delete are purgeable', () => {
    expect(PURGEABLE_PROVIDERS).toEqual(['bluesky', 'twitter', 'mastodon', 'linkedin', 'threads', 'reddit'])
    // Neither can delete a feed post through its API at all.
    expect(PURGEABLE_PROVIDERS).not.toContain('instagram')
  })

  test('the blog is never purgeable', () => {
    // Those posts are managed from the blog itself, and deleting an essay is
    // not the same decision as clearing a feed.
    expect(PURGEABLE_PROVIDERS).not.toContain('blog')
  })

  test('refuses to execute without a preview, whatever phrase is sent', async () => {
    for (const confirmation of ['', 'DELETE ALL POSTS', 'DELETE 0 POSTS', 'yes'])
      await expect(postPurge.purge({ scope: 'all', confirmation })).rejects.toThrow(workspaceCleanupErrors.previewRequired)
  })

  test('rejects an unknown provider before doing anything', async () => {
    await expect(postPurge.preview({ providers: ['myspace' as any] })).rejects.toThrow(workspaceText('workspace.cleanupErrors.unknownNetworks', { providers: 'myspace' }))
  })

  test('reports why an unsupported provider is skipped instead of deleting', async () => {
    const result = await postPurge.preview({ providers: ['instagram'], scope: 'all' })
    const instagram = result.providers[0]

    expect(result.dryRun).toBe(true)
    expect(result.deleted).toBe(0)
    expect(instagram?.supported).toBe(false)
    expect(instagram?.matched).toBe(0)
    expect(instagram?.skippedReason).toContain('Instagram')
  })

  test('a preview never deletes, whatever the scope', async () => {
    for (const scope of ['tracked', 'all'] as const) {
      const result = await postPurge.preview({ providers: ['threads'], scope })
      expect(result.dryRun).toBe(true)
      expect(result.deleted).toBe(0)
      expect(result.failed).toBe(0)
    }
  })
})


/** A connected account with `count` posts, which records what was deleted. */
function fakeNetwork(count: number, provider = 'bluesky') {
  const posts = Array.from({ length: count }, (_, index) => ({ uri: `at://me/post/${index}`, cid: `c${index}`, postedAt: '2020-01-01T00:00:00Z' }))
  const deleted: string[] = []
  const service = new PurgeService() as any
  service.deleteDelayMs = 0
  service.accountsFor = async () => [{ id: 1, isDefault: true }]
  service.adapterFor = async () => ({
    provider,
    identityId: 1,
    handle: 'me.example.com',
    listPage: async (cursor?: string) => cursor ? { posts: [] } : { posts: posts.filter(post => !deleted.includes(post.uri)), cursor: 'next' },
    deletePost: async (ref: { uri: string }) => { deleted.push(ref.uri) },
  })
  return { service: service as PurgeService, posts, deleted }
}

describe('a run acts on the preview the owner saw', () => {
  test('a partial provider listing stays marked as partial in the preview and run', async () => {
    const { service, deleted } = fakeNetwork(2, 'twitter')
    const internal = service as any
    const adapter = await internal.adapterFor()
    internal.adapterFor = async () => ({
      ...adapter,
      transport: 'browser',
      listPage: async () => ({ posts: (await adapter.listPage()).posts, truncated: true }),
    })

    const preview = await service.preview({ providers: ['twitter'], scope: 'all' })
    expect(preview.matched).toBe(2)
    expect(preview.providers[0]?.truncated).toBe(true)

    const result = await service.purge({
      providers: ['twitter'],
      scope: 'all',
      confirmation: preview.confirmation,
      previewToken: preview.previewToken,
    })
    expect(result.providers[0]?.truncated).toBe(true)
    expect(deleted).toHaveLength(2)
  })

  test('the phrase is the previewed count, and the run sends the preview back', async () => {
    const { service, deleted } = fakeNetwork(3)
    const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })
    expect(preview.matched).toBe(3)
    expect(preview.confirmation).toBe('DELETE 3 POSTS')
    expect(preview.previewToken).toBeString()

    await expect(service.purge({ providers: ['bluesky'], scope: 'all', confirmation: 'DELETE ALL POSTS', previewToken: preview.previewToken })).rejects.toThrow(workspaceText('workspace.cleanupErrors.confirmPhrase', { phrase: preview.confirmation }))
    expect(deleted).toEqual([])

    const result = await service.purge({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })
    expect(result.deleted).toBe(3)
  })

  test('posts added after the preview are not deleted', async () => {
    const network = fakeNetwork(2)
    const preview = await network.service.preview({ providers: ['bluesky'], scope: 'all' })
    network.posts.unshift({ uri: 'at://me/post/new', cid: 'cnew', postedAt: '2020-01-01T00:00:00Z' })

    const input = { providers: ['bluesky' as const], scope: 'all' as const, confirmation: preview.confirmation, previewToken: preview.previewToken }
    const result = await network.service.purge(input)

    expect(result.deleted).toBe(2)
    expect(network.deleted).toEqual(['at://me/post/0', 'at://me/post/1'])
    await expect(network.service.purge(input)).rejects.toThrow(workspaceCleanupErrors.previewUsed)
    expect(network.deleted).toHaveLength(2)
  })

  test('a confirmed cleanup keeps the previewed account even if the default changes', async () => {
    const { service, deleted } = fakeNetwork(1)
    const internal = service as any
    const originalAdapter = internal.adapterFor
    const selected: number[] = []
    internal.adapterFor = async (provider: string, identityId: number) => {
      selected.push(identityId)
      return { ...await originalAdapter(provider), identityId }
    }
    const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })
    internal.accountsFor = async () => [{ id: 2, isDefault: true }, { id: 1, isDefault: false }]
    await service.purge({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })
    expect(selected).toEqual([1, 1])
    expect(deleted).toHaveLength(1)
  })

  test('a full cleanup reconciles only targets that the network confirmed deleted', async () => {
    const database = db as any
    const tag = crypto.randomUUID()
    const identity = await database.insertInto('social_identities').values({
      uuid: crypto.randomUUID(), provider: 'bluesky', handle: `${tag}.bsky.social`, auth_status: 'connected',
    }).returning('id').executeTakeFirstOrThrow()
    const accountId = await ensureAccount()
    const refs = ['deleted', 'refused', 'unlisted'].map(name => `at://${tag}/${name}`)
    const postIds = []
    for (const uri of refs) {
      const post = await database.insertInto('posts').values({
        uuid: crypto.randomUUID(), body: uri, timezone: 'UTC', source: 'composer', status: 'published', account_id: accountId,
      }).returning('id').executeTakeFirstOrThrow()
      postIds.push(post.id)
      await database.insertInto('post_targets').values({
        uuid: crypto.randomUUID(), provider: 'bluesky', remote_uri: uri, status: 'published', post_id: post.id, social_identity_id: identity.id,
      }).execute()
    }
    const { service } = fakeNetwork(0)
    const internal = service as any
    internal.accountsFor = async () => [{ id: identity.id, isDefault: true }]
    internal.adapterFor = async () => ({
      provider: 'bluesky', identityId: identity.id, handle: `${tag}.bsky.social`,
      listPage: async () => ({ posts: refs.slice(0, 2).map(uri => ({ uri })) }),
      deletePost: async ({ uri }: { uri: string }) => {
        if (uri === refs[1]) throw new Error('The network refused this post.')
      },
    })

    try {
      const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })
      const result = await service.purge({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })
      expect(result.deleted).toBe(1)
      expect(result.failed).toBe(1)
      const targets = await database.selectFrom('post_targets').select('remote_uri').where('post_id', 'in', postIds).orderBy('id', 'asc').execute()
      expect(targets).toEqual([{ remote_uri: refs[1] }, { remote_uri: refs[2] }])
      expect(await database.selectFrom('posts').select('id').where('id', 'in', postIds).orderBy('id', 'asc').execute())
        .toEqual([{ id: postIds[1] }, { id: postIds[2] }])
    }
    finally {
      await database.deleteFrom('post_targets').where('post_id', 'in', postIds).execute()
      await database.deleteFrom('posts').where('id', 'in', postIds).execute()
      await database.deleteFrom('social_identities').where('id', '=', identity.id).execute()
    }
  })

  test('the preview cap applies across all connected accounts', async () => {
    const { service } = fakeNetwork(1100)
    const internal = service as any
    const originalAdapter = internal.adapterFor
    internal.accountsFor = async () => [{ id: 1, isDefault: true }, { id: 2, isDefault: false }]
    internal.adapterFor = async (provider: string, identityId: number) => ({ ...await originalAdapter(provider), identityId })
    const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })
    expect(preview.matched).toBe(2000)
    expect(preview.providers.map(result => result.matched)).toEqual([1100, 900])
    expect(preview.providers[1]?.truncated).toBe(true)
  })

  test('a preview of another selection, an old one, or a forged one is refused', () => {
    const service = new PurgeService() as any
    const expected = { scope: 'all' as const, providers: ['bluesky'], olderThanDays: null }
    const sign = (claims: Record<string, unknown>) => {
      const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
      return `${body}.${new Bun.CryptoHasher('sha256', process.env.APP_KEY || 'x').update(body).digest('base64url')}`
    }
    void service
    const fresh = { scope: 'all', providers: ['bluesky'], olderThanDays: null, matched: 5, issuedAt: Date.now() }

    expect(readPreviewToken(sign(fresh), expected).matched).toBe(5)
    expect(() => readPreviewToken(sign({ ...fresh, providers: ['twitter'] }), expected)).toThrow(workspaceCleanupErrors.selectionChanged)
    expect(() => readPreviewToken(sign({ ...fresh, issuedAt: Date.now() - 16 * 60_000 }), expected)).toThrow(workspaceCleanupErrors.previewOld)
    expect(() => readPreviewToken(`${sign(fresh).split('.')[0]}.forged`, expected)).toThrow(workspaceCleanupErrors.previewUnknown)
    expect(() => readPreviewToken('', expected)).toThrow(workspaceCleanupErrors.previewRequired)
  })
})

describe('a run in the background', () => {
  async function settle(service: PurgeService, runId: string) {
    for (let tick = 0; tick < 200; tick++) {
      const progress = service.progress(runId)!
      if (progress.status !== 'running') return progress
      await Bun.sleep(25)
    }
    throw new Error('the run did not finish')
  }

  test('answers at once, reports progress, and finishes with the result', async () => {
    const { service, deleted } = fakeNetwork(3)
    expect(service.activeProgress()).toBeNull()
    const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })

    const started = service.start({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })
    expect(started.status).toBe('running')
    expect(started.limit).toBe(3)
    expect(service.activeProgress()?.runId).toBe(started.runId)

    const done = await settle(service, started.runId)
    expect(done.status).toBe('completed')
    expect(service.activeProgress()).toBeNull()
    expect(done.deleted).toBe(3)
    expect(done.result!.deleted).toBe(3)
    expect(deleted).toHaveLength(3)
  }, 30_000)

  test('a second run while one is going is refused at once', async () => {
    const { service } = fakeNetwork(3)
    const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })
    const first = service.start({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })

    expect(() => service.start({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })).toThrow(workspaceCleanupErrors.runInProgress)
    await settle(service, first.runId)
  }, 30_000)

  test('an automatic cleanup cannot overlap a confirmed API cleanup', async () => {
    const manual = fakeNetwork(3)
    const scheduled = fakeNetwork(3)
    const preview = await manual.service.preview({ providers: ['bluesky'], scope: 'all' })
    const running = manual.service.start({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })
    await expect(scheduled.service.purgeOlderThan({ providers: ['bluesky'], scope: 'all', olderThanDays: 30 })).rejects.toThrow(workspaceCleanupErrors.runInProgress)
    expect(scheduled.deleted).toEqual([])
    expect((await settle(manual.service, running.runId)).deleted).toBe(3)
  })

  test('a local reconciliation failure keeps Cleanup claimed until another network settles', async () => {
    const { service } = fakeNetwork(1)
    const scheduled = fakeNetwork(1)
    const internal = service as any
    const adapter = internal.adapterFor
    const pendingDelete = Promise.withResolvers<void>()
    const finishDelete = Promise.withResolvers<void>()
    const reconciliationFailed = Promise.withResolvers<void>()
    const failure = new Error('fixture local reconciliation failed')
    const attempts: string[] = []
    internal.accountsFor = async (provider: string) => [{ id: provider === 'bluesky' ? 1 : 2, isDefault: true }]
    internal.adapterFor = async (provider: string, identityId: number) => ({
      ...await adapter(provider),
      identityId,
      listPage: async () => ({
        posts: (provider === 'mastodon' ? [1, 2] : [1]).map(id => ({ uri: `https://${provider}.example/post/${id}` })),
      }),
      deletePost: async ({ uri }: { uri: string }) => {
        attempts.push(uri)
        if (provider === 'mastodon') {
          pendingDelete.resolve()
          await finishDelete.promise
        }
        else await pendingDelete.promise
      },
    })
    internal.removeLocal = async (identityId: number) => {
      if (identityId === 1) {
        reconciliationFailed.resolve()
        throw failure
      }
      return 0
    }

    const selection = { providers: ['bluesky' as const, 'mastodon' as const], scope: 'all' as const }
    const preview = await service.preview(selection)
    const running = service.start({ ...selection, confirmation: preview.confirmation, previewToken: preview.previewToken })
    try {
      await reconciliationFailed.promise
      // Let the failed provider's rejection propagate while the other delete is still pending.
      await new Promise<void>(resolve => setImmediate(resolve))
      expect(service.progress(running.runId)?.status).toBe('running')
      const before = scheduled.service.purgeOlderThan({ providers: ['bluesky'], scope: 'all', olderThanDays: 1 })
      await expect(before).rejects.toThrow(workspaceCleanupErrors.runInProgress)
      expect(scheduled.deleted).toEqual([])
    }
    finally {
      finishDelete.resolve()
      await settle(service, running.runId)
    }
    expect(service.progress(running.runId)).toMatchObject({ status: 'failed', error: failure.message, deleted: 2 })
    expect(attempts.sort()).toEqual(['https://bluesky.example/post/1', 'https://mastodon.example/post/1'])
  }, 30_000)

  test('stopping it leaves the rest of the posts alone', async () => {
    const { service, deleted } = fakeNetwork(6)
    // The real pause between deletes, so there is time to stop after the first.
    ;(service as any).deleteDelayMs = 250
    const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })
    const started = service.start({ providers: ['bluesky'], scope: 'all', confirmation: preview.confirmation, previewToken: preview.previewToken })

    // Deletions are a quarter second apart; stop after the first.
    while (service.progress(started.runId)!.deleted < 1) await Bun.sleep(10)
    expect(service.cancel(started.runId)).toBe(true)
    const done = await settle(service, started.runId)

    expect(done.status).toBe('cancelled')
    expect(deleted.length).toBeLessThan(6)
    expect(service.cancel(started.runId)).toBe(false)
  }, 30_000)

  test('a run with the wrong phrase never starts', () => {
    const { service } = fakeNetwork(1)
    expect(() => service.start({ providers: ['bluesky'], scope: 'all', confirmation: 'DELETE ALL POSTS' })).toThrow(workspaceCleanupErrors.previewRequired)
  })
})

describe('a network with a daily cap', () => {
  test('confirmed Threads Cleanup preserves a refused post and uses the reconnected account', async () => {
    const database = db as any
    const handle = 'postline-threads-delete-fixture'
    const externalId = '204804'
    const connection = { handle, external_id: externalId, auth_status: 'connected' as const }
    await networkApps.save('threads', { clientId: 'threads-client', clientSecret: 'threads-secret', threadsCleanup: true })
    // Connected with Cleanup on, so Postline expects the grant (#291).
    const identity = await upsertIdentityRow('threads', { externalId }, { ...connection, access_token: 'publishing-fixture-token', threads_delete_consent: true })
    const accountId = await ensureAccount()
    const uri = '204805'
    const post = await database.insertInto('posts').values({
      uuid: crypto.randomUUID(), body: 'Threads cleanup fixture', timezone: 'UTC', source: 'composer', status: 'published', account_id: accountId,
    }).returning('id').executeTakeFirstOrThrow()
    const target = await database.insertInto('post_targets').values({
      uuid: crypto.randomUUID(), provider: 'threads', remote_uri: uri, status: 'published', post_id: post.id, social_identity_id: identity.id,
    }).returning('id').executeTakeFirstOrThrow()
    const remove = spyOn(ThreadsDriver.prototype, 'deletePost').mockRejectedValueOnce(
      new ThreadsApiError('Threads refused deletion', 403, '{"error":{"message":"Missing permission: threads_delete"}}'),
    ).mockResolvedValueOnce()
    const scope = { providers: ['threads' as const], identityIds: [Number(identity.id)], scope: 'tracked' as const }
    try {
      const preview = await postPurge.preview(scope)
      expect(preview.providers[0]).toMatchObject({ matched: 1, dailyLimit: { limit: 100, remaining: 100 } })
      await expect(postPurge.purge({ ...scope, previewToken: preview.previewToken, confirmation: 'wrong' })).rejects.toThrow()
      expect(remove).not.toHaveBeenCalled()

      // Meta refuses: the grant was declined at consent or removed since.
      const denied = await postPurge.purge({ ...scope, previewToken: preview.previewToken, confirmation: preview.confirmation })
      expect(denied).toMatchObject({ deleted: 0, failed: 1 })
      expect(denied.providers[0]?.errors).toContain(`${uri}: ${workspaceCleanupErrors.threadsDeletePermission}`)
      expect(await database.selectFrom('post_targets').select('id').where('id', '=', target.id).executeTakeFirst()).toEqual({ id: target.id })

      // The next preview asks for the reconnect before anything is approved.
      const blocked = await postPurge.preview(scope)
      expect(blocked.providers[0]).toMatchObject({ matched: 0, skippedReason: workspaceCleanupErrors.threadsDeletePermission })

      await upsertIdentityRow('threads', { externalId }, { ...connection, access_token: 'deletion-fixture-token', threads_delete_consent: true })
      const retry = await postPurge.preview(scope)
      expect((await postPurge.purge({ ...scope, previewToken: retry.previewToken, confirmation: retry.confirmation })).deleted).toBe(1)
      expect(remove.mock.calls).toEqual([
        [expect.objectContaining({ accessToken: 'publishing-fixture-token' }), { uri, cid: undefined }],
        [expect.objectContaining({ accessToken: 'deletion-fixture-token' }), { uri, cid: undefined }],
      ])
      expect(await database.selectFrom('post_targets').select('id').where('id', '=', target.id).executeTakeFirst()).toBeUndefined()
    }
    finally {
      remove.mockRestore()
      await networkApps.clear('threads')
      await database.deleteFrom('purge_runs').where('provider', '=', 'threads').where('handle', '=', handle).execute()
      await database.deleteFrom('post_targets').where('id', '=', target.id).execute()
      await database.deleteFrom('posts').where('id', '=', post.id).execute()
      await database.deleteFrom('social_identities').where('id', '=', identity.id).execute()
    }
  })

  test('Threads Cleanup preview names the missing grant before anything is approved', async () => {
    const database = db as any
    const externalId = '204806'
    const identity = await upsertIdentityRow('threads', { externalId }, {
      handle: 'postline-threads-grant-fixture', external_id: externalId, auth_status: 'connected', access_token: 'fixture', threads_delete_consent: false,
    })
    const remove = spyOn(ThreadsDriver.prototype, 'deletePost')
    const scope = { providers: ['threads' as const], identityIds: [Number(identity.id)], scope: 'tracked' as const }
    try {
      // Cleanup off in Channels.
      expect((await postPurge.preview(scope)).providers[0]).toMatchObject({ connected: false, skippedReason: workspaceCleanupErrors.threadsDeletePermission })
      // Cleanup on, but this account connected before it was.
      await networkApps.save('threads', { clientId: 'threads-client', clientSecret: 'threads-secret', threadsCleanup: true })
      expect((await postPurge.preview(scope)).providers[0]).toMatchObject({ connected: false, skippedReason: workspaceCleanupErrors.threadsDeletePermission })
      expect(remove).not.toHaveBeenCalled()
    }
    finally {
      remove.mockRestore()
      await networkApps.clear('threads')
      await database.deleteFrom('purge_runs').where('provider', '=', 'threads').where('handle', '=', 'postline-threads-grant-fixture').execute()
      await database.deleteFrom('social_identities').where('id', '=', identity.id).execute()
    }
  })

  test('Threads deletes no more than what is left of its 100 a day, and says so', async () => {
    await (db as any).insertInto('purge_runs').values({
      uuid: crypto.randomUUID(),
      provider: 'threads',
      handle: 'me.example.com',
      scope: 'tracked',
      mode: 'execute',
      status: 'completed',
      matched_count: 30,
      deleted_count: 30,
      failed_count: 0,
      created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    }).execute()

    const network = fakeNetwork(150, 'threads')
    const preview = await network.service.preview({ providers: ['threads'], scope: 'all' })
    const row = preview.providers[0]!

    expect(row.dailyLimit).toEqual({ limit: 100, remaining: 70 })
    expect(row.matched).toBe(70)
    expect(row.truncated).toBe(true)

    const result = await network.service.purge({ providers: ['threads'], scope: 'all', confirmation: purgeConfirmationFor(70), previewToken: preview.previewToken })
    expect(result.deleted).toBe(70)
    expect(network.deleted).toHaveLength(70)
  })
})

describe('delete pacing per network (#136)', () => {
  test('X is paced to its 50 deletes per 15 minutes; others keep the default pause', async () => {
    const { deletePause } = await import('../../app/Services/Social/PurgeService')
    expect(deletePause('twitter')).toBe(18_000)
    expect(deletePause('twitter', 250, 'browser')).toBe(2_000)
    expect(deletePause('bluesky')).toBe(250)
    expect(deletePause('mastodon', 400)).toBe(400)
  })
})

describe('per-account selection, batch deletes, and rate-limit retries', () => {
  test('filters preview and execution to selected identityIds and rejects mismatched tokens', async () => {
    const deleted: Array<{ id: number, uri: string }> = []
    const service = new PurgeService() as any
    service.deleteDelayMs = 0
    service.accountsFor = async () => [
      { id: 10, isDefault: true },
      { id: 20, isDefault: false },
    ]
    service.adapterFor = async (_provider: string, identityId: number) => ({
      provider: 'bluesky',
      identityId,
      handle: identityId === 10 ? 'first.bsky.social' : 'second.bsky.social',
      listPage: async (cursor?: string) => cursor
        ? { posts: [] }
        : { posts: [{ uri: `at://did:${identityId}/post/1`, postedAt: '2025-01-01T00:00:00Z' }] },
      deletePost: async (ref: { uri: string }) => { deleted.push({ id: identityId, uri: ref.uri }) },
    })

    const preview = await service.preview({ providers: ['bluesky'], identityIds: [20], scope: 'all' })
    expect(preview.matched).toBe(1)
    expect(preview.providers).toHaveLength(1)
    expect(preview.providers[0]).toMatchObject({ identityId: 20, handle: 'second.bsky.social', matched: 1 })

    await expect(service.purge({
      providers: ['bluesky'],
      identityIds: [10],
      scope: 'all',
      confirmation: preview.confirmation,
      previewToken: preview.previewToken,
    })).rejects.toThrow(workspaceCleanupErrors.selectionChanged)

    const result = await service.purge({
      providers: ['bluesky'],
      identityIds: [20],
      scope: 'all',
      confirmation: preview.confirmation,
      previewToken: preview.previewToken,
    })
    expect(result.deleted).toBe(1)
    expect(deleted).toEqual([{ id: 20, uri: 'at://did:20/post/1' }])
  })

  test('uses batch deletePosts when available and falls back to per-post delete on batch error', async () => {
    const batchCalls: number[] = []
    const singleCalls: string[] = []
    const service = new PurgeService() as any
    service.deleteDelayMs = 0
    service.accountsFor = async () => [{ id: 1, isDefault: true }]
    const posts = Array.from({ length: 105 }, (_, i) => ({
      uri: `at://did:me/app.bsky.feed.post/${i}`,
      postedAt: '2025-01-01T00:00:00Z',
    }))
    service.adapterFor = async () => ({
      provider: 'bluesky',
      identityId: 1,
      handle: 'batch.bsky.social',
      listPage: async (cursor?: string) => cursor ? { posts: [] } : { posts },
      deletePosts: async (refs: Array<{ uri: string }>) => {
        batchCalls.push(refs.length)
        if (refs.length === 5) throw new Error('batch rejected')
      },
      deletePost: async (ref: { uri: string }) => { singleCalls.push(ref.uri) },
    })

    const preview = await service.preview({ providers: ['bluesky'], scope: 'all' })
    expect(preview.matched).toBe(105)
    const result = await service.purge({
      providers: ['bluesky'],
      scope: 'all',
      confirmation: preview.confirmation,
      previewToken: preview.previewToken,
    })
    expect(result.deleted).toBe(105)
    expect(result.failed).toBe(0)
    expect(batchCalls).toEqual([100, 5])
    expect(singleCalls).toHaveLength(5)
  })

  test('retries transient 429 rate-limit errors honoring retryAfterMs', async () => {
    let attempts = 0
    const service = new PurgeService() as any
    service.deleteDelayMs = 0
    service.accountsFor = async () => [{ id: 1, isDefault: true }]
    service.adapterFor = async () => ({
      provider: 'linkedin',
      identityId: 1,
      handle: 'chris',
      listPage: async (cursor?: string) => cursor
        ? { posts: [] }
        : { posts: [{ uri: 'urn:li:share:1', postedAt: '2025-01-01T00:00:00Z' }] },
      deletePost: async () => {
        attempts += 1
        if (attempts < 3) throw Object.assign(new Error('Rate limited'), { status: 429, retryAfterMs: 10 })
      },
    })

    const preview = await service.preview({ providers: ['linkedin'], scope: 'all' })
    const result = await service.purge({
      providers: ['linkedin'],
      scope: 'all',
      confirmation: preview.confirmation,
      previewToken: preview.previewToken,
    })
    expect(attempts).toBe(3)
    expect(result.deleted).toBe(1)
    expect(result.failed).toBe(0)
  })

  test('previews and executes multiple independent networks concurrently while preserving deterministic order', async () => {
    const providers = ['bluesky', 'linkedin', 'mastodon'] as const

    function providerBarrier(phase: string) {
      const reached = new Set<string>()
      const allStarted = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      return {
        async arrive(provider: string) {
          reached.add(provider)
          if (reached.size === providers.length) allStarted.resolve()
          await release.promise
        },
        async verify<T>(work: Promise<T>): Promise<T> {
          const timeout = setTimeout(() => allStarted.reject(new Error(`Cleanup ${phase} did not reach every provider before the first finished`)), 5_000)
          try {
            await Promise.race([allStarted.promise, work])
            expect([...reached].sort()).toEqual([...providers].sort())
          }
          finally {
            clearTimeout(timeout)
            release.resolve()
            await work.catch(() => {})
          }
          return work
        },
      }
    }

    const previewBarrier = providerBarrier('preview')
    const deleteBarrier = providerBarrier('deletion')
    const service = new PurgeService()
    const fixture = service as any
    fixture.deleteDelayMs = 0
    fixture.accountsFor = async () => [{ id: 1, isDefault: true }]
    fixture.adapterFor = async (provider: string) => ({
      provider,
      identityId: 1,
      handle: `${provider}.example`,
      listPage: async (cursor?: string) => {
        if (cursor) return { posts: [] }
        await previewBarrier.arrive(provider)
        return { posts: [{ uri: `${provider}:1`, postedAt: '2025-01-01T00:00:00Z' }] }
      },
      deletePost: async () => { await deleteBarrier.arrive(provider) },
    })

    const selection = { providers: [...providers], scope: 'all' as const }
    const preview = await previewBarrier.verify(service.preview(selection))
    expect(preview.providers.map(result => result.provider)).toEqual([...providers])
    expect(preview.matched).toBe(3)

    const result = await deleteBarrier.verify(service.purge({
      ...selection,
      confirmation: preview.confirmation,
      previewToken: preview.previewToken,
    }))
    expect(result.providers.map(item => item.provider)).toEqual([...providers])
    expect(result.deleted).toBe(3)
  }, 30_000)
})
