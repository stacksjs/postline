/**
 * Activating a campaign queues every ready post or none (#107).
 *
 * Runs the real campaign and queue services against the test database.
 */
import { describe, expect, spyOn, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { campaigns } from '../../app/Services/CampaignService'
import { postQueue } from '../../app/Services/Social/QueueService'

const database = db as any

function future(days: number): string {
  const at = new Date(Date.now() + days * 86_400_000)
  return `${at.toISOString().slice(0, 10)}T09:00`
}

async function campaignWith(posts: Array<{ title: string, status: 'idea' | 'ready', scheduledAt: string, providers: string[] }>, timezone = 'UTC') {
  const campaign = await campaigns.create({ name: `Activation ${crypto.randomUUID().slice(0, 8)}`, startDate: future(-30).slice(0, 10), endDate: future(30).slice(0, 10), timezone })
  for (const post of posts)
    await campaigns.savePost({ campaignId: campaign.id, title: post.title, body: `${post.title} body`, providers: post.providers as any, status: post.status, scheduledAt: post.scheduledAt })
  return campaign
}

async function queuedFor(campaignId: number): Promise<number> {
  const rows = await database.selectFrom('campaign_posts').select(['post_id']).where('launch_campaign_id', '=', campaignId).execute()
  return rows.filter((row: { post_id: number | null }) => row.post_id).length
}

describe('campaign activation', () => {
  test('an idea, a past date and an imageless Instagram post are all reported, and nothing is queued', async () => {
    const campaign = await campaignWith([
      { title: 'Ready one', status: 'ready', scheduledAt: future(2), providers: ['bluesky'] },
      { title: 'Just an idea', status: 'idea', scheduledAt: future(3), providers: ['bluesky'] },
      { title: 'Too late', status: 'ready', scheduledAt: future(-2), providers: ['bluesky'] },
      { title: 'Picture please', status: 'ready', scheduledAt: future(4), providers: ['instagram'] },
    ])

    const result = await campaigns.activate(campaign.id)

    expect(result.queued).toBe(0)
    expect(result.errors).toHaveLength(3)
    expect(result.errors.join('\n')).toContain('Just an idea: still an idea')
    expect(result.errors.join('\n')).toContain('Too late: its time has already passed')
    expect(result.errors.join('\n')).toContain('Picture please: Instagram needs an image')
    expect(await queuedFor(campaign.id)).toBe(0)
    expect((await campaigns.get(campaign.id)).campaign.status).not.toBe('active')
  })

  test('a failure marking the campaign active rolls back every queue write and link', async () => {
    const titles = ['Rollback activation lead', 'Rollback activation follow-up']
    const campaign = await campaignWith(titles.map(title => ({
      title, status: 'ready', scheduledAt: future(2), providers: ['blog'],
    })))
    await db.unsafe(`CREATE TEMP TRIGGER fail_campaign_activation
      BEFORE UPDATE OF status ON launch_campaigns WHEN NEW.status = 'active'
      BEGIN SELECT RAISE(ABORT, 'Fixture rejected the campaign status'); END`)
    try {
      const result = await campaigns.activate(campaign.id)
      const queued = await database.selectFrom('posts').select('id').where('title', 'in', titles).execute()
      expect(queued).toEqual([])
      expect(await queuedFor(campaign.id)).toBe(0)
      expect((await campaigns.get(campaign.id)).campaign.status).toBe('draft')
      expect(result).toMatchObject({ queued: 0, errors: [expect.any(String)] })
    }
    finally {
      await db.unsafe('DROP TRIGGER fail_campaign_activation')
    }
  })

  test('two simultaneous activations queue each campaign post exactly once', async () => {
    const titles = ['Concurrent activation lead', 'Concurrent activation follow-up']
    const campaign = await campaignWith(titles.map(title => ({
      title, status: 'ready', scheduledAt: future(2), providers: ['blog'],
    })))
    const results = await Promise.all([campaigns.activate(campaign.id), campaigns.activate(campaign.id)])
    expect(results.reduce((total, result) => total + result.queued, 0)).toBe(2)
    const queued = await database.selectFrom('posts').select('title').where('title', 'in', titles).orderBy('title').execute()
    expect(queued.map((row: { title: string }) => row.title)).toEqual([...titles].sort())
    expect(await queuedFor(campaign.id)).toBe(2)
  })

  test('reports a spring-forward clock gap alongside the rest of the plan errors', async () => {
    const campaign = await campaignWith([
      { title: 'Missing hour', status: 'idea', scheduledAt: '2026-03-08T02:30', providers: ['instagram'] },
      { title: 'Earlier post', status: 'ready', scheduledAt: future(-2), providers: ['blog'] },
    ], 'America/New_York')
    const result = await campaigns.activate(campaign.id)
    const gapErrors = result.errors.find(error => error.startsWith('Missing hour:'))
    expect(gapErrors).toContain('still an idea')
    expect(gapErrors).toContain('That clock time does not exist')
    expect(gapErrors).toContain('Instagram needs an image')
    expect(result.errors).toContain('Earlier post: its time has already passed')
    expect(await queuedFor(campaign.id)).toBe(0)
  })

  test('an edit while queue preparation is pending prevents activation of the stale plan', async () => {
    const campaign = await campaignWith([
      { title: 'Edited before activation', status: 'ready', scheduledAt: future(2), providers: ['blog'] },
    ])
    const { posts: [post] } = await campaigns.get(campaign.id)
    const paused = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const prepare = postQueue.prepareSave.bind(postQueue)
    const gate = spyOn(postQueue, 'prepareSave').mockImplementation(async (input, submission) => {
      const write = await prepare(input, submission)
      paused.resolve()
      await release.promise
      return write
    })
    try {
      const activation = campaigns.activate(campaign.id)
      await Promise.race([paused.promise, activation])
      const moved = await campaigns.movePost(campaign.id, post!.id, future(3))
      release.resolve()
      const result = await activation
      expect(result).toEqual({ queued: 0, skipped: 0, errors: ['The campaign changed while scheduling. Check the updated plan and try again.'] })
      expect((await campaigns.get(campaign.id)).posts[0]).toMatchObject({ scheduledAt: moved.scheduledAt, postId: null })
    }
    finally {
      release.resolve()
      gate.mockRestore()
    }
  })

  test('when every post is ready, all of them are queued and the campaign is active', async () => {
    const campaign = await campaignWith([
      { title: 'First', status: 'ready', scheduledAt: future(2), providers: ['bluesky'] },
      { title: 'Second', status: 'ready', scheduledAt: future(3), providers: ['mastodon'] },
    ])

    const result = await campaigns.activate(campaign.id)

    expect(result).toEqual({ queued: 2, skipped: 0, errors: [] })
    expect(await queuedFor(campaign.id)).toBe(2)
    expect((await campaigns.get(campaign.id)).campaign.status).toBe('active')
  })
})
