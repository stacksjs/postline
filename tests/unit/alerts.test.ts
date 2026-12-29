import type { ProviderPublisher } from '../../app/Services/Social/CrosspostService'
import type { CrosspostTargetResult } from '../../app/Support/Social/types'
import { describe, expect, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { alerts, AlertService, mailIsSetUp, normalizeAlertWebhookUrl, renderAlertEmail, safeAlertLink } from '../../app/Services/AlertService'
import { CrosspostService } from '../../app/Services/Social/CrosspostService'
import { QueueService } from '../../app/Services/Social/QueueService'
import { markIdentityExpired, upsertIdentityRow } from '../../app/Services/Social/identities'
import { workspaceLocale } from '../../app/Support/Localization/workspace'

const database = db as any

async function titlesFor(key: string): Promise<string[]> {
  return (await database.selectFrom('alerts').select(['title']).where('dedupe_key', 'like', `${key}%`).execute()).map((row: any) => String(row.title))
}

describe('raising an alert', () => {
  test('reads in the workspace language in HTML and plain-text email', async () => {
    const label = workspaceLocale === 'es' ? 'Abrir Postline' : 'Open Postline'
    const notice = workspaceLocale === 'es' ? 'envía estos avisos a la cuenta propietaria' : 'sends these to the account that owns'
    const rendered = await renderAlertEmail({ title: 'Product <Beta>', body: 'Fixture body', link: '/listening' }, 'Postline')

    expect(rendered.html).toContain(`<html lang="${workspaceLocale}">`)
    expect(rendered.html).toContain('Product &lt;Beta&gt;')
    expect(rendered.html).toContain(label)
    expect(rendered.html).toContain(notice)
    expect(rendered.text).toContain(label)
    expect(rendered.text).toContain(notice)
  })

  test('alert links only allow safe relative app paths', async () => {
    expect(safeAlertLink('/listening')).toBe('/listening')
    expect(safeAlertLink('/queue?tab=failed')).toBe('/queue?tab=failed')
    expect(safeAlertLink('//evil.example/phish')).toBeNull()
    expect(safeAlertLink('https://evil.example/phish')).toBeNull()
    expect(safeAlertLink('javascript:alert(1)')).toBeNull()
    expect(safeAlertLink('/listening\r\nLocation: evil')).toBeNull()

    const rendered = await renderAlertEmail({ title: 'Notice', body: 'Check', link: '//evil.example/phish' }, 'Postline')
    expect(rendered.html).not.toContain('evil.example')
    expect(rendered.text).not.toContain('evil.example')
  })

  test('alert webhook URLs reject malformed and credentialed addresses and default transport blocks loopback', async () => {
    expect(normalizeAlertWebhookUrl('https://hooks.example.com/alert')).toBe('https://hooks.example.com/alert')
    expect(normalizeAlertWebhookUrl('https://user:pass@hooks.example.com/alert')).toBe('')
    expect(normalizeAlertWebhookUrl('javascript:alert(1)')).toBe('')
    expect(normalizeAlertWebhookUrl('not-a-url')).toBe('')

    let hits = 0
    const localServer = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch() {
        hits++
        return new Response('ok', { status: 200 })
      },
    })
    try {
      const service = new AlertService(undefined, () => localServer.url.href, async () => {})
      const key = `test:${crypto.randomUUID()}`
      expect(await service.raise({ kind: 'post-failed', title: 'Loopback blocked', key })).toBe(true)
      expect(hits).toBe(0)
      expect(await titlesFor(key)).toEqual(['Loopback blocked'])
    }
    finally {
      await localServer.stop(true)
    }
  })

  test('an alert is emailed once, and an email that fails does not lose it', async () => {
    const emailed: string[] = []
    const service = new AlertService(async () => {}, () => '', async (alert) => { emailed.push(alert.title) })
    const key = `test:${crypto.randomUUID()}`
    await service.raise({ kind: 'account-expired', title: 'LinkedIn needs you to sign in again', key })
    await service.raise({ kind: 'account-expired', title: 'LinkedIn needs you to sign in again', key })
    expect(emailed).toEqual(['LinkedIn needs you to sign in again'])

    const failing = new AlertService(async () => {}, () => '', async () => { throw new Error('smtp down') })
    const other = `test:${crypto.randomUUID()}`
    expect(await failing.raise({ kind: 'post-failed', title: 'Still recorded', key: other })).toBe(true)
    expect(await titlesFor(other)).toEqual(['Still recorded'])
  })

  test('mail counts as set up only when it leaves', () => {
    expect(mailIsSetUp('log')).toBe(false)
    expect(mailIsSetUp('capture')).toBe(false)
    expect(mailIsSetUp('')).toBe(false)
    // The suite runs with the log mailer (tests/isolate-database.ts).
    expect(mailIsSetUp()).toBe(false)
    expect(mailIsSetUp('smtp')).toBe(true)
    expect(mailIsSetUp('ses')).toBe(true)
  })

  test('the same thing noticed twice is one alert, and one webhook call', async () => {
    const sent: Array<Record<string, unknown>> = []
    const service = new AlertService(async (_url, payload) => { sent.push(payload) }, () => 'https://hooks.example.com/x')
    const key = `test:${crypto.randomUUID()}`

    expect(await service.raise({ kind: 'post-failed', title: 'A post failed on Mastodon', body: 'Too long.', link: '/queue', key })).toBe(true)
    expect(await service.raise({ kind: 'post-failed', title: 'A post failed on Mastodon', key })).toBe(false)

    expect(await titlesFor(key)).toEqual(['A post failed on Mastodon'])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ text: 'A post failed on Mastodon\nToo long.', kind: 'post-failed', link: '/queue' })
  })

  test('a webhook that is down does not lose the alert or throw', async () => {
    const service = new AlertService(async () => { throw new Error('connection refused') }, () => 'https://hooks.example.com/x')
    const key = `test:${crypto.randomUUID()}`

    expect(await service.raise({ kind: 'post-missed', title: 'A scheduled post was not sent', key })).toBe(true)
    expect(await titlesFor(key)).toEqual(['A scheduled post was not sent'])
  })

  test('no webhook is called when none is configured', async () => {
    let calls = 0
    const service = new AlertService(async () => { calls++ }, () => '')
    await service.raise({ kind: 'post-failed', title: 'Quiet', key: `test:${crypto.randomUUID()}` })
    expect(calls).toBe(0)
  })

  test('reading clears the unread count', async () => {
    await alerts.raise({ kind: 'post-failed', title: 'Unread one', key: `test:${crypto.randomUUID()}` })
    expect((await alerts.list()).unread).toBeGreaterThan(0)

    await alerts.markRead()

    const after = await alerts.list()
    expect(after.unread).toBe(0)
    expect(after.alerts.every(alert => alert.read)).toBe(true)
  })
})

describe('what raises one', () => {
  function network(retry: CrosspostTargetResult['retry']): ProviderPublisher {
    return {
      async publishToPost(post): Promise<CrosspostTargetResult> {
        await database.insertInto('post_targets').values({ uuid: crypto.randomUUID(), provider: 'blog', status: 'failed', failure_reason: 'The network said no.', post_id: post.id }).execute()
        return { provider: 'blog', ok: false, error: 'The network said no.', target: 'blog', retry } as CrosspostTargetResult
      },
    }
  }
  const queueWith = (publisher: ProviderPublisher): QueueService => new QueueService(new CrosspostService({ blog: publisher } as never))

  test('a post that failed for good raises one; one that will be retried does not', async () => {
    const refused = queueWith(network({ kind: 'permanent' }))
    const first = (await refused.save({ text: 'refused for good', providers: ['blog'] })).postId
    await refused.publishNow(first)
    expect(await titlesFor(`post-failed:${first}:`)).toEqual([workspaceLocale === 'es' ? 'Falló una publicación en el blog' : 'A post failed on the blog'])

    const flaky = queueWith(network({ kind: 'transient' }))
    const second = (await flaky.save({ text: 'will be retried', providers: ['blog'] })).postId
    await flaky.publishNow(second)
    expect(await titlesFor(`post-failed:${second}:`)).toEqual([])
    await database.updateTable('post_targets').set({ next_attempt_at: null }).where('post_id', '=', second).execute()
  })

  test('an expired X account raises a reconnect alert in the workspace language', async () => {
    const handle = `alerts_${crypto.randomUUID().slice(0, 8)}`
    const identity = await upsertIdentityRow('twitter', { handle }, { handle, auth_status: 'connected', access_token: 'fixture' })

    await markIdentityExpired(identity)
    const title = workspaceLocale === 'es' ? `Vuelve a conectar la cuenta ${handle} de X` : `X account ${handle} needs reconnecting`
    expect(await titlesFor(`account-expired:${identity.id}:`)).toEqual([title])
  })

  test('a scheduled post held back as too late raises one', async () => {
    const queue = queueWith(network(undefined))
    const { postId } = await queue.save({ text: 'days late', providers: ['blog'], scheduledAt: new Date(Date.now() + 3_600_000).toISOString().slice(0, 19).replace('T', ' ') })
    const late = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
    await database.updateTable('posts').set({ scheduled_at: late }).where('id', '=', postId).execute()

    await queue.publishDue(30)

    expect(await titlesFor(`post-set-aside:${postId}`)).toEqual([workspaceLocale === 'es' ? 'No se envió una publicación programada' : 'A scheduled post was not sent'])
    const target = await database.selectFrom('post_targets').select(['failure_reason']).where('post_id', '=', postId).executeTakeFirst()
    expect(target?.failure_reason).toContain(workspaceLocale === 'es' ? 'Postline no estaba en ejecución' : 'Postline was not running')
  })
})
