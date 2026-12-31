/**
 * Interaction contract, measured in a real browser against live `./buddy serve`.
 *
 * By default, boots Postline's API and site server (`./buddy serve:api` and
 * `./buddy serve`) against a throwaway SQLite database in a temporary
 * directory, audits every public, auth, setup, and error route in light and
 * dark modes, then registers a throwaway owner account, signs in, seeds a
 * queue draft, and audits every signed-in workspace route in light and dark.
 * Never touches the user's local database.
 *
 * For each visible link and control, reads what Chrome actually computed:
 *
 *   - transition   colour and fill ease over 150ms ease-in-out, the shared
 *                  --t-interactive timing (Crosswind's ease-in-out utility
 *                  cubic-bezier(0.4, 0, 0.2, 1) passes too)
 *   - hover        :hover forced through DevTools changes something visible on
 *                  the element or its first descendants
 *   - ghost        a hover that only swaps border-color reads as a snap, not a
 *                  state, so it is reported on its own
 *   - focus        :focus-visible forced draws an outline or a ring, and an
 *                  outline clears 3:1 against the surface it sits on
 *   - disabled     a disabled control does not lift or change on hover
 *   - non-empty    every audited route must render visible content and controls
 *                  (and workspace routes must not bounce to /login or /setup)
 *
 * Usage:
 *   bun run interactions:validate
 *   bun run interactions:validate -- --verbose
 *   BASE_URL=http://localhost:3040 ROUTES=/,/features bun run interactions:validate
 *   BASE_URL=http://localhost:3040 COOKIE='auth-token=...' ROUTES=/composer,/settings bun run interactions:validate
 */
import type { OwnedProcess, OwnedProcessExit } from '@stacksjs/cli/owned-process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, loadavg, tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { spawnOwnedProcess } from '@stacksjs/cli/owned-process'

const root = join(import.meta.dir, '..')

const MARKETING_ROUTES = [
  '/',
  '/features',
  '/features/crossposting',
  '/use-cases',
  '/use-cases/founders',
  '/download',
  '/changelog',
  '/roadmap',
  '/privacy',
  '/trademarks',
  '/your-data',
]

const PUBLIC_WORKSPACE_ROUTES = [
  '/blog',
  '/blog/interaction-audit-post',
  '/login',
  '/setup',
  '/404',
]

const PUBLIC_ROUTES = [...MARKETING_ROUTES, ...PUBLIC_WORKSPACE_ROUTES]

const WORKSPACE_ROUTES = [
  '/composer',
  '/queue',
  '/timeline',
  '/analytics',
  '/campaigns',
  '/listening',
  '/inbox',
  '/activity',
  '/writing',
  '/settings',
]

const THEMES = ['light', 'dark'] as const
const VERBOSE = process.argv.includes('--verbose')

interface CollectedItem {
  i: number
  key: string
  sample: string
  transition: string
  timing: string
  disabled: boolean
  current: boolean
  label: boolean
}

interface Group {
  key: string
  count: number
  sample: string
  transition: string
  timings: Set<string>
  hoverChange: string[]
  focus: boolean
  ringContrast: number | null
  disabled: boolean
  current: boolean
  label: boolean
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

interface FixtureServer {
  label: string
  process: OwnedProcess
  log: string
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

class Cdp {
  private id = 0
  private pending = new Map<number, Pending>()

  constructor(private socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = asRecord(JSON.parse(String(event.data)))
      const pending = this.pending.get(Number(message.id))
      if (!pending) return
      this.pending.delete(Number(message.id))
      if (message.error) pending.reject(new Error(String(asRecord(message.error).message)))
      else pending.resolve(message.result)
    })
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = ++this.id
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = asRecord(await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return asRecord(result.result).value as T
  }
}

function chromePath(): string {
  const found = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
  ].find(candidate => candidate && existsSync(candidate))
  if (!found) throw new Error('Chrome was not found. Set CHROME_PATH.')
  return found
}

function slowdown(): number {
  const busy = loadavg()[0]! / availableParallelism()
  return Math.min(8, Math.max(1, busy))
}

async function waitUntil(what: string, ready: () => Promise<boolean>, timeoutMs = 120_000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs * slowdown()) {
    if (await ready().catch(() => false)) return
    await Bun.sleep(300)
  }
  throw new Error(`${what} did not become ready within ${Math.round((Date.now() - started) / 1000)}s`)
}

const COLLECT = `(() => {
  const selector = 'a[href], button, summary, [role="button"], [role="tab"], input[type="submit"], input[type="button"]'
  const out = []
  let n = 0
  const labels = [...document.querySelectorAll('label')].filter(l => getComputedStyle(l).cursor === 'pointer' && !l.closest(selector))
  for (const el of [...document.querySelectorAll(selector), ...labels]) {
    if (el.closest('[aria-hidden="true"], [hidden], template, .skip-link, .sr-only')) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none' || Number.parseFloat(style.opacity) === 0) continue
    if (n >= 600) break
    el.setAttribute('data-ix', String(n))
    const isCurrent = el.matches('[aria-current]:not([aria-current="false"]), [aria-pressed="true"], [aria-selected="true"], .exact-active, .nav-current, .is-on, .is-current, .active')
      || (el.tagName === 'LABEL' && !!el.control && !!el.control.checked)
    const props = style.transitionProperty.split(',').map(s => s.trim())
    const durations = style.transitionDuration.split(',').map(s => parseFloat(s) * (s.trim().endsWith('ms') ? 1 : 1000))
    const longest = Math.max(...durations)
    const timings = style.transitionTimingFunction.split(/,(?![^(]*\\))/).map(s => s.trim())
    const paint = props.findIndex(p => ['all', 'color', 'background-color', 'background', 'opacity', 'box-shadow', 'border-color', 'text-decoration-color'].includes(p))
    const timing = paint === -1 ? '' : Math.round(durations[paint % durations.length]) + 'ms ' + timings[paint % timings.length]
    const classes = [...el.classList].filter(c => !/^(nav-current|is-on|is-current|active|exact-active|router-link-active)$/.test(c)).sort().join('.')
    out.push({
      i: n++,
      key: (isCurrent ? 'current ' : '') + el.tagName.toLowerCase() + (classes ? '.' + classes : '') + (el.parentElement ? ' < ' + el.parentElement.tagName.toLowerCase() + (el.parentElement.classList[0] ? '.' + el.parentElement.classList[0] : '') : ''),
      sample: (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
      transition: longest > 0 && !props.includes('none') ? props.slice(0, 4).join(',') + ' ' + Math.round(longest) + 'ms' : '',
      timing,
      disabled: el.matches(':disabled, [aria-disabled="true"]'),
      current: isCurrent,
      label: el.tagName === 'LABEL',
    })
  }
  return out
})()`

const SNAPSHOT = (i: number): string => `(() => {
  const el = document.querySelector('[data-ix="${i}"]')
  if (!el) return null
  const props = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'opacity', 'boxShadow', 'transform', 'translate', 'scale', 'textDecorationLine', 'textDecorationColor', 'filter', 'outlineStyle', 'outlineWidth', 'outlineColor']
  const readStyle = s => Object.fromEntries(props.map(p => [p, s[p]]))
  const nodes = [el, ...el.querySelectorAll('*')].slice(0, 6)
  const out = nodes.map(node => readStyle(getComputedStyle(node)))
  const after = getComputedStyle(el, '::after')
  if (after.content && after.content !== 'none') out.push(readStyle(after))
  return out
})()`

const RING = (i: number): string => `(() => {
  const el = document.querySelector('[data-ix="${i}"]')
  const style = el && getComputedStyle(el)
  if (!style || style.outlineStyle === 'none' || !(parseFloat(style.outlineWidth) > 0)) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const layers = []
  for (let node = parseFloat(style.outlineOffset) < 0 ? el : el.parentElement; node; node = node.parentElement)
    layers.unshift(getComputedStyle(node).backgroundColor)
  const paint = colors => {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 1, 1)
    for (const color of colors) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1) }
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  }
  const surface = paint(layers)
  const ring = paint([...layers, style.outlineColor])
  return Math.round(((Math.max(surface, ring) + 0.05) / (Math.min(surface, ring) + 0.05)) * 100) / 100
})()`

function diff(before: Array<Record<string, string>>, after: Array<Record<string, string>>, focus = false): string[] {
  const changed = new Set<string>()
  before.forEach((node, index) => {
    for (const [prop, value] of Object.entries(node)) {
      if (!focus && prop.startsWith('outline')) continue
      if (after[index]?.[prop] !== value) changed.add(index ? `child.${prop}` : prop)
    }
  })
  return [...changed]
}

async function applyCookies(cdp: Cdp, origin: string, cookieHeader: string): Promise<void> {
  for (const pair of cookieHeader.split(';').map(part => part.trim()).filter(Boolean)) {
    const at = pair.indexOf('=')
    if (at <= 0) continue
    await cdp.send('Network.setCookie', {
      name: pair.slice(0, at),
      value: pair.slice(at + 1),
      url: origin,
    })
  }
}

async function auditRoute(
  cdp: Cdp,
  origin: string,
  route: string,
  theme: typeof THEMES[number],
  expectSignedIn: boolean,
  failures: string[],
): Promise<number> {
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: theme },
      { name: 'prefers-reduced-motion', value: 'no-preference' },
    ],
  })
  await cdp.send('Page.navigate', { url: `${origin}${route}` })
  for (let i = 0; i < 120; i++) {
    if (await cdp.evaluate<boolean>('document.readyState === "complete"').catch(() => false)) break
    await Bun.sleep(100)
  }
  await Bun.sleep(expectSignedIn ? 650 : 400)

  await cdp.evaluate(`(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', '${theme}')
    root.classList.toggle('dark', ${theme === 'dark'})
    if (typeof window.postlineTheme === 'function') window.postlineTheme('${theme}')
    const splash = document.getElementById('postline-app-splash')
    if (splash) splash.remove()
  })()`)
  await Bun.sleep(80)

  const pageCheck = await cdp.evaluate<{ path: string, textLen: number }>(`({
    path: location.pathname,
    textLen: (document.body?.innerText || '').trim().length,
  })`)
  if (pageCheck.textLen === 0) {
    failures.push(`${route} [${theme}]: page rendered empty (0 characters of visible text)`)
    return 0
  }
  if (route !== '/404' && pageCheck.path !== route) {
    failures.push(`${route} [${theme}]: redirected to ${pageCheck.path} instead of ${route}`)
    return 0
  }

  const items = await cdp.evaluate<CollectedItem[]>(COLLECT)
  if (!items.length) {
    failures.push(`${route} [${theme}]: rendered empty (0 visible interactive controls)`)
    return 0
  }

  await cdp.evaluate(`(() => {
    const s = document.createElement('style')
    s.textContent = '*, *::before, *::after, [data-ix], [data-ix] *, [data-ix]::before, [data-ix]::after { transition: none !important; transition-duration: 0s !important; animation-play-state: paused !important; }'
    document.head.appendChild(s)
  })()`)

  const doc = asRecord(await cdp.send('DOM.getDocument', { depth: 0 }))
  const rootId = Number(asRecord(doc.root).nodeId)
  const groups = new Map<string, Group>()

  for (const item of items) {
    const found = asRecord(await cdp.send('DOM.querySelector', { nodeId: rootId, selector: `[data-ix="${item.i}"]` }))
    const nodeId = Number(found.nodeId)
    if (!nodeId) continue
    const before = await cdp.evaluate<Array<Record<string, string>>>(SNAPSHOT(item.i))
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
    const hovered = await cdp.evaluate<Array<Record<string, string>>>(SNAPSHOT(item.i))
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] })
    const focused = await cdp.evaluate<Array<Record<string, string>>>(SNAPSHOT(item.i))
    const ringContrast = await cdp.evaluate<number | null>(RING(item.i))
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })

    const focusChange = diff(before, focused, true)
    const first = focused[0] ?? {}
    const ring = first.outlineStyle !== 'none' && Number.parseFloat(first.outlineWidth ?? '0') > 0
    const focus = item.label || ring || focusChange.some(p => p === 'boxShadow' || p === 'child.boxShadow' || p.startsWith('outline') || p.startsWith('child.outline'))
    const group = groups.get(item.key) || {
      key: item.key,
      count: 0,
      sample: item.sample,
      transition: item.transition,
      timings: new Set<string>(),
      hoverChange: [],
      focus,
      ringContrast: null,
      disabled: item.disabled,
      current: item.current,
      label: item.label,
    }
    group.hoverChange = [...new Set([...group.hoverChange, ...diff(before, hovered)])]
    group.focus = group.focus && focus
    if (ringContrast !== null && !item.label)
      group.ringContrast = Math.min(group.ringContrast ?? Infinity, ringContrast)
    group.transition = group.transition || item.transition
    if (item.timing) group.timings.add(item.timing)
    group.count++
    groups.set(item.key, group)
  }

  for (const group of groups.values()) {
    const problems: string[] = []
    const top = group.hoverChange.filter(p => !p.startsWith('child.'))
    if (group.disabled) {
      if (top.some(p => ['transform', 'translate', 'scale', 'boxShadow', 'backgroundColor'].includes(p)))
        problems.push(`disabled but hover changes ${top.join(',')}`)
    }
    else {
      if (!group.transition) problems.push('no transition')
      const off = [...group.timings].filter(t => !/^150ms (ease-in-out|cubic-bezier\(0\.42, 0, 0\.58, 1\)|cubic-bezier\(0\.4, 0, 0\.2, 1\))$/.test(t))
      if (off.length) problems.push(`eases over ${off.join(' / ')}, not 150ms ease-in-out`)
      if (!group.hoverChange.length && !group.current) problems.push('hover changes nothing')
      else if (!group.current && group.hoverChange.every(p => p === 'borderTopColor')) problems.push('hover only swaps border-color')
      if (!group.focus) problems.push('no focus-visible ring')
      else if (group.ringContrast !== null && group.ringContrast < 3) problems.push(`focus ring ${group.ringContrast}:1 against its surface, under 3:1`)
    }
    const line = `${route} [${theme}] ${group.key} x${group.count} "${group.sample}"`
    if (problems.length) failures.push(`${line}: ${problems.join('; ')}`)
    else if (VERBOSE) console.log(`ok  ${line}: ${group.transition} | ${group.hoverChange.join(',')}`)
  }

  return groups.size
}

async function main(): Promise<void> {
  const externalBase = process.env.BASE_URL?.trim()
  const customRoutes = process.env.ROUTES
    ? process.env.ROUTES.split(',').map(route => route.trim()).filter(Boolean)
    : null

  const work = externalBase ? '' : mkdtempSync(join(tmpdir(), 'postline-interactions-db-'))
  const servers: FixtureServer[] = []
  let origin = externalBase || ''
  let apiOrigin = ''

  const startServer = (label: string, command: string[], env: Record<string, string | undefined>): FixtureServer => {
    const log = join(work, `${label}.stderr.log`)
    const stderr = openSync(log, 'w')
    try {
      const child = spawnOwnedProcess(command, { cwd: root, env, stdout: 'ignore', stderr, stopGraceMs: 17_000 })
      const server = { label, process: child, log }
      servers.push(server)
      return server
    }
    finally {
      closeSync(stderr)
    }
  }

  const waitForFixtureServer = async (server: FixtureServer, ready: () => Promise<boolean>): Promise<void> => {
    let exit: OwnedProcessExit | undefined
    void server.process.exited.then((result) => { exit = result })
    await waitUntil(`The ${server.label}`, async () => Boolean(exit) || await ready())
    if (exit) throw new Error(`${server.label} exited before it was ready (${exit.signal ?? `exit ${exit.code}`}).`)
  }

  const stopServers = async (): Promise<void> => {
    const running = servers.splice(0, servers.length)
    await Promise.allSettled(running.map(server => server.process.stop()))
  }

  const profile = mkdtempSync(join(tmpdir(), 'postline-interactions-chrome-'))
  let chrome: ReturnType<typeof Bun.spawn> | undefined
  const failures: string[] = []
  let routesWalked = 0
  let totalGroups = 0

  try {
    chrome = Bun.spawn([
      chromePath(),
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--hide-scrollbars',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      'about:blank',
    ], { stdout: 'ignore', stderr: 'ignore' })

    const portFile = join(profile, 'DevToolsActivePort')
    for (let waited = 0; !existsSync(portFile); waited += 100) {
      if (waited > 30_000) throw new Error('Chrome did not open a debugging port.')
      await Bun.sleep(100)
    }
    const port = Number(readFileSync(portFile, 'utf8').split('\n')[0])
    let targets: Array<{ type: string, webSocketDebuggerUrl: string }> = []
    for (let tries = 0; !targets.some(t => t.type === 'page') && tries < 100; tries++) {
      targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => [])
      await Bun.sleep(100)
    }
    const socket = new WebSocket(targets.find(t => t.type === 'page')!.webSocketDebuggerUrl)
    await new Promise(r => socket.addEventListener('open', r, { once: true }))
    const cdp = new Cdp(socket)
    await cdp.send('Page.enable')
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })

    if (externalBase) {
      if (process.env.COOKIE)
        await applyCookies(cdp, origin, process.env.COOKIE)
      const routes = customRoutes ?? PUBLIC_ROUTES
      for (const route of routes) {
        routesWalked++
        for (const theme of THEMES)
          totalGroups += await auditRoute(cdp, origin, route, theme, WORKSPACE_ROUTES.includes(route), failures)
      }
    }
    else {
      const marketingRoutes = customRoutes
        ? customRoutes.filter(r => MARKETING_ROUTES.includes(r))
        : MARKETING_ROUTES
      const publicWorkspaceRoutes = customRoutes
        ? customRoutes.filter(r => PUBLIC_WORKSPACE_ROUTES.includes(r))
        : PUBLIC_WORKSPACE_ROUTES
      const workspaceRoutes = customRoutes
        ? customRoutes.filter(r => WORKSPACE_ROUTES.includes(r))
        : WORKSPACE_ROUTES

      const blogDir = join(work, 'blog')
      mkdirSync(blogDir, { recursive: true })
      writeFileSync(join(blogDir, 'interaction-audit-post.md'), [
        '---',
        'title: Interaction audit sample post',
        'date: 2026-12-31',
        'description: Sample published post used to verify public blog interactions.',
        '---',
        '',
        'Read more on [Postline](/).',
        '',
      ].join('\n'))

      const baseEnv: Record<string, string | undefined> = {
        ...process.env,
        APP_ENV: 'production',
        APP_DEBUG: 'false',
        APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
        POSTLINE_WORKSPACE_LOCALE: 'en',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: join(work, 'postline.sqlite'),
        POSTLINE_BLOG_DIR: blogDir,
        POSTLINE_MEDIA_DIR: join(work, 'media'),
        MAIL_MAILER: 'log',
        MAIL_FROM_ADDRESS: '',
        MAIL_HOST: '',
      }

      const migration = Bun.spawnSync(['./buddy', 'migrate', '--no-generate'], { cwd: root, env: baseEnv })
      if (migration.exitCode !== 0)
        throw new Error(`Could not migrate throwaway DB:\n${migration.stdout.toString()}\n${migration.stderr.toString()}`)

      // Phase 1: audit the real marketing site (POSTLINE_SITE=marketing),
      // then stop it before starting the workspace server to keep RAM low.
      if (marketingRoutes.length) {
        const mPorts = [0, 0].map(() => Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() }))
        const mApiPort = mPorts[0]!.port
        const mSitePort = mPorts[1]!.port
        for (const p of mPorts) p.stop(true)
        const mOrigin = `http://localhost:${mSitePort}`
        const mEnv: Record<string, string | undefined> = {
          ...baseEnv,
          APP_URL: mOrigin,
          POSTLINE_SITE: 'marketing',
          PORT: String(mSitePort),
          PORT_API: String(mApiPort),
          PASSKEY_ORIGIN: mOrigin,
        }
        const mSite = startServer('marketing-site', ['./buddy', 'serve'], mEnv)
        await waitForFixtureServer(mSite, async () => (await fetch(`${mOrigin}/`)).ok)

        for (const route of marketingRoutes) {
          routesWalked++
          for (const theme of THEMES)
            totalGroups += await auditRoute(cdp, mOrigin, route, theme, false, failures)
        }
        await stopServers()
      }

      // Phase 2: audit the self-hosted workspace (blog, login, setup, 404,
      // then register a throwaway owner and audit all signed-in routes).
      if (publicWorkspaceRoutes.length || workspaceRoutes.length) {
        const ports = [0, 0].map(() => Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() }))
        const apiPort = ports[0]!.port
        const sitePort = ports[1]!.port
        for (const p of ports) p.stop(true)
        origin = `http://localhost:${sitePort}`
        apiOrigin = `http://localhost:${apiPort}`
        const wEnv: Record<string, string | undefined> = {
          ...baseEnv,
          APP_URL: origin,
          POSTLINE_SITE: '',
          PORT: String(sitePort),
          PORT_API: String(apiPort),
          PASSKEY_ORIGIN: origin,
        }

        const api = startServer('API', ['./buddy', 'serve:api', '--port', String(apiPort)], wEnv)
        const site = startServer('site', ['./buddy', 'serve'], wEnv)
        await Promise.all([
          waitForFixtureServer(api, async () => (await fetch(`${apiOrigin}/api/postline/health`)).status < 500),
          waitForFixtureServer(site, async () => (await fetch(`${origin}/login`)).ok),
        ])

        for (const route of publicWorkspaceRoutes) {
          routesWalked++
          for (const theme of THEMES)
            totalGroups += await auditRoute(cdp, origin, route, theme, false, failures)
        }

        if (workspaceRoutes.length) {
          // Register and seed inside the browser on the same origin so CSRF
          // checks pass and the httpOnly session cookie lands directly in Chrome.
          await cdp.send('Page.navigate', { url: `${origin}/login` })
          for (let i = 0; i < 100; i++) {
            if (await cdp.evaluate<boolean>('document.readyState === "complete"').catch(() => false)) break
            await Bun.sleep(100)
          }
          const setupResult = await cdp.evaluate<string>(`(async () => {
            const reg = await fetch('/api/register', {
              method: 'POST',
              body: new URLSearchParams({
                name: 'Audit Owner',
                email: 'audit@postline.test',
                password: 'audit-password-1234',
              }),
            })
            if (!reg.ok) return 'register failed (' + reg.status + '): ' + await reg.text()
            document.cookie = 'postline-signed-in=1; path=/'
            const draft = await fetch('/api/postline/queue', {
              method: 'POST',
              body: new URLSearchParams({ text: 'Draft post for interaction audit', providers: 'blog' }),
            })
            if (!draft.ok) return 'seed queue failed (' + draft.status + '): ' + await draft.text()
            return 'ok'
          })()`)
          if (setupResult !== 'ok')
            throw new Error(`Could not bootstrap throwaway audit session: ${setupResult}`)

          for (const route of workspaceRoutes) {
            routesWalked++
            for (const theme of THEMES)
              totalGroups += await auditRoute(cdp, origin, route, theme, true, failures)
          }
        }
      }
    }

    socket.close()
  }
  finally {
    chrome?.kill()
    await stopServers()
    if (failures.length && servers.length) {
      for (const server of servers) {
        if (!existsSync(server.log)) continue
        const tail = readFileSync(server.log, 'utf8').trim().split('\n').slice(-10).join('\n')
        if (tail && VERBOSE) console.error(`[${server.label}] ${tail}`)
      }
    }
    rmSync(profile, { recursive: true, force: true })
    if (work) rmSync(work, { recursive: true, force: true })
  }

  if (failures.length) {
    console.log(failures.join('\n'))
    console.log(`\n${failures.length} interaction failure(s) across ${routesWalked} route(s) (${totalGroups} control group checks).`)
    process.exit(1)
  }
  console.log(`Interactions OK on ${routesWalked} route(s) (${totalGroups} control group checks), light and dark.`)
}

await main()
