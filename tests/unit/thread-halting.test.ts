/**
 * A thread stops on an account at the first post that fails there.
 *
 * It used to carry on: the remaining posts went out as a thread with a hole
 * in it, or as unrelated posts on a network that does not chain.
 */
import type { ProviderPublisher } from '../../app/Services/Social/CrosspostService'
import type { CrosspostTargetResult } from '../../app/Support/Social/types'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { ActivityService } from '../../app/Services/ActivityService'
import { CrosspostService } from '../../app/Services/Social/CrosspostService'
import { workspaceLocale, workspaceQueueErrors } from '../../app/Support/Localization/workspace'
import { MEDIA_DIR } from '../../app/Support/Social/uploads'

const database = db as any

/** A network that fails on the given 1-based segment numbers and records every send. */
function network(provider: string, failOn: number[] = []): { publisher: ProviderPublisher, sent: string[] } {
  const sent: string[] = []
  let call = 0
  return {
    sent,
    publisher: {
      async publishToPost(post): Promise<CrosspostTargetResult> {
        call++
        sent.push(post.body)
        const ok = !failOn.includes(call)
        await database.insertInto('post_targets').values({
          uuid: crypto.randomUUID(),
          provider,
          status: ok ? 'published' : 'failed',
          failure_reason: ok ? null : 'The network said no.',
          post_id: post.id,
        }).execute()
        return { provider, ok, error: ok ? undefined : 'The network said no.', target: provider } as CrosspostTargetResult
      },
    },
  }
}

async function rows(postIds: number[]): Promise<Array<{ provider: string, status: string, failure_reason: string | null }>> {
  const all = await database.selectFrom('post_targets').select(['post_id', 'provider', 'status', 'failure_reason']).execute()
  return postIds.flatMap(id => all.filter((row: any) => Number(row.post_id) === id))
}

const five = ['one', 'two', 'three', 'four', 'five']

describe('a thread whose post fails', () => {
  test('sends nothing after the failure on that network', async () => {
    const blog = network('blog', [3])
    const service = new CrosspostService({ blog: blog.publisher } as never)

    const { postIds, results } = await service.publishThread(five, ['blog'])

    expect(blog.sent).toEqual(['one', 'two', 'three'])
    expect(results.map(result => result.ok)).toEqual([true, true, false, false, false])
    expect(results[3]?.error).toContain(workspaceLocale === 'es' ? 'publicación 3 de 5' : 'Post 3 of 5')
    expect((await rows(postIds)).map(row => row.status)).toEqual(['published', 'published', 'failed', 'failed', 'failed'])
  })

  test('records why the later posts were held back', async () => {
    const blog = network('blog', [1])
    const service = new CrosspostService({ blog: blog.publisher } as never)

    const { postIds } = await service.publishThread(['first', 'second'], ['blog'])

    expect(blog.sent).toEqual(['first'])
    const [, heldBack] = await rows(postIds)
    const english = 'Post 1 of 2 failed on this account. Postline held back the remaining posts.'
    const spanish = 'La publicación 1 de 2 falló en esta cuenta. Postline dejó pendientes las publicaciones restantes.'
    const expected = workspaceLocale === 'es' ? spanish : english
    expect(heldBack?.failure_reason).toBe(expected)

    const { QueueService } = await import('../../app/Services/Social/QueueService')
    const queue = new QueueService(service)
    const activity = new ActivityService()
    const postId = postIds[1]!
    const legacy = 'Not sent: post 1 of 2 in this thread failed here, so the rest were held back.'
    for (const savedReason of [legacy, workspaceLocale === 'es' ? english : spanish]) {
      await database.updateTable('post_targets').set({ failure_reason: savedReason }).where('post_id', '=', postId).execute()
      const queued = (await queue.list()).find(post => post.id === postId)
      const { events } = await activity.feed({ kind: 'failed' })
      expect(queued?.providers[0]?.failureReason).toBe(expected)
      expect(events.find(event => event.postId === postId)?.reason).toBe(expected)
      expect(events.find(event => event.postId === postIds[0])?.reason).toBe('The network said no.')
    }
  })

  test('shows saved account recovery messages in the current language in Queue and Activity', async () => {
    const mastodon = network('mastodon', [1])
    const service = new CrosspostService({ mastodon: mastodon.publisher } as never)
    const { postIds } = await service.publishThread(['first'], ['mastodon'])
    const postId = postIds[0]!
    const { QueueService } = await import('../../app/Services/Social/QueueService')
    const queue = new QueueService(service)
    const activity = new ActivityService()
    const spanish = workspaceLocale === 'es'
    const englishDisconnected = 'Mastodon account @owner@example.social was disconnected. Reconnect it under Settings, Channels.'
    const spanishDisconnected = 'La cuenta @owner@example.social de Mastodon está desconectada. Vuelve a conectarla en Configuración > Canales.'
    const englishChanged = 'Mastodon account @owner@example.social changed while connecting. Try again under Settings, Channels.'
    const spanishChanged = 'La cuenta @owner@example.social de Mastodon cambió mientras se conectaba. Vuelve a intentarlo en Configuración > Canales.'
    const englishRestore = 'Reconnect owner.example under Settings, Channels to send this restored post.'
    const spanishRestore = 'Vuelve a conectar la cuenta owner.example en Configuración > Canales para enviar esta publicación restaurada.'
    const cases = [
      [spanish ? englishRestore : spanishRestore, spanish ? spanishRestore : englishRestore],
      ['Reconnect owner.example in Settings → Channels to send this restored post.', spanish ? spanishRestore : englishRestore],
      [spanish ? englishDisconnected : spanishDisconnected, spanish ? spanishDisconnected : englishDisconnected],
      [spanish ? englishChanged : spanishChanged, spanish ? spanishChanged : englishChanged],
      ['This Mastodon account was disconnected. Reconnect it on the Accounts page to publish with it again.', spanish
        ? 'La cuenta de Mastodon está desconectada. Vuelve a conectarla en Configuración > Canales.'
        : 'The Mastodon account was disconnected. Reconnect it under Settings, Channels.'],
      ['This Mastodon account changed. Reconnect it on the Accounts page to publish with it again.', spanish
        ? 'La cuenta de Mastodon cambió mientras se conectaba. Vuelve a intentarlo en Configuración > Canales.'
        : 'The Mastodon account changed while connecting. Try again under Settings, Channels.'],
      ['Bluesky session for @owner.example expired — reconnect it on the Accounts page.', spanish
        ? 'Vuelve a conectar la cuenta @owner.example de Bluesky en Configuración > Canales.'
        : 'Bluesky account @owner.example needs reconnecting under Settings, Channels.'],
      ['The network said no.', 'The network said no.'],
    ]

    for (const [reason, expected] of cases) {
      await database.updateTable('post_targets').set({ failure_reason: reason }).where('post_id', '=', postId).execute()
      const queued = (await queue.list()).find(post => post.id === postId)
      const { events } = await activity.feed({ kind: 'failed' })
      expect(queued?.providers[0]?.failureReason).toBe(expected)
      expect(events.find(event => event.postId === postId)?.reason).toBe(expected)
    }
  })

  test('explains when a thread is no longer in the queue', async () => {
    const service = new CrosspostService()
    await expect(service.resumeThread(crypto.randomUUID())).rejects.toThrow(workspaceLocale === 'es'
      ? 'El hilo ya no está en la cola.'
      : 'That thread is no longer in the queue.')
  })

  test('carries on with the networks that did not fail', async () => {
    const blog = network('blog', [2])
    const mastodon = network('mastodon')
    const service = new CrosspostService({ blog: blog.publisher, mastodon: mastodon.publisher } as never)

    await service.publishThread(five, ['blog', 'mastodon'])

    expect(blog.sent).toEqual(['one', 'two'])
    expect(mastodon.sent).toEqual(five)
  })

  test('a thread with no failure sends every post', async () => {
    const blog = network('blog')
    const service = new CrosspostService({ blog: blog.publisher } as never)

    const { results } = await service.publishThread(five, ['blog'])

    expect(blog.sent).toEqual(five)
    expect(results.every(result => result.ok)).toBe(true)
  })
})

describe('a network that throws instead of answering', () => {
  test('is recorded as a failure with its reason, and the others still go out', async () => {
    const { CrosspostService } = await import('../../app/Services/Social/CrosspostService')
    const { db } = await import('@stacksjs/database')
    const sent: string[] = []
    const service = new CrosspostService({
      mastodon: { async publishToPost() { throw new Error('socket hang up') } },
      blog: {
        async publishToPost(post: { id: number }) {
          sent.push('blog')
          await (db as any).insertInto('post_targets').values({ uuid: crypto.randomUUID(), provider: 'blog', status: 'published', post_id: post.id }).execute()
          return { provider: 'blog', ok: true, target: 'blog' }
        },
      },
    } as never)
    const uuid = crypto.randomUUID()
    await (db as any).insertInto('posts').values({ uuid, title: 't', body: 't', status: 'draft', source: 'composer', timezone: 'UTC' }).execute()
    const postId = Number((await (db as any).selectFrom('posts').select(['id']).where('uuid', '=', uuid).executeTakeFirstOrThrow()).id)

    const results = await service.publishExisting({ id: postId, body: 't' }, [{ provider: 'mastodon', identityId: null }, { provider: 'blog', identityId: null }] as never)

    expect(results.find(result => result.provider === 'mastodon')).toMatchObject({ ok: false, error: 'socket hang up' })
    expect(sent).toEqual(['blog'])
  })
})

describe('resuming a thread (#100)', () => {
  /** A chaining network: each post gets a uri and cid, and records what it replied to. */
  function chaining(failOn: number[] = []) {
    const sent: Array<{ body: string, replyTo?: string }> = []
    let call = 0
    const publisher: ProviderPublisher = {
      async publishToPost(post, content): Promise<CrosspostTargetResult> {
        call++
        const ok = !failOn.includes(call)
        sent.push({ body: post.body, replyTo: content?.reply?.parent?.uri })
        const uri = `at://me/${post.body}`
        await database.insertInto('post_targets').values({
          uuid: crypto.randomUUID(),
          provider: 'blog',
          status: ok ? 'published' : 'failed',
          failure_reason: ok ? null : 'The network said no.',
          remote_uri: ok ? uri : null,
          remote_cid: ok ? `cid-${post.body}` : null,
          post_id: post.id,
        }).execute()
        return { provider: 'blog', ok, uri: ok ? uri : undefined, cid: ok ? `cid-${post.body}` : undefined, error: ok ? undefined : 'The network said no.', target: 'blog' } as CrosspostTargetResult
      },
    }
    return { publisher, sent }
  }

  test('a failure at post 3 of 5 sends nothing further, and resuming carries on from 3 as replies', async () => {
    const first = chaining([3])
    const service = new CrosspostService({ blog: first.publisher } as never)
    const { postIds } = await service.publishThread(five, ['blog'])
    expect(first.sent.map(item => item.body)).toEqual(['one', 'two', 'three'])

    const threadKey = String((await database.selectFrom('posts').select(['thread_key']).where('id', '=', postIds[0]).executeTakeFirstOrThrow()).thread_key)
    const second = chaining()
    const resumed = await new CrosspostService({ blog: second.publisher } as never).resumeThread(threadKey)

    expect(resumed.resumed).toBe(1)
    expect(second.sent).toEqual([
      { body: 'three', replyTo: 'at://me/two' },
      { body: 'four', replyTo: 'at://me/three' },
      { body: 'five', replyTo: 'at://me/four' },
    ])
    // Each segment now has exactly one row, published.
    expect((await rows(postIds)).map(row => row.status)).toEqual(['published', 'published', 'published', 'published', 'published'])
  })

  test('concurrent retries of a partially published thread share one claim', async () => {
    const { QueueService } = await import('../../app/Services/Social/QueueService')
    const failed = network('mastodon', [1])
    const initial = new CrosspostService({ blog: network('blog').publisher, mastodon: failed.publisher })
    const { postIds } = await initial.publishThread(['First segment', 'Second segment'], ['blog', 'mastodon'])
    const [lead, reply] = postIds as [number, number]
    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const mastodon = network('mastodon')
    let calls = 0
    const retryPublisher: ProviderPublisher = {
      async publishToPost(post, content, identityId) {
        if (++calls === 1) {
          started.resolve()
          await finish.promise
        }
        return mastodon.publisher.publishToPost(post, content, identityId)
      },
    }
    const first = new QueueService(new CrosspostService({ mastodon: retryPublisher }))
    const second = new QueueService(new CrosspostService({ mastodon: retryPublisher }))

    const retry = first.publishNow(lead)
    try {
      await started.promise
      await expect(second.publishNow(reply)).rejects.toThrow(workspaceQueueErrors.alreadyPublishing)
    }
    finally {
      finish.resolve()
      await retry
    }
    expect(mastodon.sent).toEqual(['First segment', 'Second segment'])
    expect((await rows(postIds)).filter(target => target.status === 'published')).toHaveLength(4)
  })

  test('recovering an interrupted retry keeps sent copies and marks an unfinished account for review', async () => {
    const { QueueService, STRANDED_REASON } = await import('../../app/Services/Social/QueueService')
    const original = new CrosspostService({ blog: network('blog').publisher, mastodon: network('mastodon', [1]).publisher })
    const { postIds } = await original.publishThread(['First segment', 'Second segment'], ['blog', 'mastodon'])
    const [lead] = postIds as [number, number]
    const recorded = await database.selectFrom('posts').select(['thread_key', 'published_at']).where('id', '=', lead).executeTakeFirstOrThrow()
    const stale = '2000-01-01 00:00:00'
    await database.insertInto('thread_publish_claims').values({
      uuid: crypto.randomUUID(), thread_key: recorded.thread_key, created_at: stale, updated_at: stale,
    }).execute()
    await database.updateTable('post_targets').set({ status: 'publishing' })
      .where('post_id', '=', lead).where('provider', '=', 'mastodon').execute()
    const queue = new QueueService()

    await queue.recoverStranded()
    expect(await database.selectFrom('thread_publish_claims').select('id').where('thread_key', '=', recorded.thread_key).executeTakeFirst()).toBeUndefined()
    expect(await database.selectFrom('posts').select(['status', 'published_at']).where('id', '=', lead).executeTakeFirst())
      .toEqual({ status: 'published', published_at: recorded.published_at })
    expect(await rows([lead])).toEqual([
      expect.objectContaining({ provider: 'blog', status: 'published' }),
      expect.objectContaining({ provider: 'mastodon', status: 'failed', failure_reason: STRANDED_REASON }),
    ])
  })

  test('the queue offers "resume from 3" for that thread', async () => {
    const { QueueService } = await import('../../app/Services/Social/QueueService')
    const first = chaining([3])
    const service = new CrosspostService({ blog: first.publisher } as never)
    const { postIds } = await service.publishThread(five, ['blog'])
    const page = await new QueueService(service).listPage({ limit: 500 })
    const segment = page.items.find(item => item.id === postIds[2])!
    expect(segment.thread).toEqual({ position: 3, length: 5, resumeFrom: 3 })
  })
})

describe('scheduling a thread (#255)', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])

  test('a five-post thread goes out when due, once, in order, as one thread', async () => {
    const { QueueService } = await import('../../app/Services/Social/QueueService')
    const sent: Array<{ body: string, replyTo?: string, altText?: Array<string | undefined> }> = []
    const publisher: ProviderPublisher = {
      async publishToPost(post, content): Promise<CrosspostTargetResult> {
        sent.push({ body: post.body, replyTo: content?.reply?.parent?.uri, altText: content?.media?.map(image => image.altText) })
        const uri = `at://me/${post.body}`
        await database.insertInto('post_targets').values({ uuid: crypto.randomUUID(), provider: 'blog', status: 'published', remote_uri: uri, remote_cid: `c-${post.body}`, post_id: post.id }).execute()
        return { provider: 'blog', ok: true, uri, cid: `c-${post.body}`, target: 'blog' } as CrosspostTargetResult
      },
    }
    const queue = new QueueService(new CrosspostService({ blog: publisher } as never))
    const tag = crypto.randomUUID().slice(0, 6)
    const texts = five.map(text => `${text}-${tag}`)
    const soon = new Date(Date.now() + 60_000).toISOString().slice(0, 19).replace('T', ' ')

    const images = ['First image', 'Second image'].map(altText => ({ bytes: png, altText, mimeType: 'image/png' }))
    const saved = await queue.saveThread({ texts, providers: ['blog'], scheduledAt: soon, images })
    expect(saved.postIds).toHaveLength(5)

    // Make it due, then run the scheduler twice: the thread goes out once.
    await database.updateTable('posts').set({ scheduled_at: new Date(Date.now() - 1000).toISOString().slice(0, 19).replace('T', ' ') }).where('id', 'in', saved.postIds).execute()
    await queue.publishDue()
    await queue.publishDue()

    const mine = sent.filter(item => item.body.endsWith(tag))
    expect(mine.map(item => item.body)).toEqual(texts)
    expect(mine.map(item => item.replyTo)).toEqual([undefined, ...texts.slice(0, 4).map(text => `at://me/${text}`)])
    expect(mine.map(item => item.altText)).toEqual([['First image', 'Second image'], undefined, undefined, undefined, undefined])
    const statuses = await database.selectFrom('posts').select(['status']).where('id', 'in', saved.postIds).execute()
    expect(statuses.every((row: { status: string }) => row.status === 'published')).toBe(true)
  })

  test('an unavailable attachment holds the whole thread before it sends anything', async () => {
    const { QueueService } = await import('../../app/Services/Social/QueueService')
    const blog = network('blog')
    const queue = new QueueService(new CrosspostService({ blog: blog.publisher } as never))
    const { postIds } = await queue.saveThread({
      texts: ['With picture', 'A reply'],
      providers: ['blog'],
      images: [{ bytes: png, mimeType: 'image/png' }],
    })
    const lead = await database.selectFrom('posts').select('content').where('id', '=', postIds[0]).executeTakeFirstOrThrow()
    rmSync(join(MEDIA_DIR, JSON.parse(lead.content).media[0].path), { force: true })
    const { results } = await queue.publishNow(postIds[1]!)
    expect(blog.sent).toEqual([])
    expect(results.map(result => result.ok)).toEqual([false, false])
    expect(results[0]?.error).toContain(workspaceLocale === 'es' ? 'Falta la imagen adjunta' : 'image attached to this post is missing')
    expect((await rows(postIds)).map(row => row.status)).toEqual(['failed', 'failed'])
  })

  test('a thread needs a future time and two posts', async () => {
    const { QueueService } = await import('../../app/Services/Social/QueueService')
    const queue = new QueueService()
    await expect(queue.saveThread({ texts: ['only one'], providers: ['blog'], scheduledAt: '2099-01-01 10:00:00' })).rejects.toThrow(workspaceQueueErrors.threadLength)
    await expect(queue.saveThread({ texts: ['a', 'b'], providers: ['blog'], scheduledAt: '2020-01-01 10:00:00' })).rejects.toThrow(workspaceQueueErrors.chooseFuture)
  })
})
