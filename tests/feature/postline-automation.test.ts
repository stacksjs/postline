import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import process from 'node:process'
import { createToken, revokeTokenById } from '@stacksjs/auth'
import { authCookieName } from '@stacksjs/auth/cookie'
import { db } from '@stacksjs/database'
import { featureTest } from '@stacksjs/testing'
import { blog } from '../../app/Services/Social/BlogService'
import { postQueue } from '../../app/Services/Social/QueueService'
import { createPostToken, postTokens, revokePostToken } from '../../app/Support/Automation/tokens'
import { workspaceAutomationText, workspaceLocale } from '../../app/Support/Localization/workspace'
import User from '../../storage/framework/defaults/app/Models/User'

const endpoint = '/api/postline/v1/posts'

async function ownerId() {
  const owner = await User.first() ?? await User.create({
    name: 'Automation Test',
    email: 'automation-owner@postline.test',
    password: 'not-used-for-authentication',
  })
  return Number(owner.id)
}

function submit(token: string, key: string = crypto.randomUUID()) {
  return featureTest().withHeaders({ authorization: `Bearer ${token}`, 'idempotency-key': key })
}

interface Receipt {
  data: { postId: number, status: string, scheduledAt: string | null }
}

describe('Postline automation API', () => {
  test('requires the post scope and cannot turn a scoped token into a browser session', async () => {
    const id = await ownerId()
    const scoped = await createPostToken(id, 'Draft robot', 1)
    const session = await createToken(id, 'Browser', ['*'], { withRefreshToken: false })
    const draft = { text: 'Draft for automation tests', providers: ['blog'] }
    try {
      ;(await featureTest().post(endpoint, draft)).assertStatus(401)
      const denied = await submit(session.plainTextToken).post(endpoint, draft)
      denied.assertStatus(403)
      expect(JSON.stringify(await denied.json())).toContain(workspaceAutomationText.api.missingScope)
      ;(await featureTest().withHeaders({ cookie: `${authCookieName()}=${scoped.plainTextToken}` }).post(endpoint, draft)).assertStatus(401)
      const deniedInbox = await submit(scoped.plainTextToken).get('/api/postline/inbox')
      deniedInbox.assertStatus(403)
      expect(await deniedInbox.json()).toMatchObject({ message: workspaceLocale === 'es'
        ? 'Se requiere una sesión del espacio de trabajo.'
        : 'A workspace session is required.' })
      ;(await submit(scoped.plainTextToken).post('/api/logout-all', {})).assertStatus(403)
      ;(await featureTest().withHeaders({ cookie: `${authCookieName()}=${scoped.plainTextToken}` }).get('/api/postline/queue')).assertStatus(403)
      ;(await submit(session.plainTextToken).get('/api/postline/queue')).assertStatus(200)
      expect((await postTokens(id)).map(token => token.id)).toContain(scoped.accessToken.id)
      await expect(revokePostToken(id, session.accessToken.id)).rejects.toThrow(workspaceAutomationText.token.missing)
      await revokePostToken(id, scoped.accessToken.id)
      ;(await submit(scoped.plainTextToken).post(endpoint, draft)).assertStatus(401)
    }
    finally {
      await revokeTokenById(session.accessToken.id)
      await revokeTokenById(scoped.accessToken.id)
    }
  })

  test('uses the workspace language for automation request and token guidance', async () => {
    const id = await ownerId()
    const token = await createPostToken(id, 'Request validation', 1)
    const spanish = workspaceLocale === 'es'
    try {
      const invalidKey = await submit(token.plainTextToken, 'not a valid key').post(endpoint, { text: 'Draft', providers: ['blog'] })
      invalidKey.assertStatus(400)
      expect((await invalidKey.json<{ error: string }>()).error).toBe(spanish
        ? 'Envía un encabezado Idempotency-Key válido.'
        : 'Send a valid Idempotency-Key header.')

      const missingText = await submit(token.plainTextToken).post(endpoint, { text: '', providers: ['blog'] })
      missingText.assertStatus(422)
      expect(await missingText.json()).toMatchObject({
        ok: false,
        code: 'request_failed',
        error: spanish ? 'El texto debe tener entre 1 y 4000 caracteres.' : 'Post text must be 1 to 4000 characters.',
      })

      const unauthorized = await featureTest().post(endpoint, { text: 'Draft', providers: ['blog'] })
      unauthorized.assertStatus(401)
      expect(JSON.stringify(await unauthorized.json())).toContain(spanish
        ? 'Se requiere un token de automatización de Postline como credencial Bearer.'
        : 'A Postline automation bearer token is required.')

      await expect(createPostToken(id, ' ', 1)).rejects.toThrow(spanish
        ? 'El nombre del token debe tener entre 1 y 100 caracteres.'
        : 'Give the token a name of 1 to 100 characters.')
    }
    finally {
      await revokeTokenById(token.accessToken.id)
    }
  })

  test('the CLI shows localized help and reports the server’s authentication guidance', async () => {
    const script = resolve(import.meta.dir, '../../scripts/postline.ts')
    const rejection = 'Este token no permite crear publicaciones en Postline.'
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => Response.json({ error: 'Forbidden', message: rejection }, { status: 403 }),
    })

    try {
      const env = {
        ...process.env,
        APP_ENV: 'test',
        POSTLINE_WORKSPACE_LOCALE: 'es',
        POSTLINE_URL: server.url.origin,
        POSTLINE_TOKEN: 'fixture-token',
      }
      const help = Bun.spawnSync([process.execPath, script, '--help'], { env })
      expect(help.exitCode).toBe(0)
      expect(help.stdout.toString()).toContain('Uso: postline create --key')
      expect(help.stderr.toString()).toBe('')
      const english = Bun.spawnSync([process.execPath, script, '--help'], { env: { ...env, POSTLINE_WORKSPACE_LOCALE: 'en' } })
      expect(english.exitCode).toBe(0)
      expect(english.stdout.toString()).toContain('Usage: postline create --key')
      expect(english.stderr.toString()).toBe('')

      const child = Bun.spawn([
        process.execPath, script, 'create', '--key', 'fixture', '--provider', 'blog', '--text', 'A fixture post',
      ], { env, stdout: 'pipe', stderr: 'pipe' })
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ])
      expect(exitCode).toBe(1)
      expect(stdout).toBe('')
      expect(stderr.trim()).toBe(rejection)
    }
    finally {
      server.stop(true)
    }
  }, 25_000)

  test('durably deduplicates concurrent submissions, and validates every target', async () => {
    const token = await createPostToken(await ownerId(), 'Schedule robot', 1)
    const key = crypto.randomUUID()
    const scheduledAt = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const post = { text: 'A scheduled post from automation', title: 'Automation test', providers: ['blog'], scheduledAt }
    const oldWebhook = process.env.POSTLINE_POST_WEBHOOK_URL
    const oldSecret = process.env.POSTLINE_POST_WEBHOOK_SECRET
    process.env.POSTLINE_POST_WEBHOOK_URL = 'https://automation-hooks.example.com/events'
    process.env.POSTLINE_POST_WEBHOOK_SECRET = 'test-only-signing-key-for-automation'
    let created: number | undefined
    try {
      ;(await submit(token.plainTextToken).post(endpoint, { ...post, providers: ['blog', 'typo'] })).assertStatus(422)
      ;(await submit(token.plainTextToken).post(endpoint, { ...post, providers: ['blog:42'] })).assertStatus(422)
      ;(await submit(token.plainTextToken).post(endpoint, { ...post, providers: ['blog', 'bluesky'] })).assertStatus(422)
      ;(await submit(token.plainTextToken).post(endpoint, { ...post, scheduledAt: '2030-02-30T00:00:00Z' })).assertStatus(422)
      const responses = await Promise.all([
        submit(token.plainTextToken, key).post(endpoint, post),
        submit(token.plainTextToken, key).post(endpoint, post),
      ])
      for (const response of responses) response.assertStatus(201)
      const first = (await responses[0]!.json<Receipt>()).data
      created = first.postId
      expect(first.status).toBe('scheduled')
      expect((await responses[1]!.json<Receipt>()).data).toEqual(first)
      const replay = await submit(token.plainTextToken, key).post(endpoint, post)
      expect((await replay.json<Receipt>()).data).toEqual(first)
      ;(await submit(token.plainTextToken, key).post(endpoint, { ...post, text: 'A changed post' })).assertStatus(409)
      const stored = await db.selectFrom('posts').select(['body', 'source']).where('id', '=', created).executeTakeFirstOrThrow()
      expect(stored).toEqual({ body: post.text, source: 'api' })
      const targets = await db.selectFrom('post_targets').select('provider').where('post_id', '=', created).execute()
      expect(targets.map(target => target.provider)).toEqual(['blog'])

      const published = await postQueue.publishNow(created)
      expect(published.results).toHaveLength(1)
      expect(published.results[0]?.ok).toBe(true)
      const deliveries = await db.selectFrom('post_webhook_deliveries').select('payload')
        .where('payload', 'like', `%"postId":${created},%`).orderBy('id', 'asc').execute()
      const events = deliveries.map(row => JSON.parse(String(row.payload)))
      expect(events.map(event => event.type)).toEqual(['post.created', 'post.published'])
      expect(events[1]?.data).toEqual({ postId: created, status: 'published', targets: [{ target: 'blog', status: 'published' }] })
      const article = await db.selectFrom('blog_posts').select('id').where('post_id', '=', created).executeTakeFirstOrThrow()
      await blog.remove(Number(article.id))

      await db.deleteFrom('post_targets').where('post_id', '=', created).execute()
      await db.deleteFrom('posts').where('id', '=', created).execute()
      const afterRemoval = await submit(token.plainTextToken, key).post(endpoint, post)
      expect((await afterRemoval.json<Receipt>()).data).toEqual(first)
      expect(await db.selectFrom('posts').select('id').where('body', '=', post.text).execute()).toEqual([])
    }
    finally {
      if (oldWebhook === undefined) delete process.env.POSTLINE_POST_WEBHOOK_URL
      else process.env.POSTLINE_POST_WEBHOOK_URL = oldWebhook
      if (oldSecret === undefined) delete process.env.POSTLINE_POST_WEBHOOK_SECRET
      else process.env.POSTLINE_POST_WEBHOOK_SECRET = oldSecret
      if (created) {
        await db.deleteFrom('post_webhook_deliveries').where('payload', 'like', `%"postId":${created},%`).execute()
        await db.deleteFrom('post_targets').where('post_id', '=', created).execute()
        await db.deleteFrom('posts').where('id', '=', created).execute()
      }
      const keyHash = new Bun.CryptoHasher('sha256').update(key).digest('hex')
      await db.deleteFrom('post_submissions').where('request_key', '=', keyHash).execute()
      await revokeTokenById(token.accessToken.id)
    }
  })
})
