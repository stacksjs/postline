import { checkWorkspaceInBrowser, createBrowserHarness } from './desktop-browser'
import type { RunWebviewAppOptions } from '@stacksjs/desktop-build'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { desktopAppPaths, runWebviewApp as launch } from '@stacksjs/desktop-build'
import { defaultWorkspaceKeychain, WORKSPACE_KEY_ID_FILE, WORKSPACE_KEY_SERVICE } from '../../app/Desktop/keychain'

const HTML_TAG_RE = /<[^/!][^>"']*(?:"[^"]*"[^>"']*|'[^']*'[^>"']*)*>/g

function findFragmentPath(html: string, selector: string): string | null {
  if (typeof HTMLRewriter !== 'undefined') {
    let path: string | null = null
    new HTMLRewriter().on(selector, { element(element) { path = element.getAttribute('data-stx-fragment') } }).transform(html)
    return path
  }
  const attrPattern = (expr: string): RegExp => {
    const idMatch = /^#([\w-]+)$/.exec(expr)
    if (idMatch) return new RegExp(`\\bid="${idMatch[1]}"`)
    const attrEq = /^\[([\w-]+)="([^"]*)"\]$/.exec(expr)
    if (attrEq) return new RegExp(`\\b${attrEq[1]}="${attrEq[2]}"`)
    const attrOnly = /^\[([\w-]+)\]$/.exec(expr)
    if (attrOnly) return new RegExp(`\\b${attrOnly[1]}(?:=[\\s"']|[\\s>/])`)
    return /$^/
  }
  const parts = selector.trim().split(/\s+/)
  const first = parts[0]
  if (!first) return null
  const getFrag = (tag: string): string | null => /\bdata-stx-fragment="([^"]+)"/.exec(tag)?.[1] ?? null
  if (parts.length === 1) {
    const pat = attrPattern(first)
    for (const m of html.matchAll(HTML_TAG_RE)) {
      if (pat.test(m[0])) {
        const frag = getFrag(m[0])
        if (frag) return frag
      }
    }
    return null
  }
  const parentPat = attrPattern(first)
  for (const m of html.matchAll(HTML_TAG_RE)) {
    if (parentPat.test(m[0])) {
      const slice = html.slice((m.index ?? 0) + m[0].length)
      return getFrag(slice)
    }
  }
  return null
}

function countDisabledHistoryButtons(html: string): number {
  if (typeof HTMLRewriter !== 'undefined') {
    let count = 0
    new HTMLRewriter().on('button[disabled]', { element(element) {
      if (element.hasAttribute('data-workspace-back') || element.hasAttribute('data-workspace-forward'))
        count++
    } }).transform(html)
    return count
  }
  let count = 0
  for (const m of html.matchAll(HTML_TAG_RE)) {
    const tag = m[0]
    if (!/^<button\b/i.test(tag)) continue
    if (/(?:^|\s)disabled(?:\s*=|[\s>/])/.test(tag) && (/\bdata-workspace-back\b/.test(tag) || /\bdata-workspace-forward\b/.test(tag)))
      count++
  }
  return count
}

export async function runWebviewApp(options: RunWebviewAppOptions): Promise<number> {
  const testHome = process.cwd()
  const browser = Bun.env.POSTLINE_SMOKE_MODE === 'browser'
  const appName = browser ? 'Postline Desktop Browser Check' : 'Postline Desktop Check'
  const paths = desktopAppPaths(appName, { home: testHome, env: {} })
  const harness = browser ? createBrowserHarness() : undefined
  let currentLaunchUrl = ''
  let workspaceExitCode = 1

  try {
    const manifest = harness
      ? {
          ...options.manifest,
          publicPaths: [...(options.manifest.publicPaths ?? []), harness.path, harness.resultPath],
        }
      : options.manifest
    const moduleLoader = harness && options.module
      ? async () => {
          const loaded = await options.module!()
          const target = typeof loaded === 'object' && loaded !== null && 'default' in loaded && loaded.default
            ? loaded.default as Record<string, unknown>
            : loaded as Record<string, unknown>
          const baseFetch = typeof target.fetch === 'function' ? target.fetch as (request: Request, context: unknown) => Promise<Response | undefined> | Response | undefined : undefined
          return {
            ...target,
            fetch(request: Request, context: unknown) {
              const handled = harness.handle(request, currentLaunchUrl)
              if (handled) return handled
              return baseFetch?.(request, context)
            },
          }
        }
      : options.module

    const launcherExitCode = await launch({
      ...options,
      manifest,
      module: moduleLoader,
      paths,
      logWhenDetached: false,
      spawn(command) {
        // Exchange the one-time launch URL in the HTTP client or Craft window.
        const launchUrl = command.find(arg => arg.startsWith('http://127.0.0.1:'))
        currentLaunchUrl = launchUrl ?? ''
        const workspace = launchUrl && (harness
          ? checkWorkspaceInBrowser(new URL(harness.path, launchUrl).href, harness.verdict)
          : checkWorkspace(launchUrl, paths.dataDir))
        const exited = workspace
          ? workspace.catch((error) => {
              console.error(error instanceof Error ? error.message : String(error))
              return 1
            })
          : Promise.resolve(1)
        return {
          exited: exited.then((code) => {
            workspaceExitCode = code
            return code
          }),
          kill() {},
        }
      },
    })
    // The launcher treats a closed window as a normal exit. CI also needs
    // the verdict from the assertions that took the window's place.
    return launcherExitCode || workspaceExitCode
  }
  finally {
    const keyId = join(paths.dataDir, WORKSPACE_KEY_ID_FILE)
    if (existsSync(keyId))
      await defaultWorkspaceKeychain(paths.dataDir).delete({ service: WORKSPACE_KEY_SERVICE, name: readFileSync(keyId, 'utf8').trim() })
    process.chdir(testHome)
  }
}

async function checkWorkspace(launchUrl: string, dataDir: string): Promise<number> {
  const { origin } = new URL(launchUrl)
  const failures: string[] = []
  let csrfToken = ''

  function check(what: string, passed: boolean, detail = ''): void {
    console.log(`${passed ? 'ok  ' : 'FAIL'} ${what}${!passed && detail ? `: ${detail}` : ''}`)
    if (!passed) failures.push(what)
  }

  const unauthenticated = await fetch(`${origin}/api/postline/bootstrap`, { redirect: 'manual' })
  check('the agent refuses a connection without a window session', unauthenticated.status === 401, String(unauthenticated.status))
  const entry = await fetch(launchUrl, { redirect: 'manual' })
  const sessionCookie = entry.headers.getSetCookie()[0]?.split(';')[0]
  if (!sessionCookie || ![302, 303].includes(entry.status))
    throw new Error(`The agent did not issue a window session (HTTP ${entry.status}).`)

  async function call(method: string, path: string, payload?: Record<string, string> | FormData | string, cookie?: string): Promise<{ status: number, type: string, text: string, headers: Headers }> {
    const isJson = typeof payload === 'string'
    const body = isJson || payload instanceof FormData
      ? payload
      : payload && Object.entries(payload).reduce((data, [key, value]) => (data.set(key, value), data), new FormData())
    const headers: Record<string, string> = { origin, cookie: [sessionCookie, cookie].filter(Boolean).join('; ') }
    if (isJson) headers['content-type'] = 'application/json'
    if (csrfToken && method !== 'GET') {
      headers.cookie += `; X-CSRF-Token=${csrfToken}`
      headers['x-csrf-token'] = csrfToken
    }
    const response = await fetch(`${origin}${path}`, { method, body, headers, redirect: 'manual' })
    const issued = response.headers.get('set-cookie')?.match(/X-CSRF-Token=([0-9a-f]+)/)?.[1]
    if (issued) csrfToken = issued

    return {
      status: response.status,
      type: response.headers.get('content-type')?.split(';')[0] ?? '',
      text: await response.text(),
      headers: response.headers,
    }
  }

  check('the working directory is the data directory', realpathSync(process.cwd()) === realpathSync(dataDir))
  check('the launcher points SQLite at the workspace', process.env.DB_CONNECTION === 'sqlite' && process.env.DB_DATABASE_PATH === join(dataDir, 'postline.sqlite'))
  const keychainItem = { service: WORKSPACE_KEY_SERVICE, name: readFileSync(join(dataDir, WORKSPACE_KEY_ID_FILE), 'utf8').trim() }
  const storedKey = await defaultWorkspaceKeychain(dataDir).get(keychainItem)
  check('the workspace key is in Keychain', Boolean(storedKey) && storedKey === process.env.APP_KEY)
  check('there is no plaintext key file', !existsSync(join(dataDir, 'app.key')))

  // Postline's own config/, not the framework's defaults (#196). The framework
  // loads config/ by a dynamic import relative to the working directory, which
  // is the data directory here, so a silent fall-back would look like this:
  // passkeys off, a framework sender, the framework's mailbox server on.
  {
    const { config } = await import('@stacksjs/config')
    check('the app runs on Postline\'s config: passkeys', config.auth?.passkeys?.enabled === true && config.auth.passkeys.name === 'Postline', JSON.stringify(config.auth?.passkeys))
    check('the app runs on Postline\'s config: mail', String(config.email?.from?.address || '').startsWith('no-reply@') && (config.email as { server?: { enabled?: boolean } }).server?.enabled === false, JSON.stringify(config.email?.from))
  }

  async function checkDeferredControls(html: string, name: string, selector: string, expectedMarkup: string): Promise<string> {
    const path = findFragmentPath(html, selector)
    check(`the compiled ${name} is deferred`, Boolean(path) && !html.includes(expectedMarkup))
    if (!path) return ''
    const anonymous = await fetch(origin + path)
    check(`the desktop gate protects ${name}`, anonymous.status === 401, String(anonymous.status))
    const content = await call('GET', path)
    const fragment: string = content.status === 200 && content.type === 'application/json' ? JSON.parse(content.text).html : ''
    check(`a signed-in window can load ${name}`, fragment.includes(expectedMarkup))
    return fragment
  }

  const page = await call('GET', '/composer')
  check('Composer comes from the built views', page.status === 200 && page.text.includes('data-testid="composer-page"'), `${page.status} ${page.type}`)
  const disabledHistoryButtons = countDisabledHistoryButtons(page.text)
  check('the history controls are disabled before they know the window history', disabledHistoryButtons === 2)
  const stylesheet = /href="(\/_stx\/style\.[a-f0-9]{16}\.css)"/.exec(page.text)?.[1]
  check('the compiled Composer links a fingerprinted stylesheet', Boolean(stylesheet))
  if (stylesheet) {
    const headers = { origin, cookie: sessionCookie }
    const plain = await fetch(origin + stylesheet, { headers: { ...headers, 'accept-encoding': 'identity' } })
    const compressed = await fetch(origin + stylesheet, {
      headers: { ...headers, 'accept-encoding': 'gzip' },
      decompress: false,
    })
    const css = await plain.text()
    const gzip = await compressed.arrayBuffer()
    check('the compiled agent serves fingerprinted CSS with an immutable cache', [plain, compressed].every(asset =>
      asset.ok && asset.headers.get('content-type')?.startsWith('text/css')
        && asset.headers.get('cache-control') === 'public, max-age=31536000, immutable'
        && asset.headers.get('vary') === 'Accept-Encoding'))
    check('gzip preserves the stylesheet and reduces its transfer size', !plain.headers.has('content-encoding')
      && compressed.headers.get('content-encoding') === 'gzip'
      && gzip.byteLength < new TextEncoder().encode(css).byteLength
      && new TextDecoder().decode(Bun.gunzipSync(gzip)) === css)
  }
  const settings = await call('GET', '/settings')
  check('Settings comes from the built views', settings.status === 200 && settings.text.includes('data-testid="settings-page"'), `${settings.status} ${settings.type}`)
  check('the compiled Settings document is smaller than 100 KB', Buffer.byteLength(settings.text) < 100_000)
  await checkDeferredControls(settings.text, 'Settings General pane', '[data-settings-pane="general"]', 'data-workspace-name')
  const channels = await checkDeferredControls(settings.text, 'Settings Channels pane', '[data-settings-pane="channels"]', 'data-workspace-channels')
  await checkDeferredControls(settings.text, 'Settings Cleanup pane', '[data-settings-pane="deletion"]', 'data-purge-preview-actions')
  await checkDeferredControls(page.text, 'Composer scheduling controls', '[data-composer-actions] [data-stx-fragment]', 'data-postline-schedule-picker')
  await checkDeferredControls(page.text, 'Workspace command search panel', '[data-command-dialog] [data-stx-fragment]', 'id="workspace-command-results"')
  await checkDeferredControls(page.text, 'Workspace More navigation', '[data-postline-mobile-menu] [data-stx-fragment]', 'data-mobile-more-links')
  await checkDeferredControls(page.text, 'Composer attachment rows', '[data-attached-images] [data-stx-fragment]', 'data-image-alt')
  await checkDeferredControls(page.text, 'Composer live preview', '[data-stx-defer-fragment="composer-preview"]', 'data-preview-copy')
  await checkDeferredControls(page.text, 'Composer Saved Text dialog', '[data-stx-defer-fragment="composer-saved-text"]', 'data-saved-text-library')
  const queue = await call('GET', '/queue')
  await checkDeferredControls(queue.text, 'Queue posting slots', '[data-posting-slots] [data-stx-fragment]', 'data-posting-slot-form')
  await checkDeferredControls(queue.text, 'Queue bulk scheduling', '[data-stx-defer-fragment="queue-selection-schedule"]', 'data-queue-selection-schedule')
  await checkDeferredControls(queue.text, 'Queue recurring posts', '[data-recurring-posts] [data-stx-fragment]', 'data-recurring-dialog')
  const campaigns = await call('GET', '/campaigns')
  await checkDeferredControls(campaigns.text, 'Campaigns plan', '[data-stx-defer-fragment="campaign-plan"]', 'data-campaign-day')
  await checkDeferredControls(campaigns.text, 'Campaigns assistant', '[data-stx-defer-fragment="campaign-assistant"]', 'data-campaign-assistant-panel')
  const inbox = await call('GET', '/inbox')
  await checkDeferredControls(inbox.text, 'Inbox public activity', '#inbox-public-activity [data-stx-fragment]', 'data-testid="public-inbox"')
  await checkDeferredControls(inbox.text, 'Inbox conversation', '[data-stx-defer-fragment="inbox-conversation"]', 'data-inbox-thread')
  await checkDeferredControls(inbox.text, 'Inbox X account actions', '[data-stx-defer-fragment="inbox-x-accounts"]', 'data-inbox-x-sync')
  const hasCsrfBootstrap = (source: string): boolean => source.includes('/api/csrf') && source.includes('X-CSRF-Token')
  async function pageIncludes(html: string, matches: (source: string) => boolean): Promise<boolean> {
    if (matches(html)) return true
    for (const [, path] of html.matchAll(/<script\b[^>]*\bsrc="(\/_stx\/[^" ]+)"/g)) {
      const script = await call('GET', path!)
      if (script.status === 200 && matches(script.text)) return true
    }
    return false
  }
  check('Composer bootstraps CSRF protection', await pageIncludes(page.text, hasCsrfBootstrap))
  check('Settings bootstraps CSRF protection', await pageIncludes(settings.text, hasCsrfBootstrap))
  const analytics = await call('GET', '/analytics')
  check('the desktop Analytics view survives its marketing namesake', analytics.status === 200 && analytics.text.includes('data-testid="analytics-page"'))
  const analyticsResults = await checkDeferredControls(analytics.text, 'Analytics results', '[data-stx-defer-fragment="analytics-results"]', 'data-analytics-chart')
  const writing = await call('GET', '/writing')
  await checkDeferredControls(writing.text, 'Writing posts', '[data-stx-defer-fragment="writing-posts"]', 'data-blog-row')
  const legacyChannels = await call('GET', '/accounts?linkedin=tested&setup=1')
  check('old Channels links redirect to Settings with their query intact', legacyChannels.status === 302
    && legacyChannels.headers.get('location') === '/settings?pane=channels&linkedin=tested&setup=1')
  const language = Bun.env.POSTLINE_SMOKE_LOCALE === 'es' ? 'es' : 'en'
  const spanish = language === 'es'
  const xBrowser = spanish
    ? {
        signIn: 'Selecciona Verificar sesión antes de leer los datos de X.',
        layout: 'Abre una página de búsqueda o menciones de X que se pueda leer y selecciona Verificar sesión para reanudar las lecturas.',
        signInAlert: 'El inicio de sesión de X requiere atención',
        layoutAlert: 'Lecturas de X en pausa',
        invalidPublishResult: 'Postline no pudo leer el resultado de la publicación en el navegador de X.',
        publishUnconfirmed: 'X no confirmó si se publicó el contenido. Los reintentos están en pausa. Abre el perfil original de X para comprobar el resultado.',
        publishLayout: 'Postline no pudo comprobar los controles del editor de X. Selecciona Verificar sesión en Canales para volver a comprobarlos.',
        deletePostChanged: 'Esta publicación de X cambió. Revísala de nuevo antes de eliminarla.',
        deleteUnconfirmed: 'X no confirmó la eliminación anterior. Revisa la publicación en X.',
      }
    : {
        signIn: 'Check the X browser sign-in before reading its data.',
        layout: 'Open a readable X Search or Mentions page and select Check sign-in to resume browser reads.',
        signInAlert: 'X browser sign-in needs attention',
        layoutAlert: 'X browser reads paused',
        invalidPublishResult: 'Postline could not read the X browser publish result.',
        publishUnconfirmed: 'X did not confirm whether the post went out. Retries are paused. Open the original X profile to check the result.',
        publishLayout: 'Postline could not verify the X Composer controls. Check sign-in in Channels to run another health check.',
        deletePostChanged: 'This X post changed. Check the post again before deleting it.',
        deleteUnconfirmed: 'X did not confirm the previous deletion. Check the post on X.',
      }
  const guidePath = spanish ? '/docs/es/networks/x.md' : '/docs/networks/x.md'
  const guideStep = spanish ? 'Abre developer.x.com' : 'Open developer.x.com'
  check('the compiled Channels pane uses its network setup guide', settings.text.includes(`<html lang="${language}">`)
    && await pageIncludes(channels, source => source.includes(guidePath) && source.includes(guideStep)))
  const marketing = await call('GET', '/features/analytics')
  check('the desktop does not serve the marketing Analytics page', marketing.status !== 200)

  const front = await call('GET', '/')
  check('the landing page sends the window to the workspace', front.status === 302)

  const script = await call('GET', '/assets/scripts/view-code.ts')
  check('a workspace script is served as JavaScript', script.status === 200 && script.type === 'text/javascript' && !/\binterface\s+\w+\s*\{/.test(script.text), `${script.status} ${script.type}`)
  const alertsScript = await call('GET', '/assets/scripts/desktop-alerts.ts')
  check('the compiled workspace can load native alerts on demand', alertsScript.status === 200
    && alertsScript.type === 'text/javascript' && alertsScript.text.includes('bindDesktopAlerts'))
  const xPurgeScript = await call('GET', '/assets/scripts/x-browser-purge.ts')
  check('compiled desktop alerts can load the X cleanup module on demand',
    alertsScript.text.includes('/assets/scripts/x-browser-purge.ts') && xPurgeScript.status === 200
    && xPurgeScript.type === 'text/javascript' && xPurgeScript.text.includes('bindXBrowserPurge'),
  `${xPurgeScript.status} ${xPurgeScript.type}`)
  const chartScript = await call('GET', '/assets/scripts/analytics-chart.ts')
  check('the compiled Analytics view can load its chart on demand', analyticsResults.includes('data-view-code="/assets/scripts/view-code.ts"')
    && chartScript.status === 200 && chartScript.type === 'text/javascript' && chartScript.text.includes('drawPublishingChart'))
  const queueView = await call('GET', '/queue')
  const xReview = await call('GET', '/assets/scripts/x-browser-review.ts')
  const xDelete = await call('GET', '/assets/scripts/x-browser-delete.ts')
  check('the compiled Queue can load the X inspector on demand', queueView.status === 200
    && !queueView.text.includes('AppTabBar_Profile_Link') && script.text.includes('/assets/scripts/x-browser-review.ts')
    && xReview.status === 200 && xReview.type === 'text/javascript' && xReview.text.includes('reviewXPost'), `Queue ${queueView.status}, inspector ${xReview.status} ${xReview.type}`)
  check('the compiled Queue can load X deletion on demand', script.text.includes('/assets/scripts/x-browser-delete.ts')
    && xDelete.status === 200 && xDelete.type === 'text/javascript' && xDelete.text.includes('deleteXBrowserPost'), `${xDelete.status} ${xDelete.type}`)
  const erasure = await call('GET', '/assets/scripts/workspace-erasure.ts')
  check('the compiled Settings can load erasure on demand', settings.status === 200
    && !settings.text.includes('AppTabBar_Profile_Link') && script.text.includes('/assets/scripts/workspace-erasure.ts')
    && erasure.status === 200 && erasure.type === 'text/javascript' && erasure.text.includes('eraseWorkspace'), `${erasure.status} ${erasure.type}`)

  for (const path of ['/api/csrf', '/api/postline/bootstrap', '/api/postline/providers', '/api/postline/queue', '/api/postline/recurring-posts', '/api/postline/draft-feeds', '/api/postline/accounts', '/api/postline/analytics', '/api/postline/campaigns', '/api/postline/listening', '/api/postline/inbox/mentions', '/api/postline/settings/retention']) {
    const read = await call('GET', path)
    check(`GET ${path}`, read.status === 200, `${read.status} ${read.text.slice(0, 160)}`)
  }

  const shortLinks = await call('GET', '/api/postline/analytics/links')
  check('the Mac agent reports short links unavailable without a public server', shortLinks.status === 200 && JSON.parse(shortLinks.text).data.enabled === false)
  const shortRedirect = await call('GET', '/api/r/1234567890abcdef')
  check('the Mac agent never serves a public redirect', shortRedirect.status === 404 && !shortRedirect.headers.has('location'))

  const unsigned = csrfToken
  csrfToken = ''
  const refused = await call('POST', '/api/postline/queue', { text: 'Sent without a CSRF token.', providers: 'blog' })
  check('a write without the CSRF token is refused', refused.status === 403, `${refused.status} ${refused.text.slice(0, 160)}`)
  csrfToken = unsigned
  check('the agent issued a CSRF token', csrfToken.length === 64, String(csrfToken.length))

  const presetsPath = '/api/postline/composer/presets'
  const saved = await call('POST', presetsPath, { kind: 'hashtags', name: 'Product update', body: '#Postline, OpenSource' })
  const preset = saved.status === 200 ? JSON.parse(saved.text).data : null
  check('the agent stores saved Composer text', preset?.body === '#Postline #OpenSource', `${saved.status} ${saved.text.slice(0, 160)}`)
  const presets = await call('GET', presetsPath)
  check('the agent lists saved Composer text', presets.status === 200 && JSON.parse(presets.text).data.some((row: { uuid: string }) => row.uuid === preset?.uuid))
  if (preset) {
    const removed = await call('POST', `${presetsPath}/delete`, { uuid: preset.uuid })
    check('the agent deletes saved Composer text', removed.status === 200)
  }

  const hostedCallback = 'https://previous-workspace.example/api/postline/twitter/callback'
  const app = await call('POST', '/api/postline/network-apps', {
    provider: 'twitter',
    client_id: 'postline-desktop-test',
    client_secret: 'test-only',
    redirect_url: hostedCallback,
  })
  check('the desktop reports its actual callback even when the saved app came from a hosted workspace', app.status === 200
    && JSON.parse(app.text).data?.redirectUrl === `${origin}/api/postline/twitter/callback`)
  const updatedApp = await call('POST', '/api/postline/network-apps', {
    provider: 'twitter',
    client_id: 'postline-desktop-test',
    client_secret: 'replacement-test-secret',
  })
  {
    using appDatabase = new Database(join(dataDir, 'postline.sqlite'), { readonly: true })
    const storedApp = appDatabase.query<{ redirect_url: string }, []>("SELECT redirect_url FROM network_apps WHERE provider = 'twitter'").get()
    check('editing the app on Mac keeps the saved hosted callback and still reports the actual local address', updatedApp.status === 200
      && JSON.parse(updatedApp.text).data?.redirectUrl === `${origin}/api/postline/twitter/callback`
      && storedApp?.redirect_url === hostedCallback)
  }
  const consentPath = '/api/postline/desktop-network-consent'
  const messages = spanish
    ? {
        choose: 'Elige la red que quieres conectar.',
        expired: 'La conexión caducó o se inició en otro navegador. Vuelve a iniciarla desde Canales.',
        finish: 'Vuelve a Postline para terminar la conexión. Puedes cerrar esta pestaña.',
        denied: 'La red no autorizó la conexión. Vuelve a intentarlo desde Canales.',
      }
    : {
        choose: 'Choose a network to connect.',
        expired: 'This connection expired or was started in another browser. Start again from Channels.',
        finish: 'Return to Postline to finish connecting. You can close this tab.',
        denied: 'The network did not authorize the connection. Try connecting again from Channels.',
      }
  const invalidProvider = await call('POST', consentPath, JSON.stringify({ operation: 'begin' }))
  check('the consent endpoint uses the bundled workspace language', invalidProvider.status === 422
    && JSON.parse(invalidProvider.text).error === messages.choose)
  const beginConsent = JSON.stringify({ operation: 'begin', provider: 'twitter' })
  const outside = await fetch(origin + consentPath, {
    method: 'POST', body: beginConsent, headers: { 'Content-Type': 'application/json', 'Origin': origin },
  })
  check('the default browser cannot start a connection outside the Postline window', outside.status === 401)
  const initiated = await call('POST', consentPath, beginConsent)
  check('the desktop initiates consent for the default browser', initiated.status === 200, initiated.text)
  if (initiated.status === 200) {
    const { launchUrl, id } = JSON.parse(initiated.text).data
    const external = await fetch(launchUrl, { redirect: 'manual' })
    const location = new URL(external.headers.get('Location') ?? '/', origin)
    const state = location.searchParams.get('state')
    const flowCookie = external.headers.getSetCookie().find(cookie => cookie.startsWith('stacks_oauth_'))
    const externalCookie = flowCookie?.split(';')[0]
    check('the default browser gets a loopback callback, PKCE and its own Lax cookie', external.status === 302
      && location.searchParams.get('redirect_uri') === `${origin}/api/postline/twitter/callback`
      && location.searchParams.get('code_challenge_method') === 'S256'
      && /^[a-f0-9]{64}$/.test(state ?? '') && flowCookie?.includes('SameSite=Lax') === true)
    const replayLaunch = await fetch(launchUrl, { redirect: 'manual' })
    check('the browser launch ticket is single-use', replayLaunch.status === 400)
    check('the expired consent tab uses the bundled workspace language', replayLaunch.headers.get('Content-Language') === language
      && await replayLaunch.text() === messages.expired)
    if (state && externalCookie) {
      const tail = `?error=access_denied&state=${state}`
      const wrong = await fetch(`${origin}/api/postline/threads/callback${tail}`, { headers: { cookie: externalCookie } })
      const missing = await fetch(`${origin}/api/postline/twitter/callback${tail}`)
      check('callback requires the original network and browser proof', wrong.status === 400 && missing.status === 400)
      const cancel = await fetch(`${origin}/api/postline/twitter/callback${tail}`, { headers: { cookie: externalCookie } })
      check('desktop accepts the verified denial without the workspace cookie', cancel.status === 200
        && cancel.headers.get('Set-Cookie')?.includes('Max-Age=0') === true && !cancel.headers.has('location'))
      check('the consent return tab uses the bundled workspace language', cancel.headers.get('Content-Language') === language
        && await cancel.text() === messages.finish)
      const poll = JSON.stringify({ operation: 'result', id })
      const result = await call('POST', consentPath, poll)
      const retried = await call('POST', consentPath, poll)
      const externalResult = await fetch(origin + consentPath, {
        method: 'POST', body: poll, headers: { 'Content-Type': 'application/json', 'Origin': origin },
      })
      check('the result stays available for retries in the Postline window only', result.status === 200
        && JSON.parse(result.text).data?.location?.startsWith('/settings?pane=channels&twitter=error') === true
        && retried.text === result.text && externalResult.status === 401)
      const destination = new URL(JSON.parse(result.text).data?.location ?? '/', origin)
      check('Channels receives the localized reason the connection failed', destination.searchParams.get('message') === messages.denied)
      const replayCallback = await fetch(`${origin}/api/postline/twitter/callback${tail}`, { headers: { cookie: externalCookie } })
      check('the verified browser callback is also single-use', replayCallback.status === 400)
    }
  }

  const publicApp = await call('POST', '/api/postline/network-apps', {
    provider: 'twitter', client_id: 'postline-desktop-public', public_client: '1',
  })
  const publicSettings = JSON.parse(publicApp.text).data
  check('the Mac can replace a confidential X app with a client ID only', publicApp.status === 200
    && publicSettings?.configured && publicSettings.publicClient && !publicSettings.hasSecret)
  const tested = await call('POST', consentPath, JSON.stringify({ operation: 'begin', provider: 'twitter', test: true }))
  if (tested.status !== 200) throw new Error('Could not start the desktop X connection test.')
  const testConsent = JSON.parse(tested.text).data
  const testLaunch = await fetch(testConsent.launchUrl, { redirect: 'manual' })
  const testAuthorization = new URL(testLaunch.headers.get('Location') ?? '/', origin)
  const testState = testAuthorization.searchParams.get('state')
  const testCookie = testLaunch.headers.getSetCookie().find(cookie => cookie.startsWith('stacks_oauth_'))?.split(';')[0]
  if (!testState || !testCookie) throw new Error('The system browser did not receive the X test flow.')

  const realFetch = globalThis.fetch
  let verifiedTokenRequest = false
  let profileRead = false
  globalThis.fetch = (async (input, options) => {
    const request = new Request(input, options)
    const url = new URL(request.url)
    if (url.origin !== 'https://api.twitter.com') return realFetch(input, options)
    if (url.pathname === '/2/oauth2/token') {
      const body = new URLSearchParams(await request.text())
      const proof = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')
      verifiedTokenRequest = request.method === 'POST'
        && body.get('code') === 'fixture-x-code'
        && body.get('client_id') === 'postline-desktop-public'
        && !request.headers.has('Authorization') && !body.has('client_secret')
        && body.get('redirect_uri') === `${origin}/api/postline/twitter/callback`
        && proof === testAuthorization.searchParams.get('code_challenge')
      return Response.json({ access_token: 'fixture-x-test-token', expires_in: 3600 })
    }
    if (url.pathname === '/2/users/me') {
      profileRead = request.headers.get('Authorization') === 'Bearer fixture-x-test-token'
      return Response.json({ data: { id: '123', username: 'fixture_test', name: 'Fixture' } })
    }
    throw new Error('Unexpected X fixture endpoint.')
  }) as typeof fetch
  try {
    const query = new URLSearchParams({ state: testState, code: 'fixture-x-code' })
    const accepted = await fetch(`${origin}/api/postline/twitter/callback?${query}`, { headers: { cookie: testCookie } })
    const result = await call('POST', consentPath, JSON.stringify({ operation: 'result', id: testConsent.id }))
    const accounts = await call('GET', '/api/postline/accounts')
    check('desktop Test connection uses public-client PKCE and leaves accounts unchanged', accepted.status === 200
      && verifiedTokenRequest && profileRead && JSON.parse(result.text).data?.location === '/settings?pane=channels&twitter=tested'
      && !accounts.text.includes('fixture_test'))
  }
  finally {
    globalThis.fetch = realFetch
  }

  const linkedInApp = await call('POST', '/api/postline/network-apps', {
    provider: 'linkedin', client_id: 'postline-linkedin-fixture', public_client: '1',
  })
  const linkedInSettings = JSON.parse(linkedInApp.text).data
  check('the Mac can save a LinkedIn app without a client secret', linkedInApp.status === 200
    && linkedInSettings?.configured && linkedInSettings.allowsPublicClient && linkedInSettings.publicClient && !linkedInSettings.hasSecret)
  const beginLinkedIn = await call('POST', consentPath, JSON.stringify({ operation: 'begin', provider: 'linkedin' }))
  if (beginLinkedIn.status !== 200) throw new Error('Could not start the desktop LinkedIn flow.')
  const linkedInConsent = JSON.parse(beginLinkedIn.text).data
  const linkedInLaunch = await fetch(linkedInConsent.launchUrl, { redirect: 'manual' })
  const linkedInAuthorization = new URL(linkedInLaunch.headers.get('Location') ?? '/', origin)
  const linkedInState = linkedInAuthorization.searchParams.get('state')
  const linkedInCookie = linkedInLaunch.headers.getSetCookie().find(cookie => cookie.startsWith('stacks_oauth_'))?.split(';')[0]
  if (!linkedInState || !linkedInCookie) throw new Error('The system browser did not receive the LinkedIn flow.')
  const linkedInCallback = `${origin}/api/postline/linkedin/callback`
  check('LinkedIn native consent uses its PKCE endpoint and this agent’s loopback callback', linkedInLaunch.status === 302
    && linkedInAuthorization.origin === 'https://www.linkedin.com'
    && linkedInAuthorization.pathname === '/oauth/native-pkce/authorization'
    && linkedInAuthorization.searchParams.get('redirect_uri') === linkedInCallback
    && linkedInAuthorization.searchParams.get('code_challenge_method') === 'S256')

  let linkedInTokenVerified = false
  globalThis.fetch = (async (input, options) => {
    const request = new Request(input, options)
    const url = new URL(request.url)
    if (url.origin === 'https://www.linkedin.com' && url.pathname === '/oauth/v2/accessToken') {
      const body = new URLSearchParams(await request.text())
      const proof = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url')
      linkedInTokenVerified = request.method === 'POST'
        && body.get('code') === 'fixture-linkedin-code' && body.get('client_id') === 'postline-linkedin-fixture'
        && body.get('redirect_uri') === linkedInCallback && !body.has('client_secret')
        && proof === linkedInAuthorization.searchParams.get('code_challenge')
      return Response.json({ access_token: 'fixture-linkedin-token', expires_in: 3600 })
    }
    if (url.origin === 'https://api.linkedin.com' && url.pathname === '/v2/userinfo'
      && request.headers.get('Authorization') === 'Bearer fixture-linkedin-token') {
      return Response.json({ sub: 'fixture-linkedin-member', name: 'LinkedIn member fixture' })
    }
    if (url.hostname.endsWith('.linkedin.com')) throw new Error('Unexpected LinkedIn fixture endpoint.')
    return realFetch(input, options)
  }) as typeof fetch
  try {
    const query = new URLSearchParams({ state: linkedInState, code: 'fixture-linkedin-code' })
    const accepted = await fetch(`${linkedInCallback}?${query}`, { headers: { cookie: linkedInCookie } })
    const result = await call('POST', consentPath, JSON.stringify({ operation: 'result', id: linkedInConsent.id }))
    const accounts = await call('GET', '/api/postline/accounts')
    check('the Mac exchanges the LinkedIn code with its bound verifier and saves the member', accepted.status === 200
      && linkedInTokenVerified && JSON.parse(result.text).data?.location === '/settings?pane=channels&linkedin=connected'
      && accounts.text.includes('LinkedIn member fixture') && !accounts.text.includes('fixture-linkedin-token'))
  }
  finally {
    globalThis.fetch = realFetch
  }

  const instagramPages = await call('GET', '/api/postline/instagram/pages')
  const expiredSelection = spanish
    ? 'Vuelve a conectar Instagram desde Canales.'
    : 'Connect Instagram again from Channels.'
  check('the compiled agent explains a missing Instagram Page selection in the workspace language', instagramPages.status === 422
    && JSON.parse(instagramPages.text)?.error?.includes(expiredSelection) === true,
  `${instagramPages.status} ${instagramPages.type}`)

  const instagramApp = await call('POST', '/api/postline/network-apps', {
    provider: 'instagram', client_id: 'postline-instagram-fixture', client_secret: 'test-only',
  })
  if (instagramApp.status !== 200) throw new Error('Could not save the Instagram fixture app.')
  const beginInstagram = await call('POST', consentPath, JSON.stringify({ operation: 'begin', provider: 'instagram' }))
  if (beginInstagram.status !== 200) throw new Error('Could not start the desktop Instagram flow.')
  const instagramConsent = JSON.parse(beginInstagram.text).data
  const instagramLaunch = await fetch(instagramConsent.launchUrl, { redirect: 'manual' })
  const instagramState = new URL(instagramLaunch.headers.get('Location') ?? '/', origin).searchParams.get('state')
  const instagramCookie = instagramLaunch.headers.getSetCookie().find(cookie => cookie.startsWith('stacks_oauth_'))?.split(';')[0]
  if (!instagramState || !instagramCookie) throw new Error('The system browser did not receive the Instagram fixture flow.')

  globalThis.fetch = (async (input, options) => {
    const request = new Request(input, options)
    const url = new URL(request.url)
    if (url.origin !== 'https://graph.facebook.com') return realFetch(input, options)
    if (url.pathname.endsWith('/oauth/access_token'))
      return Response.json({ access_token: 'fixture-meta-user-token', expires_in: 1_000 })
    if (url.pathname.endsWith('/me/accounts'))
      return Response.json({ data: [{
        id: '34', name: 'Fixture Page', access_token: 'fixture-meta-page-token',
        instagram_business_account: { id: '1234', username: 'fixture_ig' },
      }] })
    throw new Error('Unexpected Meta fixture endpoint.')
  }) as typeof fetch
  try {
    const query = new URLSearchParams({ state: instagramState, code: 'fixture-meta-code' })
    const external = await fetch(`${origin}/api/postline/instagram/callback?${query}`, { headers: { cookie: instagramCookie } })
    const result = await call('POST', consentPath, JSON.stringify({ operation: 'result', id: instagramConsent.id }))
    const destination = new URL(JSON.parse(result.text).data?.location ?? '/', origin)
    const state = destination.searchParams.get('instagram_state')
    const selectionCookie = result.headers.getSetCookie().find(cookie => cookie.startsWith('stacks_oauth_'))?.split(';')[0]
    check('Instagram hands the Page-selection cookie only to Postline', external.status === 200
      && !external.headers.get('Set-Cookie')?.includes('/api/postline/instagram/pages')
      && destination.searchParams.get('instagram') === 'choose'
      && Boolean(state && selectionCookie))
    if (state && selectionCookie) {
      const pagesPath = '/api/postline/instagram/pages'
      const params = new URLSearchParams({ state })
      const unbound = await call('GET', `${pagesPath}?${params}`)
      const bound = await call('GET', `${pagesPath}?${params}`, undefined, selectionCookie)
      const unauthorized = await call('POST', pagesPath, JSON.stringify({ state, page_id: '35' }), selectionCookie)
      const unauthorizedPage = spanish
        ? 'Elige una página de Facebook de la lista autorizada por Meta.'
        : 'Choose a Facebook Page from the list Meta authorized.'
      check('the compiled agent explains an unauthorized Instagram Page in the workspace language', unauthorized.status === 422
        && JSON.parse(unauthorized.text)?.error === unauthorizedPage, `${unauthorized.status} ${unauthorized.type}`)
      const selected = await call('POST', pagesPath, JSON.stringify({ state, page_id: '34' }), selectionCookie)
      check('the Postline window can select the authorized Page using the issued cookie', unbound.status === 422
        && bound.status === 200 && bound.text.includes('Fixture Page') && !bound.text.includes('fixture-meta-page-token')
        && selected.status === 200 && selected.text.includes('fixture_ig'),
      `unbound HTTP ${unbound.status}; list HTTP ${bound.status}; select HTTP ${selected.status}`)
    }
  }
  finally {
    globalThis.fetch = realFetch
  }

  const browserSessionPath = '/api/postline/twitter/browser-session'
  const composerCheckPath = `${browserSessionPath}/composer-check`
  const beginComposerCheck = JSON.stringify({ begin: true })
  const session = await call('GET', browserSessionPath)
  const initialProfile = JSON.parse(session.text).data
  check('the native X browser session uses a workspace profile', session.status === 200
    && initialProfile?.handle === null && /^postline-x-[0-9a-f-]{36}$/.test(initialProfile?.profile ?? ''))
  const signedOut = JSON.stringify({ signed_out: true })
  const unconnected = await call('POST', browserSessionPath, signedOut)
  check('a signed-out page leaves a fresh X profile unconnected without a hold', unconnected.status === 200
    && JSON.parse(unconnected.text)?.data?.handle === null && JSON.parse(unconnected.text)?.data?.needsCheck === false)
  const unconnectedCheck = await call('POST', composerCheckPath, beginComposerCheck)
  check('a fresh workspace has no X Composer check to run', unconnectedCheck.status === 200 && JSON.parse(unconnectedCheck.text)?.data === null)
  const connectedBrowser = await call('POST', browserSessionPath, { handle: 'postline_test' })
  const savedBrowser = await call('GET', browserSessionPath)
  const savedProfile = JSON.parse(savedBrowser.text).data
  check('the native session remembers its X handle, profile and confirmation state', connectedBrowser.status === 200
    && savedBrowser.status === 200 && savedProfile?.handle === 'postline_test' && savedProfile?.profile === initialProfile?.profile
    && savedProfile.needsCheck === false && savedProfile.needsLayoutCheck === false
    && savedProfile.composerHealth === null && savedProfile.listeningNeedsAttention === false && savedProfile.isPrimary === true
    && Object.keys(savedProfile).sort().join(',') === 'composerHealth,handle,isPrimary,listeningNeedsAttention,needsCheck,needsLayoutCheck,profile,sessions'
    && Array.isArray(savedProfile.sessions) && savedProfile.sessions.length === 1
    && savedProfile.sessions[0]?.profile === savedProfile.profile
    && savedProfile.sessions[0]?.handle === savedProfile.handle)
  const attemptedChecks = await Promise.all([
    call('POST', composerCheckPath, beginComposerCheck),
    call('POST', composerCheckPath, beginComposerCheck),
  ])
  const checks = attemptedChecks.map(result => JSON.parse(result.text)?.data).filter(Boolean)
  const composerClaim = checks[0]
  check('exactly one window claims the daily X Composer check', attemptedChecks.every(result => result.status === 200)
    && checks.length === 1 && composerClaim.handle === savedProfile?.handle && composerClaim.profile === savedProfile?.profile)
  const reportLayout = JSON.stringify({ token: composerClaim?.token, health: 'layout' })
  const composerResult = await call('POST', composerCheckPath, reportLayout)
  const composerReplay = await call('POST', composerCheckPath, reportLayout)
  const sameDayCheck = await call('POST', composerCheckPath, beginComposerCheck)
  const afterComposer = await call('GET', browserSessionPath)
  check('the X Composer layout warning persists and its claim can be reported once', composerResult.status === 200
    && JSON.parse(composerResult.text)?.data?.recorded === true
    && JSON.parse(composerReplay.text)?.data?.recorded === false && JSON.parse(afterComposer.text)?.data?.composerHealth === 'layout'
    && sameDayCheck.status === 200 && JSON.parse(sameDayCheck.text)?.data === null)
  const foreignMetrics = await call('POST', `${browserSessionPath}/metrics`, { handle: 'another_user' })
  check('the native session rejects engagement from a different handle', foreignMetrics.status === 422
    && JSON.parse(foreignMetrics.text)?.error === xBrowser.signIn)
  const foreignMentions = await call('POST', `${browserSessionPath}/listening`, { handle: 'another_user' })
  check('the native session rejects Listening posts from a different handle', foreignMentions.status === 422
    && JSON.parse(foreignMentions.text)?.error === xBrowser.signIn)
  const watch = await call('POST', '/api/postline/listening', JSON.stringify({
    name: 'X browser fixture', keywords: ['Postline launch'], providers: ['twitter'], twitter_read_source: 'browser',
  }))
  const watchResult = JSON.parse(watch.text)?.data?.monitor
  check('the native agent saves an X browser watch', watch.status === 200 && watchResult?.twitterReadSource === 'browser')
  const visibleMentions = JSON.stringify({
    handle: 'postline_test',
    posts: [{ id: '8724', authorHandle: 'fixture_author', body: 'Postline launch fixture', postedAt: '2026-11-27T05:00:00.000Z' }],
  })
  const importedMentions = await call('POST', `${browserSessionPath}/listening`, visibleMentions)
  check('the native agent imports visible X posts without calling the X API', importedMentions.status === 200
    && JSON.parse(importedMentions.text)?.data?.created === 1)
  const savedMentions = await call('GET', `/api/postline/listening?monitor_id=${watchResult?.id}`)
  check('the imported X post appears in Listening', savedMentions.status === 200
    && JSON.parse(savedMentions.text)?.data?.mentions?.[0]?.url === 'https://x.com/fixture_author/status/8724')

  if (process.platform === 'darwin' && Number(release().split('.')[0]) >= 23) {
    const listeningPath = `${browserSessionPath}/listening-check`
    const scan = (operation: 'claim' | 'finish', details = {}) =>
      call('POST', listeningPath, JSON.stringify({ operation, ...details }))
    const manualOnly = await scan('claim')
    check('manual X browser watches do not start a background search', manualOnly.status === 200 && JSON.parse(manualOnly.text)?.data === null)
    const scheduledWatch = await call('POST', '/api/postline/listening', JSON.stringify({
      name: 'Paced browser search', keywords: ['Paced fixture'], providers: ['twitter'],
      twitter_read_source: 'browser', twitter_browser_background: true,
    }))
    const scheduledMonitor = JSON.parse(scheduledWatch.text)?.data?.monitor
    const searches = await Promise.all([scan('claim'), scan('claim')])
    const claims = searches.map(search => JSON.parse(search.text)?.data).filter(Boolean)
    const claimed = claims[0]
    check('the agent claims one enabled browser watch per interval', scheduledMonitor?.twitterBrowserBackground === true && claims.length === 1
      && claimed?.profile === savedProfile?.profile && claimed?.handle === 'postline_test' && claimed?.query === '"Paced fixture"')
    const captured = { token: claimed?.token, handle: claimed?.handle, state: 'captured',
      posts: [{ id: '8725', authorHandle: 'fixture_author', body: 'Paced fixture from background search', postedAt: '2026-11-27T05:00:00.000Z' }],
    }
    const report = await scan('finish', captured)
    const replay = await scan('finish', captured)
    const next = await scan('claim')
    const scheduledMentions = await call('GET', `/api/postline/listening?monitor_id=${scheduledMonitor?.id}`)
    check('the agent saves a scheduled browser result once and preserves the interval', report.status === 200
      && JSON.parse(report.text)?.data?.created === 1 && JSON.parse(replay.text)?.data?.recorded === false
      && JSON.parse(next.text)?.data === null && JSON.parse(scheduledMentions.text)?.data?.mentions?.[0]?.remoteUri === '8725')
  }

  await call('POST', browserSessionPath, signedOut)
  const paused = await call('GET', browserSessionPath)
  const pausedSession = JSON.parse(paused.text)?.data
  check('the native agent persists an X sign-in hold and preserves the last confirmed handle', paused.status === 200
    && pausedSession?.handle === savedProfile?.handle && pausedSession?.needsCheck === true)
  const blockedImport = await call('POST', `${browserSessionPath}/listening`, visibleMentions)
  check('the native agent rejects an X browser import while sign-in needs checking', blockedImport.status === 422
    && JSON.parse(blockedImport.text)?.error === xBrowser.signIn)
  const confirmedAgain = await call('POST', browserSessionPath, { handle: 'postline_test' })
  const confirmedState = JSON.parse(confirmedAgain.text)?.data
  check('confirming the X sign-in removes the hold and permits a fresh Composer check', confirmedAgain.status === 200
    && confirmedState?.needsCheck === false && confirmedState?.composerHealth === null)
  const resumedImport = await call('POST', `${browserSessionPath}/listening`, visibleMentions)
  check('the native agent accepts X browser imports after a new sign-in check', resumedImport.status === 200)

  const brokenLayout = JSON.stringify({ needs_check: true, needs_layout_check: true })
  const layoutHold = await call('POST', browserSessionPath, brokenLayout)
  check('the native agent persists an X layout hold', layoutHold.status === 200
    && JSON.parse(layoutHold.text)?.data?.needsLayoutCheck === true)
  const noHandle = await call('POST', browserSessionPath, JSON.stringify({ handle: null }))
  check('an empty handle cannot clear a native X session hold', noHandle.status === 422)
  const signedOutDuringHold = await call('POST', browserSessionPath, signedOut)
  const heldProfile = JSON.parse(signedOutDuringHold.text)?.data
  check('checking a signed-out X page preserves the last account and the layout hold', signedOutDuringHold.status === 200
    && heldProfile?.handle === 'postline_test' && heldProfile?.needsCheck === true && heldProfile?.needsLayoutCheck === true)
  const signInOnly = await call('POST', browserSessionPath, { handle: 'postline_test' })
  const layoutBlocked = await call('POST', `${browserSessionPath}/listening`, visibleMentions)
  check('a sign-in check alone cannot clear the layout hold or allow an import', signInOnly.status === 422
    && layoutBlocked.status === 422 && JSON.parse(layoutBlocked.text)?.error === xBrowser.layout)
  const checkedLayout = await call('POST', browserSessionPath, JSON.stringify({ handle: 'postline_test', checked_layout: true }))
  check('the verified layout clears both X hold flags', checkedLayout.status === 200
    && JSON.parse(checkedLayout.text)?.data?.needsCheck === false && JSON.parse(checkedLayout.text)?.data?.needsLayoutCheck === false)

  const missingReply = await call('POST', '/api/postline/inbox/mentions/reply', { id: '99999', text: 'A fixture reply' })
  const missingReplyMessage = spanish
    ? 'Esa respuesta o mención ya no está en la Bandeja de entrada.'
    : 'That reply or mention is no longer in Inbox.'
  const missingReplyBody = JSON.parse(missingReply.text)
  check('the compiled agent rejects a public reply without a saved mention', missingReply.status === 422
    && missingReplyBody?.code === 'request_failed' && missingReplyBody?.error === missingReplyMessage)

  const published = await call('POST', '/api/postline/publish', { text: 'Published by the desktop check.', title: 'Desktop check', providers: 'blog' })
  check('publishing to the blog', published.status === 200 && JSON.parse(published.text)?.data?.results?.[0]?.ok === true, `${published.status} ${published.text.slice(0, 200)}`)

  const draft = await call('POST', '/api/postline/queue', { text: 'A draft kept by the desktop check.', providers: 'blog' })
  check('saving a draft', draft.status === 200 && JSON.parse(draft.text)?.data?.status === 'draft', `${draft.status} ${draft.text.slice(0, 200)}`)

  const draftId = JSON.parse(draft.text).data?.postId
  const removed = await call('POST', '/api/postline/queue/delete', { id: String(draftId) })
  const token = JSON.parse(removed.text).data?.token
  check('removing a draft with Undo', removed.status === 200 && typeof token === 'string')

  const pending = await call('GET', '/api/postline/queue?include_undo=1')
  const pendingQueue = JSON.parse(pending.text).data
  check('the removed draft is hidden and can still be restored', pending.status === 200
    && !pendingQueue?.items?.some((post: { id: number }) => post.id === draftId)
    && pendingQueue?.removals?.some((receipt: { token: string }) => receipt.token === token))
  const restored = await call('POST', '/api/postline/queue/undo-delete', { token: token || '' })
  check('restoring the draft', restored.status === 200 && JSON.parse(restored.text).data?.count === 1)

  const database = new Database(join(dataDir, 'postline.sqlite'), { readonly: true })
  const posts = database.query('SELECT status FROM posts ORDER BY id').all() as Array<{ status: string }>
  const blog = database.query('SELECT slug FROM blog_posts').all() as Array<{ slug: string }>
  const ledger = (database.query('SELECT count(*) AS count FROM migrations').get() as { count: number }).count
  const webhookScheduler = database.query("SELECT last_status FROM job_heartbeats WHERE job = 'DeliverPostWebhooks'").get() as { last_status: string } | null
  const webhookOutbox = database.query('SELECT count(*) AS count FROM post_webhook_deliveries').get() as { count: number }
  database.close()

  check('both posts are in the database', posts.map(post => post.status).join(',') === 'published,draft', JSON.stringify(posts))
  check('the blog post is recorded', blog.length === 1 && blog[0]!.slug === 'desktop-check', JSON.stringify(blog))
  check('the database carries its migration ledger', ledger > 0, String(ledger))
  check('the Mac agent runs the webhook job without queuing events when disabled', webhookScheduler?.last_status === 'ok' && webhookOutbox.count === 0)
  check('the blog file is in the data directory', existsSync(join(dataDir, 'content/blog')) && readdirSync(join(dataDir, 'content/blog')).includes('desktop-check.md'))

  const publicBlogIndex = await fetch(`${origin}/blog`)
  const publicBlogIndexHtml = await publicBlogIndex.text()
  check('an external browser can read the published Blog index', publicBlogIndex.status === 200
    && publicBlogIndexHtml.includes('Desktop check') && publicBlogIndexHtml.includes('/blog/desktop-check'),
  `${publicBlogIndex.status} ${publicBlogIndexHtml.slice(0, 120)}`)

  const publicBlogArticle = await fetch(`${origin}/blog/desktop-check`)
  const publicBlogArticleHtml = await publicBlogArticle.text()
  check('an external browser can read a published Blog article', publicBlogArticle.status === 200
    && publicBlogArticleHtml.includes('Desktop check') && publicBlogArticleHtml.includes('Published by the desktop check.'),
  `${publicBlogArticle.status} ${publicBlogArticleHtml.slice(0, 120)}`)

  const missingBlogArticle = await fetch(`${origin}/blog/does-not-exist`)
  check('an unknown Blog article returns 404 to an external browser', missingBlogArticle.status === 404, String(missingBlogArticle.status))

  if (process.platform === 'darwin' && Number(release().split('.')[0]) >= 23) {
    const available = await call('GET', '/api/postline/bootstrap')
    const accounts: Array<{ id: number, handle: string, isDefault: boolean, transport?: string }> = JSON.parse(available.text).data?.accounts ?? []
    const selected = accounts.find(account => account.transport === 'browser' && account.handle === 'postline_test')
    check('the selected browser account is explicitly available alongside the API', Boolean(selected?.id) && selected?.isDefault === false)
    const path = `${browserSessionPath}/publish`
    const submit = (operation: string, token?: string, result?: { state: string, id?: string, ids?: string[] }) =>
      call('POST', path, JSON.stringify({ operation, token, result }))
    const malformedResult = await submit('result', 'fixture', { state: 'published' })
    check('an invalid X browser publish receipt is explained in the workspace language',
      malformedResult.status === 422 && JSON.parse(malformedResult.text)?.error === xBrowser.invalidPublishResult)
    const startup = await call('POST', '/api/postline/queue', {
      text: 'A fixture waiting for the browser to start.',
      providers: `twitter:${selected?.id}`,
      scheduled_at: new Date(Date.now() + 600_000).toISOString().slice(0, 19).replace('T', ' '),
    })
    const startupId = JSON.parse(startup.text)?.data?.postId
    const waiting = await call('POST', '/api/postline/queue/publish-now', { id: String(startupId) })
    const beforeReady = await submit('claim')
    check('the queue may retry when the browser never had permission to submit', startup.status === 200
      && JSON.parse(waiting.text)?.data?.results?.[0]?.retry?.kind === 'transient'
      && JSON.parse(beforeReady.text)?.data === null)
    const claim = JSON.parse((await call('POST', composerCheckPath, beginComposerCheck)).text)?.data
    const healthy = await call('POST', composerCheckPath, JSON.stringify({ token: claim?.token, health: 'ready' }))
    check('the local agent accepts a healthy X Composer check', healthy.status === 200 && JSON.parse(healthy.text)?.data?.recorded === true)
    async function sendThroughBrowser(text: string, state: 'published' | 'uncertain' | 'layout', scheduled = false) {
      const input = { text, providers: `twitter:${selected?.id}` }
      const imageAlt = 'A single pixel for the compiled browser publish check.'
      const form = new FormData()
      for (const [key, value] of Object.entries(input)) form.set(key, value)
      if (state === 'published') {
        const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1gAAAAASUVORK5CYII=', 'base64')
        form.append('images', new File([bytes], 'pixel.png', { type: 'image/png' }))
        form.set('image_alts', JSON.stringify([imageAlt]))
      }
      const at = new Date(Date.now() + 600_000).toISOString().slice(0, 19).replace('T', ' ')
      const saved = scheduled
        ? await call('POST', '/api/postline/queue', { ...input, scheduled_at: at })
        : null
      const savedData = saved ? JSON.parse(saved.text)?.data : null
      if (scheduled) check('the browser account can be saved as a scheduled target', saved?.status === 200 && savedData?.status === 'scheduled', saved?.text)
      const pending = scheduled
        ? call('POST', '/api/postline/queue/publish-now', { id: String(savedData?.postId) })
        : call('POST', '/api/postline/publish', form)
      let work
      for (let attempt = 0; attempt < 25; attempt++) {
        const next = await submit('claim')
        work = JSON.parse(next.text)?.data
        if (work) break
        await Bun.sleep(40)
      }
      if (!work) throw new Error('The local X browser did not receive the queued post.')
      check('the browser receives the post and its exact account without credentials', work.text === text && work.handle === 'postline_test'
        && !Object.keys(work).some(key => /secret|credential|password/.test(key)))
      if (state === 'published') {
        check('the browser receives the image and its description on the normal publish route', work.images?.length === 1
          && work.images[0]?.altText === imageAlt && typeof work.images[0]?.base64 === 'string' && work.images[0]?.base64.length > 0)
      }
      if (state !== 'layout') {
        const authorized = await submit('authorize', work.token)
        const replay = await submit('authorize', work.token)
        check('the browser receives one permission to click Post', authorized.status === 200 && JSON.parse(authorized.text)?.data === true
          && replay.status === 200 && JSON.parse(replay.text)?.data === false)
      }
      const report = await submit('result', work.token, state === 'published' ? { state, id: '246810' } : { state })
      check('the local agent settles the X browser result', report.status === 200 && JSON.parse(report.text)?.data === true)
      return JSON.parse((await pending).text).data
    }
    const delivered = await sendThroughBrowser('A successful browser delivery fixture.', 'published')
    check('the normal Publish API uses the browser’s X receipt', delivered?.results?.[0]?.url === 'https://x.com/postline_test/status/246810')
    const uncertain = await sendThroughBrowser('An uncertain browser delivery fixture.', 'uncertain')
    const retry = await call('POST', '/api/postline/queue/publish-now', { id: String(uncertain?.postId) })
    const waitingAgain = await submit('claim')
    check('the durable X receipt prevents an uncertain target from clicking again', retry.status < 500
      && JSON.parse(retry.text)?.data?.results?.[0]?.error === xBrowser.publishUnconfirmed
      && JSON.parse(waitingAgain.text)?.data === null, retry.text)
    const reviewQueue = JSON.parse((await call('GET', '/api/postline/queue')).text)?.data?.items ?? []
    const uncertainRow = reviewQueue.find((row: { id: number }) => row.id === uncertain?.postId)
    const reviewId = uncertainRow?.providers?.[0]?.xBrowserReview
    check('the unresolved X receipt offers a profile review in Queue', Number.isSafeInteger(reviewId))
    const observed = { id: '246811', authorHandle: 'postline_test', body: 'An uncertain browser delivery fixture.', postedAt: new Date().toISOString() }
    const link = (post: typeof observed) => call('POST', '/api/postline/queue/link-x-browser-post', JSON.stringify({ target_id: reviewId, post }))
    const wrongAuthor = await link({ ...observed, authorHandle: 'another_user' })
    const wrongText = await link({ ...observed, body: 'A different post.' })
    const older = await link({ ...observed, postedAt: '2020-01-01T00:00:00.000Z' })
    const duplicate = await link({ ...observed, id: '246810' })
    check('linking rejects a different account, different content, an old post, or an already linked ID',
      [wrongAuthor, wrongText, older, duplicate].every(response => response.status === 422))
    const linked = await link(observed)
    const replayMatch = await link(observed)
    const afterLink = JSON.parse((await call('GET', '/api/postline/queue')).text)?.data?.items
    const linkedRow = afterLink?.find((row: { id: number }) => row.id === uncertain?.postId)
    check('an observed X post can settle its Queue receipt without another submission', linked.status === 200 && replayMatch.status === 422
      && linkedRow?.status === 'published' && linkedRow?.providers?.[0]?.remoteUrl === 'https://x.com/postline_test/status/246811'
      && !linkedRow?.providers?.[0]?.xBrowserReview && JSON.parse((await submit('claim')).text)?.data === null)
    {
      using appDatabase = new Database(join(dataDir, 'postline.sqlite'), { readonly: true })
      const target = appDatabase.query<{ published_at: string | null }, [number]>(
        'SELECT published_at FROM post_targets WHERE id = ?',
      ).get(reviewId)
      check('the observed X post retains its publication time in the target', target?.published_at === observed.postedAt.slice(0, 19).replace('T', ' '))
    }
    const browserAnalytics = await call('GET', '/api/postline/analytics?days=30&page=1')
    const observedMetricsTarget = JSON.parse(browserAnalytics.text)?.data?.posts
      .find((post: { id: number }) => post.id === linkedRow?.id)?.targets[0]?.browserPost
    check('compiled Analytics offers a browser metrics target for the confirmed published X post',
      browserAnalytics.status === 200 && observedMetricsTarget?.handle === 'postline_test' && observedMetricsTarget?.id === '246811')

    async function browserThread(texts: string[], ids: string[], schedule: boolean, siblingSocial = false) {
      const input = { text: texts[0]!, thread: JSON.stringify(texts), providers: `twitter:${selected?.id}${siblingSocial ? ',bluesky' : ''}` }
      const saved = schedule ? await call('POST', '/api/postline/queue', {
        ...input, scheduled_at: new Date(Date.now() + 600_000).toISOString().slice(0, 19).replace('T', ' '),
      }) : null
      const scheduleId = saved && JSON.parse(saved.text)?.data?.postIds?.[0]
      if (schedule && (!scheduleId || saved?.status !== 200)) throw new Error(`Could not schedule the X browser thread: ${saved?.text}`)
      const pending = schedule
        ? call('POST', '/api/postline/queue/publish-now', { id: String(scheduleId) })
        : call('POST', '/api/postline/publish', input)
      let work
      for (let attempt = 0; attempt < 30; attempt++) {
        work = JSON.parse((await submit('claim')).text)?.data
        if (work) break
        await Bun.sleep(50)
      }
      if (!work) {
        const result = await pending
        throw new Error(`The X browser thread was not offered to the renderer: ${result.text}`)
      }
      const granted = await submit('authorize', work.token)
      const duplicate = await submit('authorize', work.token)
      check('the browser claims the ordered thread and receives one grant for Post all', work.text === texts[0]
        && JSON.stringify(work.replies) === JSON.stringify(texts.slice(1))
        && JSON.parse(granted.text)?.data === true && JSON.parse(duplicate.text)?.data === false)
      if (ids.length > 1) {
        const duplicateIds = await submit('result', work.token, { state: 'thread', ids: [ids[0]!, ids[0]!] })
        check('a thread report cannot reuse a post ID', duplicateIds.status === 422)
      }
      const report = await submit('result', work.token, { state: 'thread', ids })
      check('the browser thread report is accepted', JSON.parse(report.text)?.data === true)
      return { data: JSON.parse((await pending).text)?.data, token: work.token }
    }
    const queuedThread = await browserThread(['Scheduled X root', 'Scheduled X reply'], ['346810', '346811'], true)
    check('the scheduled X thread returns both ordered post URLs', queuedThread.data?.results?.map((result: { url: string }) => result.url).join(',')
      === 'https://x.com/postline_test/status/346810,https://x.com/postline_test/status/346811')
    const interrupted = await browserThread(['Interrupted X root', 'Interrupted X reply', 'Interrupted X ending'], ['346820'], false)
    check('the immediate X thread records the confirmed root and holds both uncertain replies',
      interrupted.data?.postIds?.length === 3 && interrupted.data?.results?.[0]?.uri === '346820'
      && interrupted.data?.results?.slice(1).every((result: { ok: boolean, error?: string }) => !result.ok && result.error === xBrowser.publishUnconfirmed))
    const firstResume = await call('POST', '/api/postline/queue/publish-now', { id: String(interrupted.data?.postIds?.[1]) })
    check('a resumed X thread cannot resubmit its uncertain replies', JSON.parse(firstResume.text)?.data?.results?.length === 2
      && JSON.parse((await submit('claim')).text)?.data === null)
    const currentQueue = JSON.parse((await call('GET', '/api/postline/queue')).text)?.data?.items ?? []
    const interruptedReply = currentQueue.find((entry: { id: number }) => entry.id === interrupted.data?.postIds?.[1])
    const manual = await call('POST', '/api/postline/queue/link-x-browser-post', JSON.stringify({
      target_id: interruptedReply?.providers?.[0]?.xBrowserReview,
      post: { ...observed, id: '346821', body: 'Interrupted X reply', postedAt: new Date().toISOString() },
    }))
    check('an unresolved X reply can be confirmed from its own profile post', manual.status === 200
      && JSON.parse(manual.text)?.data?.url === 'https://x.com/postline_test/status/346821')
    const late = await submit('result', interrupted.token, { state: 'thread', ids: ['346820', '346821', '346822'] })
    const secondResume = await call('POST', '/api/postline/queue/publish-now', { id: String(interrupted.data?.postIds?.[2]) })
    check('a late thread response recovers the remaining reply without submitting again', JSON.parse(late.text)?.data === true
      && JSON.parse(secondResume.text)?.data?.results?.map((result: { uri: string }) => result.uri).join(',') === '346822'
      && JSON.parse((await submit('claim')).text)?.data === null)
    const rejectedMixed = await call('POST', '/api/postline/publish', {
      text: 'Browser and Blog root',
      thread: JSON.stringify(['Browser and Blog root', 'Browser and Blog reply']),
      providers: `twitter:${selected?.id},blog`,
    })
    check('mixing long-form Blog with an X browser thread is rejected with 422', rejectedMixed.status === 422)
    const mixed = await browserThread(['Browser and Bluesky root', 'Browser and Bluesky reply'], ['346830', '346831'], false, true)
    const mixedResults: Array<{ ok: boolean, provider: string }> = mixed.data?.results ?? []
    check('a thread can keep an independent social target alongside the browser batch', mixedResults.length >= 3
      && mixedResults.filter(result => result.provider === 'twitter' && result.ok).length === 2
      && mixedResults.some(result => result.provider === 'bluesky'))
    const deletePath = '/api/postline/queue/delete-x-browser-post'
    const queued = JSON.parse((await call('GET', '/api/postline/queue')).text)?.data?.items ?? []
    const publishedRow = queued.find((row: { id: number }) => row.id === delivered?.postId)
    const deleteId = publishedRow?.providers?.[0]?.xBrowserDelete
    const deleteOperation = (operation: string, input = {}) =>
      call('POST', deletePath, JSON.stringify({ target_id: deleteId, operation, ...input }))
    const prepared = await deleteOperation('prepare')
    const deleteWork = JSON.parse(prepared.text)?.data
    check('published Queue targets prepare deletion for their exact X browser receipt', prepared.status === 200
      && deleteWork?.handle === 'postline_test' && deleteWork?.id === '246810' && deleteWork?.profile === savedProfile?.profile,
      `HTTP ${prepared.status} ${prepared.text}`)
    const stale = await deleteOperation('authorize', { receipt: crypto.randomUUID() })
    const firstGrant = await deleteOperation('authorize', { receipt: deleteWork?.receipt })
    const refusedDelete = await deleteOperation('result', { token: JSON.parse(firstGrant.text)?.data, state: 'refused' })
    const authorized = await deleteOperation('authorize', { receipt: deleteWork?.receipt })
    const token = JSON.parse(authorized.text)?.data
    check('a definitive X refusal can be tried again with separate authorization', JSON.parse(refusedDelete.text)?.data === true
      && typeof token === 'string' && token !== JSON.parse(firstGrant.text)?.data)
    const uncertainDelete = await deleteOperation('result', { token, state: 'uncertain' })
    const blockedDelete = await deleteOperation('prepare')
    const heldDelete = (JSON.parse((await call('GET', '/api/postline/queue')).text)?.data?.items ?? [])
      .find((row: { id: number }) => row.id === delivered?.postId)?.providers?.[0]
    check('an unconfirmed delete keeps the post link, persists its hold, and cannot be authorized again',
      stale.status === 422 && JSON.parse(stale.text)?.error === xBrowser.deletePostChanged
      && typeof token === 'string' && JSON.parse(uncertainDelete.text)?.data === true
      && blockedDelete.status === 422 && heldDelete?.xBrowserDeletionPending === true && !heldDelete?.xBrowserDelete
      && JSON.parse(blockedDelete.text)?.error === xBrowser.deleteUnconfirmed
      && heldDelete?.remoteUrl === 'https://x.com/postline_test/status/246810')
    const confirmedDelete = await deleteOperation('result', { token, state: 'deleted' })
    const repeatedDelete = await deleteOperation('result', { token, state: 'deleted' })
    const deletedRow = (JSON.parse((await call('GET', '/api/postline/queue')).text)?.data?.items ?? [])
      .find((row: { id: number }) => row.id === delivered?.postId)
    check('a confirmed X deletion hides the link and retains the published history', JSON.parse(confirmedDelete.text)?.data === true
      && JSON.parse(repeatedDelete.text)?.data === false && deletedRow?.status === 'published'
      && deletedRow?.providers?.[0]?.xBrowserDeleted === true && deletedRow.providers[0].remoteUrl === null
      && !deletedRow?.providers?.[0]?.xBrowserDelete)
    const held = await sendThroughBrowser('A scheduled X layout fixture.', 'layout', true)
    const heldState = await call('GET', browserSessionPath)
    check('a changed Composer layout holds the selected X target in the queue', Boolean(held?.postId)
      && held.results?.[0]?.ok === false && held.results?.[0]?.error === xBrowser.publishLayout
      && JSON.parse(heldState.text)?.data?.composerHealth === 'layout')
  }

  const pendingErasure = await call('POST', browserSessionPath, brokenLayout)
  check('the erasure fixture starts with an X layout hold', JSON.parse(pendingErasure.text).data?.needsLayoutCheck === true)
  const browserActivity = await call('GET', '/api/postline/alerts')
  const browserAlerts: Array<{ title: string }> = JSON.parse(browserActivity.text)?.data?.alerts ?? []
  check('sign-out and repeated layout warnings raise one owner alert per reason', browserActivity.status === 200
    && browserAlerts.filter(item => item.title === xBrowser.signInAlert).length === 1
    && browserAlerts.filter(item => item.title === xBrowser.layoutAlert).length === 1)
  const system = await call('GET', '/api/postline/system')
  const localProfile: string | null = JSON.parse(system.text).data?.localTwitterProfile
  const confirmation = spanish ? 'BORRAR TODO' : 'DELETE EVERYTHING'
  const erasureProfile: Record<string, string> = localProfile ? { removedTwitterProfile: localProfile } : {}
  const canHaveNativeProfile = process.platform === 'darwin' && Number(release().split('.')[0]) >= 23
  if (canHaveNativeProfile) {
    check('the erasure scope identifies this Mac’s named profile', localProfile === initialProfile.profile)
    const blocked = await call('POST', '/api/postline/settings/delete-everything', { confirmation })
    const stillSaved = await call('GET', browserSessionPath)
    const stillQueued = await call('GET', '/api/postline/queue')
    const profileHint = spanish
      ? 'Borra el perfil local de X desde Postline en este Mac antes de borrar los datos del espacio de trabajo.'
      : 'Delete the local X browser profile from Postline on this Mac before clearing the workspace.'
    check('the agent keeps the workspace and handle until the native profile is erased', blocked.status === 409
      && JSON.parse(blocked.text).error === profileHint
      && JSON.parse(stillSaved.text).data?.handle === 'postline_test'
      && JSON.parse(stillQueued.text).data?.items?.some((item: { status: string }) => item.status === 'draft') === true)
  }
  else {
    check('the erasure scope stays within the workspace on this platform', localProfile === null)
  }
  const wrong = await call('POST', '/api/postline/settings/delete-everything', { confirmation: confirmation.toLowerCase(), ...erasureProfile })
  const confirmationHint = spanish ? 'Escribe BORRAR TODO para confirmar.' : 'Type DELETE EVERYTHING to confirm.'
  check('a malformed confirmation reports the required phrase in the workspace language', wrong.status === 422
    && JSON.parse(wrong.text).error === confirmationHint)
  const erased = await call('POST', '/api/postline/settings/delete-everything', { confirmation, ...erasureProfile })
  const afterErasure = await call('GET', browserSessionPath)
  const remainingSession = JSON.parse(afterErasure.text).data
  check('workspace erasure clears X sign-in state and keeps the owner profile identity', erased.status === 200
    && typeof JSON.parse(erased.text).data?.deleted?.posts === 'number'
    && remainingSession?.profile === initialProfile.profile
    && remainingSession?.handle === null && remainingSession?.needsCheck === false && remainingSession?.needsLayoutCheck === false)
  if (spanish) {
    const legacy = await call('POST', '/api/postline/settings/delete-everything', { confirmation: 'DELETE EVERYTHING', ...erasureProfile })
    check('the Spanish agent still accepts the original confirmation from older clients', legacy.status === 200)
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed.`)
    return 1
  }

  console.log('\nThe desktop agent works as a compiled binary.')
  return 0
}
