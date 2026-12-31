/**
 * The routes that answer without a session, written down.
 *
 * A route is public here when it carries neither session nor automation auth. The list is
 * compared exactly, in both directions: a route that becomes public fails the
 * suite, and so does one that stops being served. That is the point. Routes
 * can arrive from a framework upgrade or a config switch as easily as from
 * `routes/api.ts`, and nothing else in the suite would notice.
 *
 * To make a route public on purpose, add it below with the reason.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { listRegisteredRoutes } from '@stacksjs/router'
import { featureTest } from '@stacksjs/testing'

/** Declared in `routes/api.ts`. */
const APP_PUBLIC = [
  // Signing in, claiming an unclaimed workspace, and ending a session.
  'POST /api/login',
  'POST /api/register',
  'POST /api/logout',
  // Signing in with a passkey, and the code step after the password (#95).
  // Each needs what only the owner has: the passkey, or a challenge the
  // password just issued plus the authenticator's code.
  'POST /api/auth/passkeys/authentication/options',
  'POST /api/auth/passkeys/authentication',
  'POST /api/auth/two-factor/verify',
  // Hands a browser its CSRF cookie. Reads and changes nothing.
  'GET /api/csrf',
  // Instagram and Threads fetch a queued image from here, server to server.
  'GET /api/postline/media',
  'GET /api/postline/blog/media',
  // A reader of a post can follow an opaque short link. Creation needs a session.
  'GET /api/r/{code}',
  'HEAD /api/r/{code}',
  // One boolean for the first-run and sign-in pages, with no account details.
  'GET /api/postline/setup/availability',
  // A native app verifies a workspace address before opening sign-in.
  'GET /api/postline/workspace/connection',
  // Health for a load balancer: database and scheduler state, nothing else.
  'GET /api/postline/health',
  // The waitlist, 'POST /api/subscribe', is mounted only on the marketing
  // deployment (POSTLINE_SITE=marketing), never on an install; see
  // tests/unit/marketing-site.test.ts.
]

/** Registered by the framework itself, whatever the app's route files say. */
const FRAMEWORK_PUBLIC = [
  // Unsubscribe from a list, by the token in an email's link. Always mounted:
  // anyone ever emailed must be able to leave. The signup and its confirm
  // link (POST /api/email/subscribe, GET /api/email/confirm) are mounted only
  // on the marketing site (config/email.ts, newsletter.signup).
  'GET /api/email/unsubscribe',
  'POST /api/email/unsubscribe',
  'GET /_stacks/email/unsubscribe/{token}',
  'POST /_stacks/email/unsubscribe/{token}',
  'GET /_stacks/mail/preview',
  'GET /_stacks/mail/preview/{name}',
  'GET /_stacks/mail/preview/{name}/raw',
  // Installed apps check for signed releases before anyone signs in.
  'GET /api/updates/{platform}/{arch}',
  'GET /api/updates/files/{channel}/{target}/{version}/{file}',
  'GET /locale/{locale}',
  'GET /robots.txt',
  'POST /webhooks/email/commshq',
  'POST /webhooks/email/mailgun',
  'POST /webhooks/email/postmark',
  'POST /webhooks/email/postshiba',
  'POST /webhooks/email/sendgrid',
  'POST /webhooks/email/ses',
  // Provider-signed webhooks added by the framework. Both fail closed (401)
  // when their signing secrets are not configured.
  'POST /api/newsletter/webhooks/{provider}',
  'POST /webhooks/payments',
]

async function registeredRoutes() {
  // The first request is what loads the route files.
  await featureTest().get('/api/postline/queue')
  return listRegisteredRoutes()
}

const key = (route: { method: string, path: string }): string => `${route.method} ${route.path}`

describe('public routes', () => {
  test('are exactly the ones written down here', async () => {
    const routes = await registeredRoutes()
    const automation = routes.filter(route => route.middleware?.includes('postline-automation')).map(key).sort()
    expect(automation).toEqual(['POST /api/postline/v1/posts'])
    const open = routes.filter(route => !route.middleware?.some(name => name === 'auth' || name === 'postline-automation')).map(key).sort()

    expect(open).toEqual([...APP_PUBLIC, ...FRAMEWORK_PUBLIC].sort())
  })

  test('the workspace connection response identifies only the public protocol', async () => {
    const connection = await featureTest().get('/api/postline/workspace/connection')

    expect(connection.status).toBe(200)
    expect(await connection.json()).toEqual({ product: 'postline', protocol: 1 })
    expect(connection.headers.get('cache-control')).toBe('no-store')
    expect(connection.headers.getSetCookie().every(cookie => cookie.startsWith('X-CSRF-Token='))).toBe(true)

    const bootstrap = await featureTest().get('/api/postline/bootstrap')
    expect(bootstrap.status).toBe(401)
  })

  test.each([
    ['POSTLINE_SITE', 'marketing'],
    ['POSTLINE_DESKTOP_AGENT', '1'],
  ])('workspace connection is unavailable with %s=%s', async (name, value) => {
    const previous = process.env[name]
    process.env[name] = value
    try {
      const connection = await featureTest().get('/api/postline/workspace/connection')
      expect(connection.status).toBe(404)
      expect(connection.headers.getSetCookie().every(cookie => cookie.startsWith('X-CSRF-Token='))).toBe(true)
    }
    finally {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    }
  })

  test('every network connection route needs a session', async () => {
    const routes = await registeredRoutes()
    const connecting = routes.filter(route => /^\/api\/postline\/[a-z]+\/(auth|callback|connect)$/.test(route.path))

    // Five OAuth networks with auth + callback + connect, plus Bluesky,
    // Mastodon, and The Open Times, which connect with a pasted credential.
    expect(connecting.length).toBe(18)
    for (const route of connecting)
      expect(route.middleware).toContain('auth')
  })

  test.each([
    ['/api/dashboard/environment'],
    ['/api/dashboard/data/users'],
    ['/register'],
    ['/versions'],
    ['/schedule'],
  ])('%s is not served', async (path) => {
    const routes = await registeredRoutes()

    expect(routes.some(route => route.path === path)).toBe(false)
  })

  test.each([
    '/jobs/1/retry',
    '/jobs/1/cancel',
    '/api/buddy/jobs/1/retry',
    '/api/buddy/jobs/1/cancel',
  ])('%s is not reachable', async (path) => {
    const response = await featureTest().post(path, {})
    expect(response.status).toBe(404)
  })

  test('routes/ holds one route file', () => {
    // The server loads some `routes/*.ts` files by name, outside the registry
    // this suite can list: `routes/buddy.ts` was served at the root with no
    // middleware at all. Anything added here needs the same scrutiny as a
    // line in the list above.
    const files = readdirSync(join(import.meta.dir, '../../routes')).filter(name => name.endsWith('.ts'))

    expect(files).toEqual(['api.ts'])
  })

  test('a claimed desktop header does not sign anyone in', async () => {
    const response = await featureTest()
      .withHeaders({ 'x-postline-native': 'craft', 'host': 'localhost', 'origin': 'http://localhost' })
      .get('/api/postline/queue')

    expect(response.status).toBe(401)
  })

  test('an OAuth callback without a session is refused', async () => {
    for (const network of ['linkedin', 'instagram', 'threads', 'twitter', 'reddit']) {
      const response = await featureTest().get(`/api/postline/${network}/callback?code=x&state=y`)

      expect(response.status).toBe(401)
    }
  })

  test('framework webhook endpoints fail closed when unconfigured', async () => {
    const payments = await featureTest().post('/webhooks/payments', {})
    expect(payments.status).toBe(401)

    const newsletter = await featureTest().post('/api/newsletter/webhooks/ses', {})
    expect(newsletter.status).toBe(401)

    const commshq = await featureTest().post('/webhooks/email/commshq', {})
    expect(commshq.status).toBe(401)

    const postshiba = await featureTest().post('/webhooks/email/postshiba', {})
    expect(postshiba.status).toBe(401)
  })
})
