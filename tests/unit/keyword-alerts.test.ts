/**
 * A Listening scan that finds new mentions raises one alert (#112), so a
 * match reaches the owner without the Listening page open.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { keywordMonitoring } from '../../app/Services/KeywordMonitoringService'
import { workspaceLocale } from '../../app/Support/Localization/workspace'

const database = db as any
const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

function mockBluesky(respond: () => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('https://api.bsky.app/')) throw new Error(`unexpected fetch ${url}`)
    return respond()
  }) as typeof fetch
}

function blueskyPosts(posts: Array<{ id: string, text: string }>): Response {
  return Response.json({
    posts: posts.map(post => ({
      uri: `at://did:plc:writer/app.bsky.feed.post/${post.id}`,
      author: { handle: 'writer.bsky.social', displayName: 'Writer' },
      record: { text: post.text, createdAt: '2026-11-20T10:00:00.000Z' },
    })),
  })
}

function blueskyFinds(posts: Array<{ id: string, text: string }>): void {
  mockBluesky(() => blueskyPosts(posts))
}

async function alertsFor(monitorId: number): Promise<Array<{ title: string, kind: string, link: string }>> {
  return await database.selectFrom('alerts').select(['title', 'kind', 'link']).where('dedupe_key', 'like', `keyword:${monitorId}:%`).execute()
}

describe('keyword alerts', () => {
  test('an HTTP rate limit is saved as an actionable search failure and clears on recovery', async () => {
    const monitor = await keywordMonitoring.save(0, { name: 'Search status', keywords: ['postline'], providers: ['bluesky'] })
    mockBluesky(() => Response.json({ message: 'Try again' }, { status: 429 }))

    const scan = await keywordMonitoring.scan(monitor.id)
    expect(scan.errors).toEqual([{
      monitorId: monitor.id,
      provider: 'bluesky',
      message: 'Bluesky is limiting searches right now. Try again later.',
    }])
    const saved = (await keywordMonitoring.list()).monitors.find((item: { id: number }) => item.id === monitor.id)
    expect(saved?.lastError).toBe(scan.errors[0]!.message)

    blueskyFinds([])
    expect((await keywordMonitoring.scan(monitor.id)).errors).toEqual([])
    const recovered = (await keywordMonitoring.list()).monitors.find((item: { id: number }) => item.id === monitor.id)
    expect(recovered?.lastError).toBeNull()
  })

  test('a scan that finishes after the rule changes cannot set its error', async () => {
    const original = { name: 'Search updated', keywords: ['postline'], providers: ['bluesky'] }
    const { id } = await keywordMonitoring.save(0, original)
    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<Response>()
    mockBluesky(() => {
      started.resolve()
      return response.promise
    })
    const scan = keywordMonitoring.scan(id)

    await started.promise
    try {
      await keywordMonitoring.save(id, { ...original, keywords: ['stacks'] })
    }
    finally {
      response.resolve(Response.json({ message: 'Try again' }, { status: 429 }))
      await scan
    }

    expect((await scan).errors).toEqual([])
    const watch = (await keywordMonitoring.list()).monitors.find((item: { id: number }) => item.id === id)
    expect(watch?.lastError).toBeNull()
  })

  test.each(['edit', 'pause', 'delete'])('discards matches and alerts after a watch %s', async (change) => {
    const original = { name: 'In-flight search', keywords: ['postline'], providers: ['bluesky'] }
    const { id } = await keywordMonitoring.save(0, original)
    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<Response>()
    mockBluesky(() => {
      started.resolve()
      return response.promise
    })
    const scan = keywordMonitoring.scan(id)

    await started.promise
    try {
      if (change === 'delete') await keywordMonitoring.remove(id)
      else await keywordMonitoring.save(id, change === 'pause'
        ? { ...original, status: 'paused' }
        : { ...original, keywords: ['stacks'] })
    }
    finally {
      response.resolve(blueskyPosts([{ id: 'late-match', text: 'Trying postline today' }]))
      await scan
    }

    expect(await scan).toMatchObject({ scanned: 1, found: 0, created: 0, errors: [] })
    const mentions = await database.selectFrom('keyword_mentions').select('id').where('keyword_monitor_id', '=', id).execute()
    expect(mentions).toEqual([])
    expect(await alertsFor(id)).toEqual([])
    const watch = (await keywordMonitoring.list()).monitors.find((item: { id: number }) => item.id === id)
    if (change === 'delete') expect(watch).toBeUndefined()
    else expect(watch?.lastCheckedAt).toBeNull()
  })

  test('new mentions raise one alert per scan, and a scan with nothing new raises none', async () => {
    const monitor = await keywordMonitoring.save(0, { name: 'Postline', keywords: ['postline'], providers: ['bluesky'] }) as { id: number }
    const id = Number(monitor.id)

    blueskyFinds([{ id: 'a1', text: 'Trying postline today' }, { id: 'a2', text: 'postline scheduled my week' }])
    await keywordMonitoring.scan(id)
    const raised = await alertsFor(id)
    expect(raised).toHaveLength(1)
    const titles = workspaceLocale === 'es'
      ? ['2 nuevas menciones de Postline', 'Nueva mención de Postline']
      : ['2 new mentions of Postline', 'New mention of Postline']
    expect(raised[0]).toMatchObject({ kind: 'keyword-match', title: titles[0], link: '/listening' })

    // The same posts again: nothing new, nothing raised.
    await keywordMonitoring.scan(id)
    expect(await alertsFor(id)).toHaveLength(1)

    blueskyFinds([{ id: 'a3', text: 'another postline post' }])
    await keywordMonitoring.scan(id)
    expect((await alertsFor(id)).map(alert => alert.title).sort()).toEqual(titles)
  })

  test('search requests refuse redirects and responses larger than 2 MB', async () => {
    const monitor = await keywordMonitoring.save(0, { name: 'Bounded search', keywords: ['postline'], providers: ['bluesky'] })
    const redirects: Array<RequestRedirect | undefined> = []

    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      redirects.push(init?.redirect)
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(1_100_000))
          controller.enqueue(new Uint8Array(1_100_000))
          controller.close()
        },
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    try {
      const scan = await keywordMonitoring.scan(monitor.id)
      expect(redirects).toEqual(['error'])
      expect(scan.created).toBe(0)
      expect(scan.errors).toHaveLength(1)
    }
    finally {
      await keywordMonitoring.remove(monitor.id)
    }
  })

  test('list sanitizes unsafe stored mention URLs on read', async () => {
    const monitor = await keywordMonitoring.save(0, { name: 'Sanitize read', keywords: ['postline'], providers: ['mastodon'] })
    try {
      await database.insertInto('keyword_mentions').values({
        uuid: crypto.randomUUID(),
        keyword_monitor_id: monitor.id,
        provider: 'mastodon',
        remote_uri: `unsafe-${crypto.randomUUID()}`,
        url: 'javascript:alert(1)',
        author_handle: 'attacker@evil.example',
        body: 'Postline mention',
        matched_keywords: '["postline"]',
        status: 'unread',
        posted_at: '2026-11-26 12:00:00',
      }).execute()

      const listed = await keywordMonitoring.list(monitor.id)
      expect(listed.mentions).toHaveLength(1)
      expect(listed.mentions[0]!.url).toBe('')
    }
    finally {
      await keywordMonitoring.remove(monitor.id)
    }
  })
})
