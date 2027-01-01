/**
 * Open every workspace view in a real browser and fail on what a person
 * would see break (#80).
 *
 *   bun scripts/browser-check.ts [--production] [--shard views|flows|flows-1|flows-2] [--marketing-screenshots] [--workspace-spanish] [--workspace-bootstrap] [--campaign-brief]
 *
 * Starts the API and the site on ports of their own against a fresh, migrated
 * database in a temporary directory, creates the workspace account, signs in,
 * and opens each view in headless Chrome three ways: light, dark, and a
 * 375-pixel phone. A view fails on a console error, a failed same-origin
 * request, an stx binding that never evaluated, or a page wider than the
 * screen. A screenshot of every view and mode is written to
 * storage/framework/browser-check/, which CI keeps with the run.
 * Production attachment checks use CLAMD_SOCKET or start a private scanner
 * from the ClamAV binary named by POSTLINE_TEST_CLAMD.
 *
 * Unit tests render nothing; this is what would have caught a Settings window
 * whose bindings all went dead, or an editor that never mounted.
 */
import type { OwnedProcess, OwnedProcessExit } from '@stacksjs/cli/owned-process'
import type { Cdp } from '@stacksjs/testing/browser'
import { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, loadavg, tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { spawnOwnedProcess } from '@stacksjs/cli/owned-process'
import { auditPage, click as clickControl, closeSharedBrowsers, launch } from '@stacksjs/testing/browser'
import { nextPostingSlot } from '../app/Support/Social/posting-slots'
import { CHANNELS_PATH, CLEANUP_PATH } from '../app/Support/settings-paths'
import { instantFromWallTime, wallTimeInZone } from '../app/Support/time'
import { shareComposerPath } from '../resources/functions/composer-share'
import { startClamavFixture } from '../tests/support/clamav-fixture'

const production = process.argv.includes('--production')
const root = join(import.meta.dir, '..')
const out = join(root, 'storage/framework/browser-check')
const productImages = join(root, 'public/images/product')
const marketingScreenshots = process.argv.includes('--marketing-screenshots')
const spanishWorkspace = process.argv.includes('--workspace-spanish')
const workspaceBootstrapOnly = process.argv.includes('--workspace-bootstrap')
const campaignBriefOnly = process.argv.includes('--campaign-brief')
const shardArg = (() => {
  const index = process.argv.indexOf('--shard')
  if (index >= 0) return process.argv[index + 1]
  return process.argv.find(arg => arg.startsWith('--shard='))?.slice('--shard='.length)
})()
type WorkspaceShard = 'all' | 'views' | 'flows' | 'flows-1' | 'flows-2'
const VALID_SHARDS: readonly WorkspaceShard[] = ['views', 'flows', 'flows-1', 'flows-2']
if (shardArg !== undefined && !VALID_SHARDS.includes(shardArg as WorkspaceShard))
  throw new Error(`Unsupported --shard value "${shardArg}". Use "views", "flows", "flows-1", or "flows-2".`)
const workspaceShard: WorkspaceShard = (shardArg as WorkspaceShard | undefined) ?? 'all'
const ports = [0, 0].map(() => Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() }))
const API_PORT = Number(process.env.BROWSER_CHECK_API_PORT) || ports[0]!.port
const SITE_PORT = Number(process.env.BROWSER_CHECK_PORT) || ports[1]!.port
for (const port of ports) port.stop(true)
const site = `http://localhost:${SITE_PORT}`

/** The workspace views a signed-in owner opens. */
const VIEWS = ['composer', 'queue', 'timeline', 'analytics', 'campaigns', 'listening', 'inbox', 'activity', 'writing', 'settings']

const MODES = [
  { name: 'light', width: 1280, height: 800, mobile: false, scheme: 'light' },
  { name: 'dark', width: 1280, height: 800, mobile: false, scheme: 'dark' },
  { name: 'phone', width: 375, height: 812, mobile: true, scheme: 'light' },
] as const

const work = mkdtempSync(join(tmpdir(), 'postline-browser-check-'))
const database = join(work, 'postline.sqlite')

const env = {
  ...process.env,
  APP_ENV: production ? 'production' : 'local',
  APP_DEBUG: 'false',
  APP_URL: site,
  APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
  POSTLINE_SITE: '',
  POSTLINE_WORKSPACE_LOCALE: spanishWorkspace ? 'es' : 'en',
  DB_CONNECTION: 'sqlite',
  DB_DATABASE_PATH: database,
  PORT: String(SITE_PORT),
  PORT_API: String(API_PORT),
  POSTLINE_BLOG_DIR: join(work, 'blog'),
  POSTLINE_MEDIA_DIR: join(work, 'media'),
  MAIL_MAILER: 'log',
  AI_PROVIDER: 'openai',
  OPENAI_API_KEY: '',
  TWITTER_CLIENT_ID: '',
  TWITTER_CLIENT_SECRET: '',
  LINKEDIN_CLIENT_ID: '',
  LINKEDIN_CLIENT_SECRET: '',
  INSTAGRAM_CLIENT_ID: '',
  INSTAGRAM_CLIENT_SECRET: '',
  THREADS_CLIENT_ID: '',
  THREADS_CLIENT_SECRET: '',
  REDDIT_CLIENT_ID: '',
  REDDIT_CLIENT_SECRET: '',
  PASSKEY_ORIGIN: site,
  CLAMD_SOCKET: process.env.CLAMD_SOCKET,
  ZAVD_SOCKET: process.env.ZAVD_SOCKET,
}

/**
 * How many times slower than normal this machine runs right now. The CI Macs
 * share their cores with other builds, and a page that renders in 1s idle
 * can take 20s at a load of four times the core count. Waits only fail on
 * timeout, so stretching them never hides a real failure, it only reports it
 * later.
 */
function slowdown(): number {
  const busy = loadavg()[0]! / availableParallelism()
  return Math.min(8, Math.max(1, busy))
}

async function waitUntil(what: string, ready: () => Promise<boolean>, timeoutMs = 300_000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs * slowdown()) {
    if (await ready().catch(() => false)) return
    await Bun.sleep(500)
  }
  throw new Error(`${what} did not happen within ${Math.round((Date.now() - started) / 1000)}s`)
}

const failures: string[] = []
function fail(view: string, mode: string, problem: string): void {
  failures.push(`${view} (${mode}): ${problem}`)
}

async function evaluate<T>(cdp: Cdp, expression: string): Promise<T> {
  const result = await cdp.send<{
    result: { value: T }
    exceptionDetails?: { text: string, exception?: { description?: string } }
  }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}

// The observer can deliver entries after the fetch gate opens, even when
// the shift happened earlier. Filter by the time of the shift itself.
const layoutShiftMeasurement = `
  let layoutShiftStart = Infinity
  let layoutShiftScore = 0
  function recordLayoutShifts(entries) {
    for (const entry of entries) {
      if (entry.startTime >= layoutShiftStart && !entry.hadRecentInput)
        layoutShiftScore += entry.value
    }
  }
  const layoutShiftObserver = new PerformanceObserver(list => recordLayoutShifts(list.getEntries()))
  layoutShiftObserver.observe({ type: 'layout-shift' })
  function startLayoutShiftMeasurement() {
    layoutShiftStart = performance.now()
  }
  window.readLayoutShiftScore = () => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      recordLayoutShifts(layoutShiftObserver.takeRecords())
      resolve(layoutShiftScore)
    }))
  })
`

async function pressKey(cdp: Cdp, key: string, keyCode: number, modifiers = 0): Promise<void> {
  const event = { key, code: key, windowsVirtualKeyCode: keyCode, modifiers }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event, text: key === 'Enter' ? '\r' : undefined })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
}

interface AccessibleControl {
  ignored: boolean
  role?: { value?: string }
  name?: { value?: string }
  description?: { value?: string }
  backendDOMNodeId?: number
}

const namedRoles = new Set(['button', 'link', 'checkbox', 'combobox', 'DisclosureTriangle', 'listbox', 'menuitem', 'radio', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'textbox'])

async function checkAccessibleControls(cdp: Cdp, view: string): Promise<void> {
  const { nodes } = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
  for (const node of nodes) {
    const role = node.role?.value
    if (node.ignored || !role || !namedRoles.has(role) || node.name?.value?.trim()) continue
    const { outerHTML } = node.backendDOMNodeId
      ? await cdp.send<{ outerHTML: string }>('DOM.getOuterHTML', { backendNodeId: node.backendDOMNodeId })
      : { outerHTML: '' }
    fail(view, 'accessibility', `unnamed ${role} ${outerHTML.slice(0, 280)}`)
  }
}

async function checkWorkspaceCommands(cdp: Cdp): Promise<void> {
  await auditPage(`${site}/queue`, { cdp })
  const dialog = "document.getElementById('workspace-commands')"
  const search = `${dialog}.querySelector('input')`
  const option = `${dialog}.querySelector('[role=option][aria-selected=true]')`
  const trigger = "document.querySelector('button[aria-controls=workspace-commands]')"
  const mode = `${dialog}.querySelector('button[data-command-mode]')`
  const close = `${dialog}.querySelector('button[data-command-close]')`
  if (production && !await evaluate<boolean>(cdp, `!${search} && Boolean(
    ${dialog}.querySelector('[data-stx-fragment="request:workspace-command-panel"]'))`))
    fail('queue', 'commands', 'the initial document shipped the unopened command search panel')
  const openPalette = async (modifier: number): Promise<void> => {
    await waitUntil('The command trigger is ready', () => evaluate<boolean>(cdp, `
      Boolean(${trigger}?.getClientRects().length && ${trigger}.getAttribute('aria-expanded') === 'false')
    `), 5_000)
    await pressKey(cdp, 'k', 75, modifier)
  }
  const typeQuery = async (value: string): Promise<void> => {
    await waitUntil('The command palette is ready for typing', () => evaluate<boolean>(cdp, `
      ${dialog}.open && document.activeElement === ${search} && ${search}.value === ''
    `), 5_000)
    await cdp.send('Input.insertText', { text: value })
  }

  if (production) {
    await evaluate(cdp, `(() => {
      const fetchFragment = window.fetch
      window.fetch = async (input, options) => {
        if (new Headers(options?.headers).get('X-STX-Deferred-Fragment') === 'workspace-command-panel') {
          window.fetch = fetchFragment
          await new Promise(resolve => { window.finishCommandPanel = resolve })
        }
        return fetchFragment.call(window, input, options)
      }
    })()`)
    await evaluate(cdp, `${trigger}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The command heading has focus while the panel loads', () => evaluate<boolean>(cdp, `
      typeof window.finishCommandPanel === 'function' && document.activeElement === ${dialog}.querySelector('h2')
    `), 5_000)
    await pressKey(cdp, 'Tab', 9)
    await pressKey(cdp, 'Tab', 9)
    if (!await evaluate<boolean>(cdp, `document.activeElement === ${close}`))
      throw new Error('Tab did not reach Close while the command panel was loading.')
    await evaluate(cdp, 'window.finishCommandPanel()')
    await waitUntil('The loaded command panel preserves focus on Close', () => evaluate<boolean>(cdp, `
      Boolean(${search}?.getClientRects().length) && document.activeElement === ${close}
    `), 5_000)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Closing the loaded palette returns focus to its trigger', () => evaluate<boolean>(cdp, `
      !${dialog}.open && document.activeElement === ${trigger}
    `), 5_000)
    await auditPage(`${site}/queue`, { cdp })
  }

  await evaluate(cdp, "document.getElementById('queue-search').focus()")
  await pressKey(cdp, '?', 191, 8)
  if (await evaluate<boolean>(cdp, `${dialog}.open`)) fail('queue', 'commands', 'typing a question mark opened the shortcuts over a text field')

  await evaluate(cdp, `${trigger}.focus()`)
  await pressKey(cdp, '?', 191, 8)
  await waitUntil('The shortcut sheet', () => evaluate<boolean>(cdp, `${dialog}.open && ${dialog}.querySelector('h2').textContent === 'Keyboard shortcuts' && ${dialog}.querySelector('dl').innerText.includes('Settings')`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  if (!await evaluate<boolean>(cdp, `!${dialog}.open && document.activeElement === ${trigger}`))
    fail('queue', 'commands', 'Escape did not restore focus after the shortcut sheet')

  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The command button opens the palette and announces its expanded state', () => evaluate<boolean>(cdp, `
    ${dialog}.open && ${trigger}.getAttribute('aria-expanded') === 'true' && document.activeElement === ${search}`), 5_000)
  await evaluate(cdp, `${mode}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The command mode button opens the shortcut sheet', () => evaluate<boolean>(cdp, `
    ${dialog}.querySelector('h2').textContent === 'Keyboard shortcuts' && ${mode}.textContent.trim() === 'Commands'`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The command mode button returns to search', () => evaluate<boolean>(cdp, `
    ${dialog}.querySelector('h2').textContent === 'Command palette'
      && ${mode}.textContent.trim() === 'Shortcuts' && Boolean(${search}.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${close}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The close button restores focus and collapses the command trigger', () => evaluate<boolean>(cdp, `
    !${dialog}.open && ${trigger}.getAttribute('aria-expanded') === 'false' && document.activeElement === ${trigger}`), 5_000)

  await openPalette(2)
  await typeQuery('queue view')
  await waitUntil('Both Queue views as command results', () => evaluate<boolean>(cdp, `${option}?.textContent.includes('Go to view') && [...${dialog}.querySelectorAll('[role=option]')].some(item => item.textContent.includes('Calendar'))`), 5_000)
  await pressKey(cdp, 'ArrowDown', 40)
  await pressKey(cdp, 'ArrowDown', 40)
  if (!await evaluate<boolean>(cdp, `${option}?.textContent.includes('Calendar') && ${search}.getAttribute('aria-activedescendant') === ${option}.id`))
    fail('queue', 'commands', 'Arrow Down did not move the accessible selection to Calendar')
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The existing Calendar action', () => evaluate<boolean>(cdp, `!${dialog}.open && Boolean(document.querySelector('[aria-label="Queue calendar"] button[aria-label="Previous month"]')?.getClientRects().length)`), 5_000)

  await openPalette(4)
  await typeQuery('analytics')
  await waitUntil('The Analytics destination', () => evaluate<boolean>(cdp, `${option}?.textContent.includes('Analytics')`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Navigation from the command palette', () => evaluate<boolean>(cdp, `location.pathname === '/analytics' && !!document.querySelector('[data-postline-page=analytics]')`), 5_000)

  await openPalette(2)
  await typeQuery('no-matching-command-42')
  await waitUntil('The palette after client navigation', () => evaluate<boolean>(cdp, `${dialog}.open && ${dialog}.querySelector('[role=status]').innerText === 'No matching commands' && !${option}`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  if (await evaluate<boolean>(cdp, `${dialog}.open`)) fail('analytics', 'commands', 'Escape only cleared the query and left the palette open')
  await evaluate(cdp, `${trigger}.focus()`)
  await pressKey(cdp, '2', 50)
  await waitUntil('The existing Queue number shortcut', () => evaluate<boolean>(cdp, `
    location.pathname === '/queue' && !!document.querySelector('[data-postline-page=queue]')
      && ${trigger}?.getAttribute('aria-expanded') === 'false'
  `), 5_000)

  await openPalette(2)
  await typeQuery('settings')
  await waitUntil('The Settings destination', () => evaluate<boolean>(cdp, `${option}?.textContent.includes('Settings') && ${option}.textContent.includes('Go to view')`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  // Settings has its own document, including a new copy of the palette.
  try {
    await waitUntil('The Settings document and command palette', () => evaluate<boolean>(cdp, `
      location.pathname === '/settings'
        && new URL(performance.getEntriesByType('navigation')[0].name).pathname === '/settings'
        && !document.querySelector('[data-postline-shell]')
        && !window.stxRouter
        && document.querySelectorAll('#workspace-commands').length === 1
        && ${trigger}?.getAttribute('aria-expanded') === 'false'
    `), 15_000)
  }
  catch (error) {
    const state = await evaluate<unknown>(cdp, `({
      path: location.pathname, title: document.title,
      loadedDocument: new URL(performance.getEntriesByType('navigation')[0].name).pathname,
      shell: Boolean(document.querySelector('[data-postline-shell]')),
      settings: Boolean(document.querySelector('[data-postline-page=settings]')),
      router: Boolean(window.stxRouter),
      routerMode: document.querySelector('meta[name=stx-router]')?.content,
      dialogs: document.querySelectorAll('#workspace-commands').length,
      expanded: ${trigger}?.getAttribute('aria-expanded'),
    })`)
    throw new Error(`${String(error)} (${JSON.stringify(state)})`)
  }
  await evaluate(cdp, `${trigger}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await typeQuery('appearance')
  await waitUntil('A command for the Appearance pane', () => evaluate<boolean>(cdp, `${option}?.textContent.trim().startsWith('Appearance')`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The existing Settings pane action', () => evaluate<boolean>(cdp, `!${dialog}.open && document.querySelector('[data-settings-item=appearance]')?.getAttribute('aria-selected') === 'true' && Boolean(document.querySelector('[data-settings-pane=appearance]')?.getClientRects().length)`), 5_000)
}

async function hasFocusOutline(cdp: Cdp, control: string): Promise<boolean> {
  return await evaluate<boolean>(cdp, `(() => {
    const style = getComputedStyle(${control})
    return style.outlineStyle === 'solid' && style.outlineWidth === '2px' && style.outlineOffset === '2px'
  })()`)
}

async function checkFilePickerFocus(cdp: Cdp, input: string, name: string): Promise<void> {
  await evaluate(cdp, `${input}.focus()`)
  await pressKey(cdp, 'Tab', 9, 8)
  await pressKey(cdp, 'Tab', 9)
  await waitUntil('The file picker exposes its name and visible keyboard focus', async () => {
    return await evaluate<boolean>(cdp, `
      document.activeElement === ${input} && ${input}.getAttribute('aria-label') === ${JSON.stringify(name)}
    `) && await hasFocusOutline(cdp, `${input}.closest('label')`)
  }, 5_000)
}

async function openWorkspaceProfileWithKeyboard(cdp: Cdp): Promise<string> {
  const profile = "document.querySelector('[data-workspace-profile]')"
  const profileSummary = `${profile}.querySelector('summary')`
  const profileChannels = `${profile}.querySelector('a[href="${CHANNELS_PATH}"]')`
  await evaluate(cdp, `${profileSummary}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The workspace account menu opens from the keyboard', () => evaluate<boolean>(cdp, `
    ${profile}.open && Boolean(${profileChannels}?.getClientRects().length)
      && document.activeElement === ${profileSummary}`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escape closes the account menu and keeps its button focused', () => evaluate<boolean>(cdp, `
    !${profile}.open && document.activeElement === ${profileSummary}`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The workspace account menu opens again', () => evaluate<boolean>(cdp, `
    ${profile}.open && Boolean(${profileChannels}?.getClientRects().length)`), 5_000)
  return profileChannels
}

async function checkWorkspaceShell(cdp: Cdp): Promise<void> {
  const shell = "document.querySelector('[data-postline-shell]')"
  const toggle = "document.querySelector('button[aria-controls=workspace-sidebar]')"
  const back = "document.querySelector('button[data-workspace-back]')"
  const forward = "document.querySelector('button[data-workspace-forward]')"
  const location = "document.querySelector('[data-workspace-location]')"
  const sidebar = "document.getElementById('workspace-sidebar')"
  const workspace = "document.querySelector('[data-postline-workspace]')"
  const toolbar = "document.querySelector('[data-workspace-toolbar]')"
  const width = `Math.round(Number.parseFloat(getComputedStyle(${shell}).getPropertyValue('--postline-sidebar-width')))`

  await auditPage(`${site}/queue`, { cdp })
  await waitUntil('Workspace sidebar hydration', () => evaluate<boolean>(cdp, `${shell}?.dataset.sidebarCollapsed === 'false'`), 5_000)
  if (!await evaluate<boolean>(cdp, `(() => {
    const tile = ${sidebar}.querySelector('.workspace-sidebar-tile')
    const label = tile.nextElementSibling
    const utility = ${sidebar}.querySelector('[data-sidebar-utility] > span')
    return getComputedStyle(tile).display === 'grid' && tile.getBoundingClientRect().width === 28
      && getComputedStyle(label).textOverflow === 'ellipsis' && getComputedStyle(label).flexGrow === '1'
      && getComputedStyle(utility).display === 'grid' && utility.getBoundingClientRect().width === 28
  })()`))
    fail('queue', 'shell', 'the sidebar icon or label styles are missing')
  if (!await evaluate<boolean>(cdp, `
    ${width} === 214 && ${workspace}.getBoundingClientRect().top === 8
      && getComputedStyle(${workspace}).borderRadius === '14px'
      && getComputedStyle(document.getElementById('workspace-content')).overflowY === 'auto'
      && ${location}.innerText.includes('Queue')`))
    fail('queue', 'shell', 'the desktop toolbar or inset workspace was not rendered')
  await pressKey(cdp, 'Tab', 9)
  await evaluate(cdp, `${toggle}.focus()`)
  const hint = `document.getElementById(${toggle}.getAttribute('aria-describedby'))`
  await waitUntil('The sidebar disclosure shows its tooltip on keyboard focus', () => evaluate<boolean>(cdp, `
    ${toggle}.getAttribute('aria-label') === 'Collapse sidebar'
      && ${toggle}.getAttribute('aria-expanded') === 'true'
      && Boolean(${hint}?.getClientRects().length) && ${hint}.textContent.includes('Collapse sidebar')
  `), 5_000)
  if (!await hasFocusOutline(cdp, toggle))
    fail('queue', 'keyboard', 'the focused sidebar disclosure did not show its focus ring')
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escape hides the sidebar tooltip and keeps focus', () => evaluate<boolean>(cdp, `
    !${hint}?.getClientRects().length && document.activeElement === ${toggle}
  `), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The browser sidebar is collapsed', () => evaluate<boolean>(cdp, `
    ${shell}.dataset.sidebarCollapsed === 'true' && ${width} === 0
      && getComputedStyle(${sidebar}).visibility === 'hidden'
      && ${toggle}.getAttribute('aria-expanded') === 'false'
      && ${toggle}.getAttribute('aria-label') === 'Expand sidebar'
      && document.activeElement === ${toggle}`), 5_000)
  await auditPage(`${site}/queue`, { cdp })
  if (!await evaluate<boolean>(cdp, `${shell}.dataset.sidebarCollapsed === 'true' && ${width} === 0`))
    fail('queue', 'shell', 'a sidebar collapsed before reload was restored expanded')
  await evaluate(cdp, `${toggle}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The expanded sidebar is visible again', () => evaluate<boolean>(cdp, `
    ${shell}.dataset.sidebarCollapsed === 'false' && ${width} === 214
      && getComputedStyle(${sidebar}).visibility === 'visible'
      && ${toggle}.getAttribute('aria-expanded') === 'true'
      && document.activeElement === ${toggle}`), 5_000)

  const profileChannels = await openWorkspaceProfileWithKeyboard(cdp)
  await pressKey(cdp, 'Tab', 9)
  if (!await evaluate<boolean>(cdp, `document.activeElement === ${profileChannels}`))
    throw new Error('The first account menu link was not reachable with Tab.')
  await evaluate(cdp, `${profileChannels}.click()`)
  let channelsState: { path: string, search: string, selected: boolean, visible: boolean, fragment?: string | null } | undefined
  try {
    await waitUntil('The account menu opens Channels in Settings', async () => {
      channelsState = await evaluate<NonNullable<typeof channelsState>>(cdp, `({
        path: window.location.pathname,
        search: window.location.search,
        selected: document.querySelector('[data-settings-item=channels]')?.getAttribute('aria-selected') === 'true',
        visible: Boolean(document.querySelector('[data-workspace-channels]')?.getClientRects().length),
        fragment: document.querySelector('[data-settings-pane=channels]')?.getAttribute('data-stx-fragment'),
      })`)
      return channelsState.path === '/settings' && channelsState.selected && channelsState.visible
    }, 10_000)
  }
  catch (error) {
    throw new Error(`${String(error)}. Channels state: ${JSON.stringify(channelsState)}`)
  }
  const settingsCommands = "document.querySelector('button[aria-controls=workspace-commands]')"
  await pressKey(cdp, 'Tab', 9)
  await evaluate(cdp, `${settingsCommands}.focus()`)
  if (!await hasFocusOutline(cdp, settingsCommands))
    fail('settings', 'keyboard', 'the focused command palette button did not show its focus ring')
  await auditPage(`${site}/queue`, { cdp })
  await evaluate(cdp, `${sidebar}.querySelector('a[href="/inbox"]').click()`)
  await waitUntil('The workspace toolbar tracks Inbox', () => evaluate<boolean>(cdp, `
    window.location.pathname === '/inbox' && !${back}.disabled && ${forward}.disabled
      && ${location}.innerText.includes('Inbox')
      && ${sidebar}.querySelector('[href="/inbox"]').getAttribute('aria-current') === 'page'`), 5_000)
  await evaluate(cdp, `${back}.click()`)
  await waitUntil('Toolbar Back returns to the queue', () => evaluate<boolean>(cdp, `
    window.location.pathname === '/queue' && ${back}.disabled && !${forward}.disabled
      && ${location}.innerText.includes('Queue')`), 5_000)
  await evaluate(cdp, `${forward}.click()`)
  await waitUntil('Toolbar Forward returns to Inbox', () => evaluate<boolean>(cdp, `
    window.location.pathname === '/inbox' && !${back}.disabled && ${forward}.disabled
      && ${location}.innerText.includes('Inbox')`), 5_000)
  await evaluate(cdp, `${back}.click()`)
  await waitUntil('The queue is ready for the desktop checks', () => evaluate<boolean>(cdp, `
    window.location.pathname === '/queue' && ${location}.innerText.includes('Queue')`), 5_000)

  const offlineNotice = "document.querySelector('[data-stx-toast-key=postline-offline]')"
  await evaluate(cdp, "window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('offline'))")
  await waitUntil('The offline notice is displayed once', () => evaluate<boolean>(cdp, `
    ${offlineNotice}?.getAttribute('role') === 'status'
      && document.querySelectorAll('[data-stx-toast-key=postline-offline]').length === 1
      && ${offlineNotice}.textContent.includes('Scheduled posts still go out on time.')`), 5_000)
  await evaluate(cdp, "window.dispatchEvent(new Event('online'))")
  await waitUntil('The online notice replaces the offline notice', () => evaluate<boolean>(cdp, `
    !${offlineNotice}
      && document.querySelector('#stx-toast-container [data-stx-toast]:not([data-stx-toast-exiting])')?.textContent.includes('Back online')`), 5_000)

  await evaluate(cdp, `(() => {
    const calls = window.postlineShellCalls = {
      collapsed: [], settings: [], settingsNavigation: [], focus: 0, appearance: '',
      notifications: [], badge: 0, menu: [], login: false, loginChanges: 0,
      deadlines: [], alertQueued: false,
    }
    localStorage.setItem('postline:alerts:last-seen', '101')
    const send = window.fetch.bind(window)
    window.fetch = (input, options) => {
      if (new URL(input instanceof Request ? input.url : input, location.href).pathname === '/api/postline/alerts')
        return Promise.resolve(Response.json({ ok: true, data: { unread: calls.alertQueued ? 3 : 2, alerts: [
          ...(calls.alertQueued ? [{ id: 104, title: 'New scheduled failure', body: null, read: false }] : []),
          { id: 103, title: 'Already read', body: null, read: true },
          { id: 102, title: 'Scheduled post failed', body: 'Review the queue.', read: false },
          { id: 101, title: 'Already seen', body: null, read: false },
        ] } }))
      return send(input, options)
    }
    window.craft = {
      window: {
        setWebSidebarCollapsed: async value => calls.collapsed.push(value),
        open: async options => calls.settings.push(options),
        _call: async (action, data, name) => {
          if (name !== 'settings') throw new Error('Unexpected Settings window name')
          if (action === 'getState') return calls.settings.length ? { isVisible: true } : null
          if (action === 'loadURL') calls.settingsNavigation.push(data.url)
        },
        focus: async () => { calls.focus++ },
        setAppearance: async mode => { calls.appearance = mode },
      },
      settings: {
        onOpen: callback => {
          calls.openSettingsFromMenu = callback
          return () => { delete calls.openSettingsFromMenu }
        },
      },
      app: {
        setBadge: async count => { calls.badge = count },
      },
      notifications: {
        getPermissionStatus: async () => 'authorized',
        show: async notification => calls.notifications.push(notification),
      },
      timers: {
        sleep(delay, { signal }) {
          calls.deadlines.push(delay)
          return new Promise((resolve, reject) => {
            calls.deliverDeadline = resolve
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        },
      },
      tray: { setMenu: async items => { calls.menu = items } },
      autoLaunch: {
        isEnabled: async () => calls.login,
        enable: async () => { calls.login = true; calls.loginChanges++; return calls.login },
      },
    }
    window.dispatchEvent(new Event('craft:ready'))
  })()`)
  await waitUntil('The late native bridge is connected', () => evaluate<boolean>(cdp, `
    ${shell}.dataset.shellNative === 'true'
      && ${toggle}.getClientRects().length > 0
      && window.postlineShellCalls.collapsed.at(-1) === false
      && Boolean(window.postlineShellCalls.openSettingsFromMenu)`), 5_000)
  await waitUntil('The dock badge, new notification and tray menu', () => evaluate<boolean>(cdp, `
    (() => {
      const { badge, menu, notifications } = window.postlineShellCalls
      return badge === 2 && notifications.length === 1 && notifications[0].title === 'Scheduled post failed'
        && notifications[0].id === 'postline-alert-102' && notifications[0].body === 'Review the queue.'
        && menu.some(item => item.label === 'Pause Publishing' && item.action === 'toggle-publishing')
        && localStorage.getItem('postline:alerts:last-seen') === '103'
    })()`), 5_000)
  await waitUntil('The next alert poll is scheduled through Craft', () => evaluate<boolean>(cdp, `
    window.postlineShellCalls.deadlines.length === 1 && window.postlineShellCalls.deadlines[0] === 60000`), 5_000)
  await evaluate(cdp, `(() => {
    const calls = window.postlineShellCalls
    calls.alertQueued = true
    calls.deliverDeadline()
  })()`)
  await waitUntil('A native deadline delivers fresh alerts and updates the dock badge', () => evaluate<boolean>(cdp, `
    (() => {
      const { badge, deadlines, notifications } = window.postlineShellCalls
      return badge === 3 && notifications.length === 2 && notifications[1].title === 'New scheduled failure'
        && notifications[1].id === 'postline-alert-104'
        && deadlines.length === 2 && localStorage.getItem('postline:alerts:last-seen') === '104'
    })()`), 5_000)
  const trayAction = (action: string): string => `window.dispatchEvent(new CustomEvent('craft:tray:menuAction', { detail: { action: ${JSON.stringify(action)} } }))`
  await evaluate(cdp, trayAction('toggle-publishing'))
  await waitUntil('Publishing can be paused from the Craft tray', () => evaluate<boolean>(cdp, `
    window.postlineShellCalls.menu.some(item => item.label === 'Resume Publishing')`), 5_000)
  await evaluate(cdp, trayAction('toggle-publishing'))
  await waitUntil('Publishing can be resumed from the Craft tray', () => evaluate<boolean>(cdp, `
    window.postlineShellCalls.menu.some(item => item.label === 'Pause Publishing')`), 5_000)
  await evaluate(cdp, `${toggle}.click()`)
  await waitUntil('The toolbar collapses the Craft sidebar', () => evaluate<boolean>(cdp, `
    ${shell}.dataset.sidebarCollapsed === 'true'
      && window.postlineShellCalls.collapsed.at(-1) === true
      && ${toggle}.getBoundingClientRect().left >= 84`), 5_000)
  await evaluate(cdp, `${toggle}.click()`)
  await waitUntil('The toolbar expands the Craft sidebar', () => evaluate<boolean>(cdp, `
    ${shell}.dataset.sidebarCollapsed === 'false' && window.postlineShellCalls.collapsed.at(-1) === false`), 5_000)
  if (!await evaluate<boolean>(cdp, `
    ${toolbar}.hasAttribute('data-craft-drag')
      && ${sidebar}.hasAttribute('data-craft-drag')
      && ${toggle}.hasAttribute('data-craft-no-drag')
      && document.querySelector('.workspace-sidebar-link[href="/settings"]').hasAttribute('data-craft-no-drag')`))
    fail('queue', 'shell', 'Craft drag regions or interactive exclusions are missing')

  await evaluate(cdp, `(() => {
    document.querySelector('.workspace-sidebar-link[href="/settings"]').click()
    window.postlineShellCalls.openSettingsFromMenu()
  })()`)
  await evaluate(cdp, `document.querySelector('.workspace-sidebar-link[href="/settings?pane=channels"]').click()`)
  await waitUntil('The existing Mac Settings window opens the Channels pane', () => evaluate<boolean>(cdp, `
    location.pathname === '/queue'
      && window.postlineShellCalls.settings.length === 3
      && window.postlineShellCalls.settings.every(options => options.name === 'settings')
      && window.postlineShellCalls.settings.slice(0, 2).every(options => options.url === location.origin + '/settings')
      && window.postlineShellCalls.settings[2].url === location.origin + '${CHANNELS_PATH}'
      && window.postlineShellCalls.settingsNavigation.join(',') === location.origin + '${CHANNELS_PATH}'`), 5_000)

  await evaluate(cdp, `(() => {
    const settings = new BroadcastChannel('postline:settings')
    settings.postMessage({ type: 'theme', pref: 'dark' })
    settings.postMessage({ type: 'navigate', path: '/timeline' })
    settings.close()
  })()`)
  await waitUntil('Settings can move the native workspace to another view', () => evaluate<boolean>(cdp, `
    location.pathname === '/timeline' && !!document.querySelector('[data-postline-page=timeline]')
      && window.postlineShellCalls?.focus === 1 && ${shell}.dataset.shellNative === 'true'
      && window.postlineShellCalls.appearance === 'dark' && document.documentElement.dataset.theme === 'dark'`), 5_000)
  await evaluate(cdp, `(() => {
    const settings = new BroadcastChannel('postline:settings')
    settings.postMessage({ type: 'theme', pref: 'system' })
    settings.close()
  })()`)
  await waitUntil('The system theme is restored', () => evaluate<boolean>(cdp, 'window.postlineShellCalls.appearance === "system"'), 5_000)
  await evaluate(cdp, trayAction('toggle-login'))
  await waitUntil('The tray stays connected across navigation', () => evaluate<boolean>(cdp, `
    window.postlineShellCalls.loginChanges === 1
      && window.postlineShellCalls.menu.some(item => item.action === 'toggle-login' && item.checked === true)`), 5_000)
}

async function checkWorkspaceSkipLink(cdp: Cdp, view: string): Promise<void> {
  await pressKey(cdp, 'Tab', 9)
  const skip = await evaluate<string>(cdp, 'document.activeElement?.getAttribute("href")')
  if (skip !== '#workspace-content') fail(view, 'keyboard', 'the skip link is not the first tab stop')
  await pressKey(cdp, 'Enter', 13)
  if (await evaluate<string>(cdp, 'document.activeElement?.id') !== 'workspace-content')
    fail(view, 'keyboard', 'the skip link did not focus the main content')
}

async function checkQueueKeyboard(cdp: Cdp): Promise<void> {
  await evaluate(cdp, 'document.getElementById("queue-tab-scheduled")?.focus()')
  await pressKey(cdp, 'ArrowRight', 39)
  const selected = await evaluate<boolean>(cdp, `document.activeElement?.id === 'queue-tab-drafts'
    && document.activeElement.getAttribute('aria-selected') === 'true'`)
  if (!selected) fail('queue', 'keyboard', 'Right Arrow did not select and focus the Drafts tab')

  const actions = 'summary[aria-label="More post actions"]'
  await waitUntil('The queue draft', () => evaluate<boolean>(cdp, `Boolean(document.querySelector('${actions}')?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `document.querySelector('${actions}').focus()`)
  await pressKey(cdp, 'Enter', 13)
  if (!await evaluate<boolean>(cdp, `document.querySelector('${actions}').parentElement.open`))
    fail('queue', 'keyboard', 'Enter did not open the actions disclosure')
  await pressKey(cdp, 'Tab', 9)
  if (await evaluate<string>(cdp, 'document.activeElement?.textContent?.trim()') !== 'Edit')
    fail('queue', 'keyboard', 'Tab did not reach Edit in the open actions disclosure')
  await pressKey(cdp, 'Escape', 27)
  if (!await evaluate<boolean>(cdp, `document.activeElement?.matches('${actions}') && !document.activeElement.parentElement.open`))
    fail('queue', 'keyboard', 'Escape did not close the disclosure and return focus')

  await evaluate(cdp, 'document.getElementById("queue-search")?.focus()')
  await cdp.send('Input.insertText', { text: 'keyboard smoke test' })
  await pressKey(cdp, 'Tab', 9)
  if (!await evaluate<boolean>(cdp, `document.activeElement?.matches('form[role="search"] button[type="submit"]')`))
    fail('queue', 'keyboard', 'Tab did not reach the search submit button')
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The post search result', () => evaluate<boolean>(cdp, `document.querySelector('#queue-results[aria-label="Matching posts"] article')?.textContent.includes('A draft for the keyboard smoke test')`), 5_000)

  await evaluate(cdp, `document.querySelector('#queue-results ${actions}').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await pressKey(cdp, 'Tab', 9)
  await pressKey(cdp, 'Tab', 9)
  if (await evaluate<string>(cdp, 'document.activeElement?.textContent?.trim()') !== 'Repeat…')
    fail('queue', 'keyboard', 'Tab did not reach Repeat in the search result')
  await pressKey(cdp, 'Tab', 9)
  if (await evaluate<string>(cdp, 'document.activeElement?.textContent?.trim()') !== 'Delete')
    fail('queue', 'keyboard', 'Tab did not reach Delete in the search result')
  await pressKey(cdp, 'Enter', 13)
  const activeDialog = `document.activeElement?.closest('[role=alertdialog]')`
  await waitUntil('The delete confirmation focuses Cancel', () => evaluate<boolean>(cdp, `
    document.activeElement?.textContent === 'Cancel' && ${activeDialog}?.getAttribute('aria-modal') === 'true'
      && document.getElementById(${activeDialog}.getAttribute('aria-labelledby'))?.textContent === 'Delete this post?'`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escaping the confirmation leaves the draft and restores focus', () => evaluate<boolean>(cdp, `
    document.activeElement?.closest('#queue-results article')?.textContent.includes('A draft for the keyboard smoke test')
      && document.activeElement?.textContent.trim() === 'Delete'`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await pressKey(cdp, 'Tab', 9)
  if (!await evaluate<boolean>(cdp, `${activeDialog} && document.activeElement.textContent === 'Delete post'`))
    fail('queue', 'keyboard', 'Tab did not reach the focused delete confirmation')
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The confirmed draft deletion', () => evaluate<boolean>(cdp, `
    !document.querySelector('#queue-results[aria-label="Matching posts"] article')
      && document.querySelector('#stx-toast-container')?.textContent.includes('Post removed from the queue.')`), 5_000)
  await evaluate(cdp, `document.querySelector('#stx-toast-container button[data-stx-toast-action]').click()`)
  await waitUntil('Undo restores the draft to the search results', () => evaluate<boolean>(cdp, `
    document.querySelector('#queue-results[aria-label="Matching posts"] article')?.textContent.includes('A draft for the keyboard smoke test')
      && document.querySelector('#stx-toast-container')?.textContent.includes('Post restored to the queue.')`), 5_000)

  const clearSearch = `document.querySelector('form[role="search"] button[type="button"]')`
  await waitUntil('Clear search is visible', () => evaluate<boolean>(cdp, `Boolean(${clearSearch}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${clearSearch}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Clearing the search restores the tab panel and focuses the empty search field', () => evaluate<boolean>(cdp, `
    document.activeElement?.id === 'queue-search' && document.activeElement.value === ''
      && document.querySelector('#queue-results[role="tabpanel"]')`), 5_000)
}

async function checkNotificationSettings(cdp: Cdp): Promise<void> {
  await auditPage(`${site}/settings`, { cdp })
  const item = "document.querySelector('[data-settings-item=notifications]')"
  await waitUntil('The Notifications pane', () => evaluate<boolean>(cdp, `Boolean(${item}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${item}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const alerts = await evaluate<{ email: boolean, webhook: boolean }>(cdp, `(async () => {
    const response = await fetch('/api/postline/system')
    const payload = await response.json()
    return payload.data.alerts
  })()`)
  await waitUntil('Notification delivery settings reflect the server configuration', () => evaluate<boolean>(cdp, `
    (() => {
      const email = document.getElementById('settings-row-email-alerts-description')
      const webhook = document.getElementById('settings-row-alert-webhook-description')
      return Boolean(email?.getClientRects().length && email.innerText === ${JSON.stringify(alerts.email ? 'On' : 'Off')}
        && webhook?.getClientRects().length && webhook.innerText === ${JSON.stringify(alerts.webhook ? 'Set up' : 'Not set up')})
    })()
  `), 5_000)
  await evaluate(cdp, "document.querySelector('[data-setting=activity-alerts] button').focus()")
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Notification Settings opens Activity', () => evaluate<boolean>(cdp, `
    location.pathname === '/activity'
      && new URL(performance.getEntriesByType('navigation')[0].name).pathname === '/activity'
      && Boolean(document.querySelector('[data-postline-shell] [data-postline-page=activity]'))
  `), 5_000)
}

async function checkActivityAlertFocus(cdp: Cdp): Promise<void> {
  const attention = "document.querySelector('[data-activity-attention]')"
  const mark = `${attention}.querySelector('button')`
  const heading = "document.getElementById('activity-sends-heading')"
  const filter = "document.querySelector('[data-testid=activity-page] [aria-pressed=true]')"
  const fragment = `${attention}.querySelector('[data-stx-defer-fragment="activity-alerts"]')`

  for (const moveFocus of [false, true]) {
    {
      using fixture = new Database(database)
      fixture.query(`INSERT INTO alerts (kind, title, dedupe_key, created_at, updated_at)
        VALUES ('post-failed', 'An unread activity fixture', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`)
        .run(crypto.randomUUID())
    }
    await auditPage(`${site}/activity`, { cdp })
    await waitUntil('Activity displays an unread alert', () => evaluate<boolean>(cdp, `
      Boolean(${mark}?.getClientRects().length) && ${attention}.innerText.includes('An unread activity fixture')
    `), 5_000)
    if (production && !await evaluate<boolean>(cdp, `Boolean(${fragment}?.childElementCount)`))
      throw new Error('Activity did not load its unread alerts through the deferred panel.')
    await evaluate(cdp, `(() => {
      const original = window.fetch.bind(window)
      window.fetch = (target, options) => {
        if (new URL(target instanceof Request ? target.url : target, location.href).pathname !== '/api/postline/alerts/read')
          return original(target, options)
        return new Promise(resolve => { window.finishActivityMark = () => resolve(original(target, options)) })
      }
      ${mark}.focus()
    })()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The Activity read action is busy', () => evaluate<boolean>(cdp, `
      Boolean(window.finishActivityMark) && ${mark}.getAttribute('aria-busy') === 'true'
    `), 5_000)
    if (moveFocus) await evaluate(cdp, `${filter}.focus()`)
    await evaluate(cdp, 'window.finishActivityMark()')
    await waitUntil(moveFocus ? 'Activity respects focus moved to the filter' : 'Activity moves focus to Sends after clearing alerts', () => evaluate<boolean>(cdp, `
      !${attention}.getClientRects().length && document.activeElement === ${moveFocus ? filter : heading}
    `), 5_000)
  }
}

async function checkDesktopUpdateControls(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    let permission = 'notDetermined'
    window.nativeNotificationRequests = 0
    window.craft = {
      window: {},
      capabilities: { nativePlatformControls: false },
      notifications: {
        getPermissionStatus: async () => permission,
        requestPermission: async () => {
          window.nativeNotificationRequests++
          permission = 'authorized'
          return true
        },
      },
    }
    window.postlineUpdateTestActions = []
    const actualFetch = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const request = new Request(input, options)
      if (new URL(request.url).pathname !== '/__desktop/update') return actualFetch(input, options)
      const action = request.method === 'POST' ? (await request.json()).action : null
      window.postlineUpdateTestActions.push(action || 'status')
      return Response.json({
        currentVersion: '0.3.0', selfUpdating: true,
        state: action === 'check' ? 'available' : action === 'install' ? 'installed' : 'idle',
        ...(action ? { version: '0.4.0' } : {}),
      })
    }
  ` })
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    const report = await auditPage(`${site}/settings`, { cdp })
    for (const error of report.errors) fail('settings', 'desktop controls', error)
    for (const request of report.failed) fail('settings', 'desktop controls', request)
    const about = "document.querySelector('[data-settings-item=about]')"
    await waitUntil('The About pane', () => evaluate<boolean>(cdp, `Boolean(${about}?.getClientRects().length)`), 5_000)
    await waitUntil('Settings offers Back to Postline even inside the native desktop runtime', () => evaluate<boolean>(cdp, `(() => {
      const back = document.querySelector('a[data-settings-return]')
      return Boolean(back?.getClientRects().length)
        && back.innerText.trim() === 'Back to Postline'
        && Boolean(back.getAttribute('href')?.startsWith('/'))
    })()`), 5_000)
    if (!await evaluate<boolean>(cdp, 'window.postlineUpdateTestActions.length === 0'))
      throw new Error('Settings checked for updates before opening About.')
    await evaluate(cdp, `${about}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Settings displays the installed desktop version', () => evaluate<boolean>(cdp, `
      (() => {
        const version = document.querySelector('[data-setting="desktop-version"]')
        return Boolean(version?.getClientRects().length && version.innerText.includes('0.3.0'))
      })()
    `), 5_000)
    await evaluate(cdp, `document.querySelector('[data-setting="desktop-version"] button')?.click()`)
    await waitUntil('Settings displays the available desktop update', () => evaluate<boolean>(cdp, `document.querySelector('[data-setting="desktop-install"]')?.innerText.includes('0.4.0')`), 5_000)
    await evaluate(cdp, `document.querySelector('[data-setting="desktop-install"] button')?.click()`)
    await waitUntil('Settings announces the installed update', () => evaluate<boolean>(cdp, `Array.from(document.querySelectorAll('[role="status"]')).some(node => node.textContent.includes('Update installed.'))`), 5_000)

    const item = "document.querySelector('[data-settings-item=notifications]')"
    await waitUntil('Native Notifications pane', () => evaluate<boolean>(cdp, `Boolean(${item}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${item}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const allow = "document.querySelector('[data-setting=macos-notifications] button')"
    const description = "document.getElementById('settings-row-macos-notifications-description')"
    await waitUntil('macOS notification permission is offered without prompting', () => evaluate<boolean>(cdp, `
      Boolean(${allow}?.getClientRects().length)
        && ${allow}.textContent.trim() === 'Allow notifications…'
        && window.nativeNotificationRequests === 0
    `), 5_000)
    await evaluate(cdp, `${allow}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Allow notifications requests permission once and shows the result', () => evaluate<boolean>(cdp, `
      !${allow}?.getClientRects().length && ${description}?.innerText === 'On' && window.nativeNotificationRequests === 1
    `), 5_000)
  }
  catch (error) {
    const details = await evaluate<unknown>(cdp, `({
      requests: window.postlineUpdateTestActions,
      version: document.querySelector('[data-setting="desktop-version"]')?.textContent,
      update: document.querySelector('[data-setting="desktop-install"]')?.textContent,
    })`)
    throw new Error(`${String(error)} (${JSON.stringify(details)})`)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkNetworkComponents(cdp: Cdp): Promise<void> {
  const publishedUrl = 'https://bsky.app/profile/alice.example/post/first'
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const actualFetch = window.fetch.bind(window)
    const postedAt = new Date().toISOString()
    const publishGate = new Promise(resolve => { window.finishPublish = resolve })
    const timelineGate = new Promise(resolve => { window.finishTimelineRefresh = resolve })
    let timelineLoads = 0
    window.timelineFragments = []
    let inboxUnread = 3
    const conversations = [
      { id: 1, provider: 'bluesky', participantName: 'Alice Example', participantHandle: 'alice.example', lastMessageAt: postedAt, lastMessagePreview: 'Hello' },
      { id: 2, provider: 'mastodon', participantName: 'Morgan Example', participantHandle: 'morgan.example', lastMessageAt: postedAt, lastMessagePreview: 'Hello' },
    ]
    const account = { id: 101, provider: 'bluesky', handle: 'alice.example', connected: true, canPublish: true, isDefault: true }
    const instagram = { ...account, id: 102, provider: 'instagram' }
    window.fetch = (input, options) => {
      const request = new Request(input, options)
      const path = new URL(request.url).pathname
      const fragment = request.headers.get('X-STX-Deferred-Fragment')
      if (fragment?.startsWith('timeline-')) window.timelineFragments.push(fragment)
      if (path === '/api/postline/bootstrap') return actualFetch(input, options).then(async response => {
        if (!response.ok) return response
        const payload = await response.json()
        const providers = payload.data.providers.map(provider => {
          if (provider.provider === 'bluesky') return { ...provider, ...account, accounts: [account], characterLimit: 300 }
          if (provider.provider === 'instagram') return { ...provider, ...instagram, accounts: [instagram] }
          return provider
        })
        return Response.json({ ...payload, data: { ...payload.data, providers, unread: { inbox: inboxUnread, listening: 106 } } })
      })
      if (path === '/api/postline/publish') return request.formData().then(async body => {
        window.composerPublish = { text: body.get('text'), providers: body.get('providers'), language: body.get('language') }
        await publishGate
        return Response.json({ ok: true, data: { postId: 1, results: [{ provider: 'bluesky', ok: true, url: ${JSON.stringify(publishedUrl)} }] } })
      })
      if (path === '/api/postline/bluesky/link-preview') return Promise.resolve(Response.json({
        ok: true, data: { url: 'https://example.com/article', title: 'A preview article', description: 'Article summary' },
      }))
      if (path === '/api/postline/inbox') return Promise.resolve(Response.json({ ok: true, data: { conversations } }))
      if (path === '/api/postline/inbox/read') inboxUnread = 2
      if (path === '/api/postline/inbox/thread' || path === '/api/postline/inbox/read') return Promise.resolve(Response.json({ ok: true, data: {} }))
      if (path === '/api/postline/bluesky/timeline') return (++timelineLoads === 1 ? Promise.resolve() : timelineGate).then(() => Response.json({ ok: true, data: {
        connected: true,
        items: [
          { uri: 'post-1', authorHandle: 'alice.example', authorName: 'Alice Example', postedAt, body: 'First post <draft> https://example.com/read?value=one&track=two' },
          { uri: 'post-2', authorHandle: 'morgan.example', authorName: 'Morgan Example', postedAt, body: 'Second post', authorAvatar: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' },
        ],
      } }))
      return actualFetch(input, options)
    }
  ` })
  try {
    await auditPage(`${site}/inbox`, { cdp })
    await waitUntil('Distinct unread badges on Inbox and Listening', () => evaluate<boolean>(cdp, `
      (() => {
        const inbox = document.querySelector('[data-testid="postline-nav"] a[href="/inbox"]')
        const listening = document.querySelector('[data-testid="postline-nav"] a[href="/listening"]')
        return inbox.textContent.includes('3 unread messages') && inbox.querySelector('kbd').textContent.trim() === '7'
          && listening.textContent.includes('106 unread mentions') && listening.textContent.includes('99+')
      })()`), 5_000)
    await waitUntil('The inbox badges for two networks', () => evaluate<boolean>(cdp, `
      ['Bluesky', 'Mastodon'].every(label => {
        const chip = document.querySelector('button span[role="img"][aria-label="' + label + '"]')
        return chip?.textContent === label.charAt(0) && getComputedStyle(chip).backgroundColor !== 'rgba(0, 0, 0, 0)'
      })`), 5_000)
    await evaluate(cdp, `document.querySelector('button span[role="img"][aria-label="Mastodon"]').closest('button').click()`)
    await waitUntil('The selected network badge in the conversation', () => evaluate<boolean>(cdp, `
      document.querySelector('section[aria-label="Conversation"] header [role="img"][aria-label="Mastodon"]')?.textContent === 'M'`), 5_000)
    await waitUntil('The unread count after reading a conversation', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-testid="postline-nav"] a[href="/inbox"]')?.textContent.includes('2 unread messages')`), 5_000)

    await auditPage(`${site}/timeline`, { cdp })
    await waitUntil('Timeline initials and image from their own rows', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-timeline-avatar][aria-label="Alice Example"]')?.textContent.trim() === 'AE'
      && document.querySelector('[data-timeline-avatar][aria-label="Morgan Example"] img')?.naturalWidth === 1`), 5_000)

    await waitUntil('Timeline preserves plain post text and renders the link as a labelled anchor', () => evaluate<boolean>(cdp, `(() => {
      const copy = document.querySelector('[data-timeline-copy]')
      const link = copy?.querySelector('a')
      return copy?.textContent === 'First post <draft> https://example.com/read?value=one&track=two'
        && !copy.querySelector('draft') && link?.href === 'https://example.com/read?value=one&track=two'
        && link.rel.includes('noopener') && getComputedStyle(link).color !== getComputedStyle(copy).color
    })()`), 5_000)

    const refresh = "document.querySelector('[data-timeline-refresh]')"
    await waitUntil('Timeline refresh is ready', () => evaluate<boolean>(cdp, `
      ${refresh}?.innerText.trim() === 'Refresh' && !${refresh}.disabled
        && Boolean(${refresh}.querySelector('.i-hugeicons-refresh')?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${refresh}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Timeline refresh announces its pending request', () => evaluate<boolean>(cdp, `
      ${refresh}.disabled && ${refresh}.getAttribute('aria-busy') === 'true' && ${refresh}.innerText.trim() === 'Refreshing…'`), 5_000)
    await evaluate(cdp, 'window.finishTimelineRefresh()')
    await waitUntil('Timeline refresh is available again when the request finishes', () => evaluate<boolean>(cdp, `
      !${refresh}.disabled && ${refresh}.getAttribute('aria-busy') === 'false' && ${refresh}.innerText.trim() === 'Refresh'`), 5_000)
    if (production && !await evaluate<boolean>(cdp, `window.timelineFragments.slice().sort().join() === 'timeline-blogs-sidebar,timeline-posts'`))
      throw new Error('A populated Timeline should request its posts and sidebar panels once across refreshes.')

    await auditPage(`${site}/composer`, { cdp })
    const target = `document.querySelector('[data-provider-toggle="bluesky:101"]')`
    await waitUntil('The imported Composer connection data', () => evaluate<boolean>(cdp, `Boolean(${target}?.getClientRects().length)`), 5_000)
    const text = '👨‍👩‍👧‍👦'
    await evaluate(cdp, `(() => {
      for (const other of document.querySelectorAll('[data-provider-toggle][aria-pressed=true]')) if (other !== ${target}) other.click()
      if (${target}.getAttribute('aria-pressed') !== 'true') ${target}.click()
      const editor = document.querySelector('[data-bluesky-text]')
      editor.value = ${JSON.stringify(text)}
      editor.dispatchEvent(new Event('input', { bubbles: true }))
      editor.focus()
    })()`)
    await waitUntil('The shared grapheme counter', () => evaluate<boolean>(cdp, "document.querySelector('[data-bluesky-count]').textContent.includes('1 / 300')"), 5_000)
    const language = "document.querySelector('[data-post-language]')"
    await waitUntil('The selected network loads its language choices', () => evaluate<boolean>(cdp, `
      Boolean(${language}?.querySelector('option[value="de"]')?.textContent)`), 5_000)
    await evaluate(cdp, `
      ${language}.value = 'de'
      ${language}.dispatchEvent(new Event('change', { bubbles: true }))`)
    const variantToggle = "document.querySelector('[data-variant-toggle]')"
    const variant = "document.querySelector('[data-variant-input=bluesky]')"
    await evaluate(cdp, `${variantToggle}.click()`)
    const customize = "document.querySelector('[data-variant-row=bluesky][data-variant-action=fork] button[data-variant-edit]')"
    await waitUntil('Bluesky can customize the shared text', () => evaluate<boolean>(cdp, `Boolean(${customize})`), 5_000)
    await evaluate(cdp, `${customize}.click()`)
    await waitUntil('The Bluesky override copies shared text and takes focus', () => evaluate<boolean>(cdp, `
      ${variant}?.value === ${JSON.stringify(text)} && document.activeElement === ${variant}`), 5_000)
    await evaluate(cdp, `${variant}.value = 'a'.repeat(301)
      ${variant}.dispatchEvent(new Event('input', { bubbles: true }))
      ${variant}.setSelectionRange(2, 2)`)
    await cdp.send('Input.insertText', { text: 'Z' })
    await waitUntil('Typing preserves the override caret and updates the network limit', () => evaluate<boolean>(cdp, `
      ${variant}.selectionStart === 3 && ${variant}.value.startsWith('aaZ')
        && ${target}.getAttribute('data-over') === 'true'
        && document.querySelector('[data-bluesky-count]').textContent.includes('too long for Bluesky')
        && document.querySelector('[data-network-preview=bluesky] [data-preview-overflow]')?.textContent === 'Over the limit by 2 characters'
        && document.querySelector('[data-network-preview=bluesky] [data-preview-copy]')?.textContent === 'aaZ' + 'a'.repeat(297) + '…'`), 5_000)
    await evaluate(cdp, "document.querySelector('[data-variant-row=bluesky][data-variant-action=reset] button[data-variant-edit]').click()")
    await waitUntil('Resetting the override restores the shared copy and count', () => evaluate<boolean>(cdp, `
      !${variant} && ${target}.getAttribute('data-over') !== 'true'
        && document.querySelector('[data-bluesky-count]').textContent.includes('1 / 300')`), 5_000)
    await evaluate(cdp, `${variantToggle}.click()`)
    const instagram = "document.querySelector('[data-provider-toggle=\"instagram:102\"]')"
    const linkCard = "document.querySelector('[data-network-preview=bluesky] [data-link-preview]')"
    const editor = "document.querySelector('[data-bluesky-text]')"
    await evaluate(cdp, `${editor}.value = 'Read https://example.com/article'; ${editor}.dispatchEvent(new Event('input', { bubbles: true }))`)
    await waitUntil('Typing a link updates the Bluesky card without a Preview button', () => evaluate<boolean>(cdp, `
      ${linkCard}?.textContent.includes('A preview article') && !document.querySelector('[data-preview-post]')`), 5_000)
    await evaluate(cdp, `(() => {
      ${instagram}.click()
      const bytes = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), char => char.charCodeAt(0))
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([bytes], 'Pasted.gif', { type: 'image/gif' }))
      document.querySelector('[data-bluesky-text]').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })()`)
    await waitUntil('Pasted GIF shows an inline warning specific to Instagram', () => evaluate<boolean>(cdp, `
      !!document.querySelector('[data-image-alt]')
        && document.querySelector('[data-image-warnings]').textContent.includes('Instagram takes JPEG')
        && document.querySelector('[data-network-preview=instagram] [data-preview-copy]')?.textContent === 'Read https://example.com/article'
        && document.querySelector('[data-network-preview=instagram] [data-preview-images] img')?.naturalWidth === 1
        && !${linkCard}
        && document.querySelector('[data-bluesky-publish]').disabled`), 5_000)
    await evaluate(cdp, `${instagram}.click()`)
    await waitUntil('Deselecting Instagram clears its warning without removing the image', () => evaluate<boolean>(cdp, `
      !!document.querySelector('[data-image-alt]')
        && !document.querySelector('[data-image-warnings]').textContent.trim()
        && !document.querySelector('[data-network-preview=instagram]')
        && !document.querySelector('[data-bluesky-publish]').disabled`), 5_000)
    await evaluate(cdp, `document.querySelector('[aria-label="Remove Pasted.gif"]').click()
      ${editor}.value = ${JSON.stringify(text)}
      ${editor}.dispatchEvent(new Event('input', { bubbles: true }))
      ${editor}.focus()`)
    await pressKey(cdp, 'Enter', 13, 4)
    await waitUntil('The imported publish function', () => evaluate<boolean>(cdp, `
      window.composerPublish?.text === ${JSON.stringify(text)} && window.composerPublish.providers === 'bluesky:101'
        && window.composerPublish.language === 'de'`), 5_000)
    await waitUntil('The publish progress notice', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-stx-toast-key=publish]:not([data-stx-toast-exiting]) [data-stx-toast-loading]') !== null`), 5_000)
    await evaluate(cdp, 'window.finishPublish()')
    await waitUntil('The publish success notice replaces progress', () => evaluate<boolean>(cdp, `
      !document.querySelector('[data-stx-toast-key=publish]:not([data-stx-toast-exiting])')
        && document.querySelector('#stx-toast-container [data-stx-toast][role=status]:not([data-stx-toast-exiting])')?.textContent.includes('Your post is live on Bluesky.')`), 5_000)
    const action = "[...document.querySelectorAll('#stx-toast-container [data-stx-toast]:not([data-stx-toast-exiting]) button[data-stx-toast-action]')].find(button => button.textContent === 'Copy link')"
    const link = await evaluate<string>(cdp, `document.querySelector('#stx-toast-container a[data-stx-toast-action][target=_blank]')?.href`)
    if (link !== publishedUrl) fail('composer', 'publish', 'the confirmation link did not open the published post')
    const { targetInfo } = await cdp.send<{ targetInfo: { browserContextId?: string } }>('Target.getTargetInfo')
    await cdp.send('Browser.grantPermissions', {
      origin: site, browserContextId: targetInfo.browserContextId, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    })
    await cdp.send('Page.bringToFront')
    await evaluate(cdp, `${action}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The confirmation’s Copy link action writes the post URL', () => evaluate<boolean>(cdp, `(async () =>
      (await navigator.clipboard.readText()) === ${JSON.stringify(publishedUrl)}
        && document.querySelector('#stx-toast-container').textContent.includes('Link copied to clipboard.'))()`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkWorkspaceBootstrap(cdp: Cdp): Promise<void> {
  const bootstrap = '/api/postline/bootstrap'
  const workspaceRead = /^\/api\/postline\/(bootstrap|providers|accounts|unread|settings\/workspace|(bluesky|twitter|mastodon|linkedin|instagram|threads)\/status)$/
  const requests: string[] = []
  const bootstrapRequests = new Set<string>()
  let completed = 0
  // Observe requests on the Chrome session, where they survive a document swap.
  const stopRequests = cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (request.method !== 'GET') return
    const url = new URL(request.url)
    if (url.origin !== site || !workspaceRead.test(url.pathname)) return
    requests.push(url.pathname)
    if (url.pathname === bootstrap) bootstrapRequests.add(requestId)
  })
  const stopCompleted = cdp.on('Network.loadingFinished', ({ requestId }) => {
    if (bootstrapRequests.delete(requestId)) completed++
  })

  try {
    await auditPage(`${site}/composer`, { cdp })
    const initialDocument = await evaluate<number>(cdp, 'performance.timeOrigin')
    await waitUntil('The shared workspace bootstrap', async () => completed > 0, 5_000)
    for (const view of ['queue', 'campaigns', 'timeline', 'listening', 'composer']) {
      await evaluate(cdp, `window.stx.navigate('/${view}')`)
      await waitUntil(`Client navigation to ${view}`, () => evaluate<boolean>(cdp, `location.pathname === '/${view}' && !!document.querySelector('[data-postline-page="${view}"]')`), 5_000)
      const currentDocument = await evaluate<number>(cdp, 'performance.timeOrigin')
      if (currentDocument !== initialDocument)
        throw new Error(`Workspace navigation to /${view} replaced the document. Recorded workspace requests: ${requests.join(', ') || 'none'}.`)
    }
    if (requests.length !== 1 || requests[0] !== bootstrap)
      fail('workspace', 'bootstrap', `expected one bootstrap request across five views, saw ${requests.join(', ') || 'none'}`)

    const requestCount = requests.length
    const completedCount = completed
    await evaluate(cdp, `(() => {
      const settingsWindow = new BroadcastChannel('postline:workspace')
      settingsWindow.postMessage('changed')
      settingsWindow.close()
    })()`)
    await waitUntil('The bootstrap after a change in another window', async () => completed > completedCount, 5_000)
    const refreshes = requests.slice(requestCount)
    if (refreshes.length !== 1 || refreshes[0] !== bootstrap)
      fail('workspace', 'bootstrap', `expected one bootstrap refresh after a workspace change, saw ${refreshes.join(', ') || 'none'}`)
  }
  finally {
    stopCompleted()
    stopRequests()
  }
}

async function checkWorkspaceRequestErrors(cdp: Cdp): Promise<void> {
  const copy = spanishWorkspace
    ? { workspace: 'No se pudo cargar el espacio de trabajo.', failed: 'No se pudo completar la solicitud.', confirm: 'Confirmar', removed: 'Se quitó la llave de acceso.', aiFailed: 'No se pudo cargar la configuración de IA.' }
    : { workspace: 'Could not load the workspace.', failed: 'That did not work.', confirm: 'Confirm', removed: 'Passkey removed.', aiFailed: 'Could not load the AI settings.' }
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const actualFetch = window.fetch.bind(window)
    let attempts = 0
    const reads = window.settingsPaneReads = []
    const clicks = window.passkeyClicks = []
    document.addEventListener('click', (event) => {
      const button = event.target instanceof Element && event.target.closest('[data-passkey-row] button, [data-security-confirm] button')
      if (button) clicks.push(button.textContent.trim())
    }, true)
    window.fetch = (input, options) => {
      const request = new Request(input, options)
      const path = new URL(request.url).pathname
      if (['/api/auth/passkeys', '/api/auth/two-factor', '/api/postline/system', '/api/postline/settings/ai'].includes(path)) reads.push(path)
      if (path === '/api/postline/settings/ai' && request.method === 'GET') {
        if (reads.filter(read => read === path).length === 1)
          return Promise.resolve(new Response(null, { status: 503 }))
        return new Promise(resolve => {
          window.completeAiRead = () => resolve(Response.json({ ok: true, data: {
            provider: 'openai', model: 'fixture-model', hasKey: false,
            active: { provider: 'openai', model: 'fixture-model', configured: true },
          } }))
        })
      }
      if (path === '/api/postline/bootstrap') {
        window.failedWorkspaceReads = (window.failedWorkspaceReads || 0) + 1
        return Promise.resolve(new Response('Service unavailable', { status: 503 }))
      }
      if (path === '/api/auth/passkeys') return Promise.resolve(Response.json({ passkeys: attempts < 2 ? [{ id: 'fixture', device: 'singleDevice' }] : [] }))
      if (path === '/api/auth/passkeys/fixture' && request.method === 'DELETE') {
        window.passkeyRemovalAttempts = ++attempts
        if (attempts === 1) return Promise.resolve(new Response('Bad gateway', { status: 502 }))
        return Promise.resolve(Response.json({ error: 'The credential was removed in another session.' }, { status: 404 }))
      }
      return actualFetch(input, options)
    }
  ` })
  const workspaceMessage = "document.querySelector('[data-workspace-message]')"
  const securityMessage = "document.querySelector('[data-security-message]')"
  const account = "document.querySelector('[data-settings-item=account]')"
  const notifications = "document.querySelector('[data-settings-item=notifications]')"
  const general = "document.querySelector('[data-settings-item=general]')"
  const remove = "document.querySelector('[data-passkey-row] button')"
  const prompt = "document.querySelector('[data-security-confirm]')"
  const password = `${prompt}.querySelector('input[type=password]')`
  const confirm = `[...${prompt}.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(copy.confirm)})`
  const passkeyState = `({
    attempts: window.passkeyRemovalAttempts ?? 0,
    clicks: window.passkeyClicks,
    focusedElement: document.activeElement?.tagName,
    tone: ${securityMessage}?.getAttribute('data-tone'),
    message: ${securityMessage}?.textContent,
    passkeyVisible: Boolean(${remove}?.getClientRects().length),
    passwordVisible: Boolean(${prompt} && ${password}?.getClientRects().length),
    confirmDisabled: ${prompt} ? (${confirm})?.disabled : undefined,
  })`
  try {
    const report = await auditPage(`${site}/settings`, { cdp })
    await waitUntil('Settings can select the General pane', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-stx-settings]')?.hasAttribute('data-settings-ready')
        && Boolean(${general}?.getClientRects().length)`), 5_000)
    // The first-run walkthrough can leave Channels selected. Exercise the
    // keyboard path to the pane that owns the workspace error message.
    await evaluate(cdp, `${general}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    let workspaceState: { path: string, reads: number, pane?: string, message?: string, tone?: string | null } | undefined
    try {
      await waitUntil('Settings announces the workspace request failure in its own language', async () => {
        workspaceState = await evaluate<NonNullable<typeof workspaceState>>(cdp, `({
          path: location.pathname,
          reads: window.failedWorkspaceReads || 0,
          pane: document.querySelector('[data-settings-item][aria-selected=true]')?.dataset.settingsItem,
          message: ${workspaceMessage}?.textContent,
          tone: ${workspaceMessage}?.getAttribute('data-tone'),
        })`)
        return workspaceState.pane === 'general' && workspaceState.tone === 'error' && workspaceState.message === copy.workspace
      }, 5_000)
    }
    catch (error) {
      throw new Error(`${String(error)}. Settings state: ${JSON.stringify(workspaceState)}. Browser errors: ${JSON.stringify(report.errors)}. Failed requests: ${JSON.stringify(report.failed)}`)
    }
    if (!await evaluate<boolean>(cdp, `document.documentElement.lang === ${JSON.stringify(spanishWorkspace ? 'es' : 'en')}`))
      throw new Error('Settings did not declare the workspace language on its document.')
    if (!await evaluate<boolean>(cdp, 'window.settingsPaneReads.length === 0'))
      throw new Error('Settings loaded Account, Notifications or AI data before opening those panes.')
    await evaluate(cdp, `${account}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The fixture passkey can be removed', () => evaluate<boolean>(cdp, `Boolean(${remove}?.getClientRects().length)`), 5_000)
    if (!await evaluate<boolean>(cdp, `window.settingsPaneReads.join(',') === '/api/auth/passkeys,/api/auth/two-factor'`))
      throw new Error('Opening Account should read its passkey and authenticator data once.')
    try {
      await evaluate(cdp, `${remove}.focus()`)
      await pressKey(cdp, 'Enter', 13)
      await waitUntil('Passkey removal asks for the password', () => evaluate<boolean>(cdp, `Boolean(${password}?.getClientRects().length)`), 5_000)
      await evaluate(cdp, `${password}.focus()`)
      await cdp.send('Input.insertText', { text: 'fixture-password' })
      await waitUntil('The passkey confirmation is ready', () => evaluate<boolean>(cdp, `(${confirm})?.disabled === false`), 5_000)
      await evaluate(cdp, `(${confirm}).focus()`)
      await pressKey(cdp, 'Enter', 13)
      await waitUntil('A failed passkey removal explains the request failure and can be retried', () => evaluate<boolean>(cdp, `
        ${securityMessage}?.getAttribute('data-tone') === 'error' && ${securityMessage}.textContent === ${JSON.stringify(copy.failed)}
          && Boolean(${remove}) && (${confirm})?.disabled === false`), 5_000)
    }
    catch (error) {
      const observed = await evaluate(cdp, passkeyState)
      throw new Error(`${String(error)}. Passkey removal state: ${JSON.stringify(observed)}`)
    }
    await evaluate(cdp, `(${confirm}).focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('An already removed passkey is cleared from Settings', () => evaluate<boolean>(cdp, `
      ${securityMessage}?.getAttribute('data-tone') === 'success' && ${securityMessage}.textContent === ${JSON.stringify(copy.removed)}
        && !${remove} && !${prompt}.getClientRects().length`), 5_000)
    await evaluate(cdp, `${notifications}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Notifications reads delivery settings on first visit', () => evaluate<boolean>(cdp, `
      window.settingsPaneReads.filter(path => path === '/api/postline/system').length === 1`), 5_000)
    await evaluate(cdp, "document.querySelector('[data-settings-item=ai]').focus()")
    await pressKey(cdp, 'Enter', 13)
    const aiSave = "document.querySelector('button[data-ai-save]')"
    const aiRetry = "document.querySelector('button[data-ai-load-retry]')"
    await waitUntil('AI settings announces the first read failure and holds Save', () => evaluate<boolean>(cdp, `
      ${aiSave}?.disabled && Boolean(${aiRetry}?.getClientRects().length)
        && document.querySelector('[data-ai-message]')?.textContent === ${JSON.stringify(copy.aiFailed)}`), 5_000)
    await evaluate(cdp, `${aiRetry}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Retry reads the AI settings while Save remains disabled', () => evaluate<boolean>(cdp, `
      typeof window.completeAiRead === 'function' && ${aiSave}.disabled`), 5_000)
    await evaluate(cdp, 'window.completeAiRead()')
    await waitUntil('The loaded AI settings enable Save', () => evaluate<boolean>(cdp, `
      !${aiSave}.disabled && document.querySelector('[data-ai-active]')?.textContent === 'OpenAI, fixture-model'`), 5_000)
    await evaluate(cdp, `${general}.click()`)
    await waitUntil('General closes the AI pane', () => evaluate<boolean>(cdp, `
      ${general}.getAttribute('aria-selected') === 'true' && !${aiSave}.getClientRects().length`), 5_000)
    await evaluate(cdp, "document.querySelector('[data-settings-item=ai]').click()")
    await waitUntil('Opening AI again reuses the loaded settings', () => evaluate<boolean>(cdp, `
      Boolean(${aiSave}.getClientRects().length) && !${aiSave}.disabled
        && window.settingsPaneReads.filter(path => path === '/api/postline/settings/ai').length === 2`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
    await evaluate(cdp, `${general}?.click()`)
  }
}

async function checkLocalComposerDraft(cdp: Cdp): Promise<void> {
  await auditPage(`${site}/queue`, { cdp })
  const draftKey = 'postline:composer-draft:v1'
  const original = [
    'A **local draft** from before the format switch. Literal <sample> and &lt;example&gt;.',
    '- [Guide](/docs/first-run?from=blog&tab=setup)\n- `code`',
    '~~~text\n<example> &amp;\n~~~',
  ].join('\n\n')
  const addition = ' Updated on reopen.'
  const saveDraft = spanishWorkspace ? 'Guardar borrador' : 'Save draft'
  const editor = "document.querySelector('[data-bluesky-text]')"
  const richEditor = "document.querySelector('[data-richtext-host] [contenteditable=true]')"
  const formatted = `${richEditor}?.querySelector('strong')?.textContent === 'local draft'
    && ${richEditor}?.querySelector('p')?.textContent.includes('Literal <sample> and <example>.')
    && ${richEditor}?.querySelector('ul a')?.getAttribute('href') === '/docs/first-run?from=blog&tab=setup'
    && ${richEditor}?.querySelector('ul code')?.textContent === 'code'
    && ${richEditor}?.querySelector('pre code')?.textContent.trimEnd() === '<example> &amp;'`
  await evaluate(cdp, `localStorage.setItem('${draftKey}', JSON.stringify({
    activeIndex: 0, mode: 'draft', posts: [{ text: ${JSON.stringify(original)} }], version: 1,
  }))`)
  try {
    await auditPage(`${site}/composer`, { cdp })
    await waitUntil('Legacy local draft text and intent are restored', () => evaluate<boolean>(cdp, `
      ${editor}?.value === ${JSON.stringify(original)}
        && document.querySelector('[data-bluesky-publish-label]').textContent === ${JSON.stringify(saveDraft)}`), 5_000)
    await waitUntil('The long-form editor restores bold, links, lists and code', () => evaluate<boolean>(cdp, formatted), 5_000)
    await evaluate(cdp, `(() => {
      const editor = ${richEditor}
      editor.focus()
      const range = new Range()
      range.selectNodeContents(editor.querySelector('p'))
      range.collapse(false)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })()`)
    await cdp.send('Input.insertText', { text: addition })
    await waitUntil('Edited local draft is saved in the current format', () => evaluate<boolean>(cdp, `(() => {
      const draft = JSON.parse(localStorage.getItem('${draftKey}') || '{}')
      const saved = draft.posts?.[0]?.text || ''
      return saved.includes('**local draft**') && saved.includes(${JSON.stringify(addition)})
        && saved.includes('[Guide](/docs/first-run?from=blog&tab=setup)') && draft.mode === 'single' && draft.action === 'draft'
    })()`), 5_000)
    await auditPage(`${site}/composer`, { cdp })
    await waitUntil('Updated draft keeps its formatting after reload', () => evaluate<boolean>(cdp, `
      ${formatted} && ${richEditor}.querySelector('p').textContent.includes(${JSON.stringify(addition.trim())})`), 5_000)
  }
  finally {
    await auditPage(`${site}/queue`, { cdp })
    await evaluate(cdp, `localStorage.removeItem('${draftKey}')`)
  }
}

async function checkBrowserShare(cdp: Cdp): Promise<void> {
  const shared = 'https://example.invalid/article?q=red+blue#section'
  const draft = 'A draft written before sharing.'
  const draftKey = 'postline:composer-draft:v1'
  const share = `document.querySelector('[data-stx-toast-key="browser-share"]:not([data-stx-toast-exiting])')`
  const editor = `document.querySelector('[data-bluesky-text]')`
  const path = shareComposerPath(shared)
  const signInHint = spanishWorkspace ? 'añadir el enlace compartido' : 'add the shared link'
  const shareTitle = spanishWorkspace ? 'Enlace compartido desde el navegador' : 'Shared browser link'
  const addLink = spanishWorkspace ? 'Añadir enlace a la publicación' : 'Add link to post'

  await auditPage(`${site}/queue`, { cdp })
  await evaluate(cdp, `localStorage.setItem(${JSON.stringify(draftKey)}, JSON.stringify({
    activeIndex: 0, mode: 'single', action: 'draft', posts: [{ text: ${JSON.stringify(draft)} }],
  }))`)
  try {
    await cdp.send('Network.clearBrowserCookies')
    await auditPage(`${site}${path}`, { cdp })
    await waitUntil('Browser share carries the private fragment into sign-in', () => evaluate<boolean>(cdp, `
      location.pathname === '/login' && location.hash === ${JSON.stringify(new URL(path, site).hash)}
        && document.querySelector('[data-testid=login-page]')?.textContent.includes(${JSON.stringify(signInHint)})`), 5000)
    await evaluate(cdp, `document.querySelector('[name=email]').focus()`)
    await cdp.send('Input.insertText', { text: 'check@postline.test' })
    await evaluate(cdp, `document.querySelector('[name=password]').focus()`)
    await cdp.send('Input.insertText', { text: 'browser-check-password' })
    await pressKey(cdp, 'Enter', 13)

    await waitUntil('Signing in offers the link and preserves the existing draft', () => evaluate<boolean>(cdp, `
      location.pathname === '/composer' && Boolean(${share}?.getClientRects().length)
        && ${share}.textContent.includes(${JSON.stringify(shared)})
        && ${share}.textContent.includes(${JSON.stringify(shareTitle)})
        && ${share}.querySelector('[data-stx-toast-action]')?.textContent === ${JSON.stringify(addLink)}
        && ${editor}?.value === ${JSON.stringify(draft)}`), 10000)
    await evaluate(cdp, `${share}.querySelector('[data-stx-toast-action]').focus()`)
    await pressKey(cdp, 'Enter', 13)
    const combined = `${draft}\n\n${shared}`
    await waitUntil('Adding the link appends it once and clears the handoff', () => evaluate<boolean>(cdp, `
      location.hash === '' && !${share}?.getClientRects().length && ${editor}?.value === ${JSON.stringify(combined)}`), 5000)

    await auditPage(`${site}${path}`, { cdp })
    await waitUntil('A signed-in workspace can also review the link', () => evaluate<boolean>(cdp, `
      Boolean(${share}?.getClientRects().length) && ${editor}?.value === ${JSON.stringify(combined)}`), 5000)
    await evaluate(cdp, `${share}.querySelector('[aria-label="Dismiss notification"]').click()`)
    await waitUntil('Dismissing a share keeps the draft as it was', () => evaluate<boolean>(cdp, `
      location.hash === '' && !${share}?.getClientRects().length && ${editor}?.value === ${JSON.stringify(combined)}`), 5000)
  }
  finally {
    await auditPage(`${site}/queue`, { cdp })
    await evaluate(cdp, `localStorage.removeItem(${JSON.stringify(draftKey)})`)
  }
}

async function checkComposerPreferences(cdp: Cdp): Promise<void> {
  const editor = `document.querySelector('[data-bluesky-text]')`
  const tab = `document.querySelector('[data-settings-item=composer]')`
  const format = `document.querySelector('[data-setting=default-mode] select')`
  const autosave = `document.querySelector('[data-setting=auto-save] button[role=switch]')`
  const thread = `document.querySelector('[data-stx-segmented-control][aria-label="Post format"] [aria-label=Thread]')`
  const editorRequested = `performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname.includes('/richtext-editor'))`
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const send = window.fetch.bind(window)
      window.fetch = async (input, options) => {
        const res = await send(input, options)
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin)
        if (url.pathname === '/api/postline/bootstrap' && res.ok) {
          const payload = await res.clone().json().catch(() => null)
          if (payload?.data && Array.isArray(payload.data.providers)) {
            payload.data.providers = payload.data.providers.map(item => item.provider === 'bluesky'
              ? { ...item, connected: true, canPublish: true, handle: 'fixture.bsky.social' }
              : item)
            const accounts = Array.isArray(payload.data.accounts) ? payload.data.accounts : []
            if (!accounts.some(a => a.provider === 'bluesky')) {
              payload.data.accounts = [...accounts, { id: 9001, provider: 'bluesky', handle: 'fixture.bsky.social', displayName: 'Fixture', connected: true, isDefault: true, authStatus: 'connected' }]
            }
            return new Response(JSON.stringify(payload), { status: res.status, headers: { 'content-type': 'application/json' } })
          }
        }
        return res
      }
    })()`,
  })
  try {
    await auditPage(`${site}/settings`, { cdp })
    await evaluate(cdp, `localStorage.removeItem('postline:composer-draft:v1'); ${tab}.click()`)
    await waitUntil('Settings exposes the Composer format and autosave controls', () => evaluate<boolean>(cdp, `
      ${format}?.getClientRects().length > 0 && ${format}.value === 'single'
        && ${autosave}?.getAttribute('aria-checked') === 'true'
        && document.getElementById(${format}.getAttribute('aria-labelledby'))?.textContent === 'Default mode'
        && document.getElementById(${autosave}.getAttribute('aria-labelledby'))?.textContent === 'Auto-save drafts'`), 5_000)
    await evaluate(cdp, `
      ${format}.value = 'thread'
      ${format}.dispatchEvent(new Event('change', { bubbles: true }))
      ${autosave}.focus()
    `)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Settings disables local draft autosave', () => evaluate<boolean>(cdp, `
      ${autosave}.getAttribute('aria-checked') === 'false'`), 5_000)

    await auditPage(`${site}/composer`, { cdp })
    await waitUntil('A new Composer opens in the default Thread format', () => evaluate<boolean>(cdp, `
      ${thread}?.getAttribute('aria-pressed') === 'true' && Boolean(${editor})`), 5_000)
    await evaluate(cdp, `${editor}.focus()`)
    await cdp.send('Input.insertText', { text: 'A draft with autosave disabled' })
    await waitUntil('Composer receives the text', () => evaluate<boolean>(cdp, `
      ${editor}.value === 'A draft with autosave disabled'`), 5_000)
    await auditPage(`${site}/composer`, { cdp })
    await waitUntil('A fresh Composer opens without an autosaved draft', () => evaluate<boolean>(cdp, `
      ${thread}?.getAttribute('aria-pressed') === 'true' && ${editor}?.value === ''`), 5_000)
    if (await evaluate<boolean>(cdp, editorRequested)) fail('composer', 'Thread', 'downloaded the Blog editor before it was needed')
    if (production && await evaluate<boolean>(cdp, "Boolean(document.querySelector('[data-icon=bold]'))"))
      fail('composer', 'Thread', 'rendered the Blog toolbar markup before it was needed')
    await evaluate(cdp, `(() => {
      for (const chip of document.querySelectorAll('[data-provider-toggle][aria-pressed=true]'))
        if (chip.getAttribute('data-provider-toggle') !== 'blog') chip.click()
      const blog = document.querySelector('[data-provider-toggle=blog]')
      if (blog.getAttribute('aria-pressed') !== 'true') blog.click()
    })()`)
    await waitUntil('Switching to Blog-only hides Thread controls and loads the long-form editor', () => evaluate<boolean>(cdp, `
      ${editorRequested} && Boolean(document.querySelector('[data-richtext-host] [contenteditable=true]'))
        && Boolean(document.querySelector('[data-richtext-toolbar] [data-action="bold"] [data-icon="bold"]'))
        && !document.querySelector('[data-stx-segmented-control][aria-label="Post format"]')?.getClientRects().length
        && !document.querySelector('[data-add-post]')?.getClientRects().length`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
    await auditPage(`${site}/settings`, { cdp })
    await evaluate(cdp, `
      localStorage.removeItem('postline:composer-format')
      localStorage.removeItem('postline:composer-autosave')
      localStorage.removeItem('postline:composer-draft:v1')
    `)
  }
}

async function checkSavedComposerText(cdp: Cdp): Promise<void> {
  const trigger = "document.querySelector('button[data-composer-saved-text]')"
  const library = "document.querySelector('[data-saved-text-library]')"
  const field = (name: string) => `${library}.querySelector('[name=${name}]')`
  const select = `${library}.querySelector('[data-saved-text-select]')`
  const editor = "document.querySelector('[data-bluesky-text]')"
  const button = (name: string) => `${library}.querySelector('button[data-saved-text-${name}]')`
  const cancelEdit = `${library}.querySelector('[data-saved-text-form] button[type=button]')`
  const save = `${library}.querySelector('[data-saved-text-form] button[type=submit]')`
  const cancelDelete = button('cancel-delete')
  const click = async (name: string) => {
    await evaluate(cdp, `${button(name)}.focus()`)
    await pressKey(cdp, 'Enter', 13)
  }
  const title = spanishWorkspace ? 'Textos guardados' : 'Saved text'
  const deleteLabel = spanishWorkspace ? 'Eliminar…' : 'Delete…'
  const label = spanishWorkspace ? 'Build tags · Conjunto de etiquetas' : 'Build tags · Hashtag set'
  const invalidTags = spanishWorkspace
    ? 'Separa las etiquetas con espacios o comas. Usa letras, números y guiones bajos.'
    : 'Separate hashtags with spaces or commas. Use letters, numbers, and underscores.'
  const confirmation = spanishWorkspace
    ? '¿Eliminar «Build tags» de los textos guardados?'
    : 'Delete “Build tags” from saved text?'
  const fill = (name: string, value: string) => evaluate(cdp, `(() => {
    const field = ${field(name)}
    field.value = ${JSON.stringify(value)}
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  const submit = async () => {
    await evaluate(cdp, `${save}.focus()`)
    await pressKey(cdp, 'Enter', 13)
  }

  await auditPage(`${site}/composer`, { cdp })
  if (production && await evaluate<boolean>(cdp, `Boolean(${library})`))
    fail('composer', 'saved text', 'the library was present before it opened')
  await evaluate(cdp, `${trigger}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The saved Composer text dialog opens in the workspace language', () => evaluate<boolean>(cdp, `
    ${library}?.open && !${button('new')}.disabled
      && ${trigger}.textContent.trim() === ${JSON.stringify(title)}
      && document.getElementById(${library}.getAttribute('aria-labelledby'))?.textContent.trim() === ${JSON.stringify(title)}
  `), 5_000)
  await click('new')
  await waitUntil('Creating saved text focuses its name', () => evaluate<boolean>(cdp, `document.activeElement === ${field('name')}`), 5_000)
  await checkAccessibleControls(cdp, 'composer saved text editor')
  await evaluate(cdp, `${cancelEdit}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Canceling a new saved item returns focus to New', () => evaluate<boolean>(cdp, `document.activeElement === ${button('new')}`), 5_000)
  await click('new')
  await waitUntil('Reopening the new item focuses its name', () => evaluate<boolean>(cdp, `document.activeElement === ${field('name')}`), 5_000)
  await fill('kind', 'hashtags')
  await fill('name', 'Build tags')
  await fill('body', '#Invalid-tag')
  await submit()
  await waitUntil('Saved text shows the server validation in the workspace language', () => evaluate<boolean>(cdp, `
    ${library}.querySelector('[role=alert]').innerText === ${JSON.stringify(invalidTags)}
      && document.activeElement === ${save}
  `), 5_000)
  await fill('body', '#Postline, OpenSource')
  await submit()
  await waitUntil('The saved hashtag set is selected', () => evaluate<boolean>(cdp, `
    ${select}.selectedOptions[0]?.textContent === ${JSON.stringify(label)}
      && ${library}.textContent.includes('#Postline #OpenSource') && !${button('insert')}.disabled
      && document.activeElement === ${select}`), 5_000)
  await checkAccessibleControls(cdp, 'composer saved text library')
  await click('edit')
  await waitUntil('Editing the saved item focuses its current name', () => evaluate<boolean>(cdp, `
    document.activeElement === ${field('name')} && ${field('name')}.value === 'Build tags'`), 5_000)
  await evaluate(cdp, `${cancelEdit}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Canceling an edit returns focus to Edit', () => evaluate<boolean>(cdp, `document.activeElement === ${button('edit')}`), 5_000)

  await auditPage(`${site}/composer`, { cdp })
  await evaluate(cdp, `${editor}.value = 'Update copy'; ${editor}.dispatchEvent(new Event('input', { bubbles: true }))`)
  await evaluate(cdp, `${trigger}.click()`)
  await waitUntil('Saved text is available after a reload', () => evaluate<boolean>(cdp, `${library}?.open && ${select}.selectedOptions[0]?.textContent === ${JSON.stringify(label)}`), 5_000)
  await click('insert')
  await waitUntil('Inserting saved text returns focus to the post', () => evaluate<boolean>(cdp, `
    !${library}.open && ${editor}.value === 'Update copy\\n#Postline #OpenSource'
      && (document.activeElement === ${editor} || Boolean(document.activeElement?.closest('[data-richtext-host]')))`), 5_000)

  await evaluate(cdp, `${trigger}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The saved text can be removed independently', () => evaluate<boolean>(cdp, `
    !${button('delete')}.disabled && ${button('delete')}.textContent.trim() === ${JSON.stringify(deleteLabel)}
  `), 5_000)
  await click('delete')
  await waitUntil('The delete confirmation focuses Cancel and describes the saved item', () => evaluate<boolean>(cdp, `
    document.activeElement === ${cancelDelete}
      && document.getElementById(${cancelDelete}.getAttribute('aria-describedby'))?.innerText === ${JSON.stringify(confirmation)}
  `), 5_000)
  const tree = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
  const cancel = spanishWorkspace ? 'Cancelar' : 'Cancel'
  if (!tree.nodes.some(node => !node.ignored && node.role?.value === 'button' && node.name?.value === cancel && node.description?.value === confirmation))
    fail('composer', 'saved text', 'the delete confirmation is missing from the accessibility tree')
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Canceling deletion returns focus to Delete', () => evaluate<boolean>(cdp, `document.activeElement === ${button('delete')}`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Reopening the delete confirmation focuses Cancel', () => evaluate<boolean>(cdp, `document.activeElement === ${cancelDelete}`), 5_000)
  await click('confirm-delete')
  await waitUntil('Deleting saved text preserves the post copy', () => evaluate<boolean>(cdp, `
    !${select}.options.length && ${editor}.value.endsWith('#Postline #OpenSource')
      && document.activeElement === ${button('new')}`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Closing Saved text returns focus to its opener', () => evaluate<boolean>(cdp, `!${library}.open && document.activeElement === ${trigger}`), 5_000)
  await evaluate(cdp, `localStorage.removeItem('postline:composer-draft:v1')`)
}

async function checkFirstComments(cdp: Cdp): Promise<void> {
  const subject = 'First comment browser fixture'
  const body = 'Add the reading list after this post goes live.'
  const fixture = new Database(database)
  const identity = fixture.query(`
    INSERT INTO social_identities (uuid, provider, handle, external_id, auth_status, access_token)
    VALUES (?, 'linkedin', 'Comment fixture', 'urn:li:organization:8542', 'connected', 'browser-fixture-token')
    RETURNING id
  `).get(crypto.randomUUID()) as { id: number }
  const provider = `document.querySelector('[data-provider-toggle="linkedin:${identity.id}"]')`
  const details = "document.querySelector('[data-first-comments]')"
  const field = `${details}.querySelector('textarea')`
  const draft = "JSON.parse(localStorage.getItem('postline:composer-draft:v1') || '{}')"
  const openComments = async () => {
    const summary = `${details}.querySelector('summary')`
    await waitUntil('The first-comment disclosure is available', () => evaluate<boolean>(cdp, `Boolean(${summary}?.getClientRects().length)`), 5_000)
    if (production && !await evaluate<boolean>(cdp, `!${field} && ${details}.querySelector('[data-stx-fragment="request:composer-first-comments"]')?.childNodes.length === 0`))
      fail('composer', 'first comments', 'the closed disclosure loaded its fields')
    await evaluate(cdp, `${summary}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Opening First comments loads its fields and keeps focus on the disclosure', () => evaluate<boolean>(cdp, `
      Boolean(${field}?.getClientRects().length) && document.activeElement === ${summary}
    `), 5_000)
  }
  let fixturePost = 0
  try {
    await auditPage(`${site}/composer`, { cdp })
    await waitUntil('Composer offers the connected LinkedIn Page', () => evaluate<boolean>(cdp, `Boolean(${provider})`), 5_000)
    if (!await evaluate<boolean>(cdp, `${provider}.getAttribute('aria-pressed') === 'true'`))
      await evaluate(cdp, `${provider}.click()`)
    await openComments()
    await checkAccessibleControls(cdp, 'composer (first comments)')
    await evaluate(cdp, `${field}.focus()`)
    await cdp.send('Input.insertText', { text: body })
    await waitUntil('The local draft preserves a comment', () => evaluate<boolean>(cdp, `${draft}.firstComments?.linkedin === ${JSON.stringify(body)}`), 5_000)

    await auditPage(`${site}/composer`, { cdp })
    await openComments()
    await waitUntil('Composer reloads the first comment', () => evaluate<boolean>(cdp, `${field}?.value === ${JSON.stringify(body)}`), 5_000)
    const created = await evaluate<{ data?: { postId: number } }>(cdp, `fetch('/api/postline/queue', {
      method: 'POST', body: new URLSearchParams({
        text: ${JSON.stringify(subject)}, providers: 'linkedin:${identity.id}', linkedin_first_comment: ${JSON.stringify(body)},
      }),
    }).then(response => response.json())`)
    fixturePost = created.data?.postId || 0
    if (!fixturePost) throw new Error('Could not save the first-comment draft.')
    await auditPage(`${site}/composer?edit=${fixturePost}`, { cdp })
    await openComments()
    await waitUntil('Editing a queued draft restores its comment', () => evaluate<boolean>(cdp, `${field}?.value === ${JSON.stringify(body)}`), 5_000)

    fixture.query("UPDATE posts SET status = 'published', published_at = CURRENT_TIMESTAMP WHERE id = ?").run(fixturePost)
    fixture.query(`
      UPDATE post_targets SET status = 'published', social_identity_id = NULL, remote_uri = 'urn:li:share:988',
        remote_url = 'https://www.linkedin.com/feed/update/urn:li:share:988/',
        first_comment_body = ?, first_comment_status = 'failed', first_comment_error = 'Comment permission was refused.'
      WHERE post_id = ?
    `).run(body, fixturePost)
    await auditPage(`${site}/queue`, { cdp })
    await evaluate(cdp, `
      [...document.querySelectorAll('[aria-label="Queue view"] button')].find(button => button.textContent.trim() === 'List').click()
      document.getElementById('queue-tab-attention').click()
    `)
    const row = `[...document.querySelectorAll('#queue-results article')].find(row => row.textContent.includes(${JSON.stringify(subject)}))`
    const retry = `(${row})?.querySelector('button')`
    await waitUntil('Queue shows a failed comment on the published post', () => evaluate<boolean>(cdp, `
      (${row})?.textContent.includes('Comment permission was refused.')
        && (${row})?.textContent.includes('Published')
        && ${retry}?.getClientRects().length > 0
        && ${retry}.textContent.trim() === 'Retry first comment'
        && !(${row})?.innerText.includes('Retry failed networks')`), 5_000)
    await evaluate(cdp, `(() => {
      const send = window.fetch.bind(window)
      window.heldCommentRequests = 0
      window.fetch = async (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href)
        if (url.pathname === '/api/postline/queue/first-comment/retry') {
          window.heldCommentRequests++
          await new Promise(resolve => { window.releaseCommentRetry = resolve })
          window.fetch = send
        }
        return send(input, options)
      }
    })()`)
    await evaluate(cdp, `${retry}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The Queue retry exposes its pending state and keeps its name', () => evaluate<boolean>(cdp, `
      Boolean(window.releaseCommentRetry) && ${retry}?.disabled && ${retry}.getAttribute('aria-busy') === 'true'
        && ${retry}.textContent.trim() === 'Retry first comment'
        && ${retry}.querySelector('[aria-hidden=true]')?.getClientRects().length > 0
    `), 5_000)
    await evaluate(cdp, `${retry}.click()`)
    if (await evaluate<number>(cdp, 'window.heldCommentRequests') !== 1)
      throw new Error('Pressing the pending retry started a second request.')
    await evaluate(cdp, 'window.releaseCommentRetry()')
    await waitUntil('First comment retry requests the original publishing account', () => evaluate<boolean>(cdp, `
      (${row})?.textContent.includes('The published post or its account could not be found.')
        && ${retry}?.disabled === false && ${retry}.getAttribute('aria-busy') === 'false'`), 5_000)
  }
  finally {
    if (fixturePost) {
      fixture.query('DELETE FROM post_targets WHERE post_id = ?').run(fixturePost)
      fixture.query('DELETE FROM posts WHERE id = ?').run(fixturePost)
    }
    fixture.query('DELETE FROM social_identities WHERE id = ?').run(identity.id)
    fixture.close()
    await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
  }
}

async function checkComposerThreadDraft(cdp: Cdp): Promise<void> {
  const fixture = new Database(database)
  let threadIdentityId: number | null = null
  try {
    const row = fixture.query(`INSERT INTO social_identities
      (uuid, provider, handle, external_id, auth_status, access_token)
      VALUES (?, 'bluesky', 'thread-test.example', 'did:plc:thread-test', 'connected', 'fixture-token')
      RETURNING id`).get(crypto.randomUUID()) as { id: number }
    threadIdentityId = Number(row.id)
  }
  finally {
    fixture.close()
  }
  try {
  await auditPage(`${site}/composer`, { cdp })
  const blog = "document.querySelector('[data-provider-toggle=blog]')"
  const format = "document.querySelector('[data-stx-segmented-control] button[aria-label=Thread]')"
  const editors = "document.querySelectorAll('[data-bluesky-text]')"
  const segments = ['Keyboard thread draft opening\n\nAn **emphasized** note.', 'Keyboard thread draft conclusion']
  await waitUntil('The Blog is available in the composer', () => evaluate<boolean>(cdp, `Boolean(${blog}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `(() => {
    for (const chip of document.querySelectorAll('[data-provider-toggle][aria-pressed=true]'))
      if (chip !== ${blog}) chip.click()
    if (${blog}.getAttribute('aria-pressed') !== 'true') ${blog}.click()
  })()`)
  const rich = "document.querySelector('[data-richtext-host] [contenteditable=true]')"
  await waitUntil('The Blog editor is named and multiline and hides Thread controls when Blog-only', () => evaluate<boolean>(cdp, `
    ${rich}?.matches('[role=textbox][aria-multiline=true][aria-label="Post body 1"]')
      && !document.querySelector('[data-stx-segmented-control][aria-label="Post format"]')?.getClientRects().length
      && !document.querySelector('[data-add-post]')?.getClientRects().length`), 5_000)
  await checkAccessibleControls(cdp, 'composer (Blog)')
  await waitUntil('The Blog editor shows its formatting toolbar before anything is selected', () => evaluate<boolean>(cdp, `(() => {
    const bar = document.querySelector('[data-richtext-toolbar].wysiwyg-toolbar')
    const buttons = [...(bar?.querySelectorAll('[data-action]') ?? [])]
    const drawn = icon => {
      const style = icon && getComputedStyle(icon)
      return Boolean(style) && icon.getBoundingClientRect().width === 16
        && [style.maskImage, style.webkitMaskImage, style.backgroundImage].some(value => value && value !== 'none')
    }
    return bar?.getClientRects().length > 0 && bar.getAttribute('aria-label') === 'Formatting'
      && buttons.map(button => button.getAttribute('aria-label')).join() === 'Bold,Italic,Link,Heading,Subheading,Quote,Bulleted list,Numbered list'
      && buttons.every(button => drawn(button.querySelector('[data-icon]')))
      && Boolean(bar.querySelector('[data-fontfamily-select]')?.getClientRects().length)
      && Boolean(bar.querySelector('[data-fontsize-select]')?.getClientRects().length)
      && bar.querySelector('.wysiwyg-popover')?.getClientRects().length === 0
      && parseFloat(getComputedStyle(document.querySelector('[data-composer-posts]')).maxHeight) > 288
  })()`), 5_000)
  // Real mouse clicks: the toolbar keeps the editor's selection through them, a synthetic click() does not.
  // The toolbar ignores a click within 100ms of the one before, so each waits as a person would.
  const clickToolbar = async (action: string): Promise<void> => {
    await Bun.sleep(150)
    const at = await evaluate<{ x: number, y: number }>(cdp, `(() => {
      const box = document.querySelector('[data-richtext-toolbar] [data-action="${action}"]').getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    })()`)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'] as const)
      await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 })
  }
  const selectBlock = (index: number) => evaluate(cdp, `(() => {
    ${rich}.focus()
    const range = new Range()
    range.selectNodeContents(${rich}.children[${index}])
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })()`)
  const blogText = "document.querySelector('[data-richtext-host]').closest('[data-composer-post]').querySelector('[data-bluesky-text]')"
  // security-ignore: code/inner-html Static two-paragraph fixture evaluated inside the browser test harness.
  await evaluate(cdp, `${rich}.innerHTML = '<p>Heading line</p><p>List line</p>'; ${rich}.dispatchEvent(new Event('input', { bubbles: true }))`)
  await selectBlock(0)
  await clickToolbar('h2')
  await waitUntil('The Heading button turns the line into a heading', () => evaluate<boolean>(cdp, `
    ${rich}.firstElementChild?.tagName === 'H2' && ${blogText}.value.startsWith('## Heading line')`), 5_000)
  await selectBlock(1)
  await clickToolbar('bulletList')
  await waitUntil('The list button makes a list that is not inside a paragraph', () => evaluate<boolean>(cdp, `
    Boolean(${rich}.querySelector(':scope > ul > li')) && !${rich}.querySelector('p > ul, p > ol')
      && ${blogText}.value.includes('- List line')`), 5_000)
  await selectBlock(0)
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'u', code: 'KeyU', windowsVirtualKeyCode: 85, modifiers: 4 })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'u', code: 'KeyU', windowsVirtualKeyCode: 85, modifiers: 4 })
  await Bun.sleep(200)
  if (await evaluate<boolean>(cdp, `Boolean(${rich}.querySelector('u'))`))
    fail('composer', 'Blog editor', 'Cmd+U added an underline, which Markdown cannot keep')
  await evaluate(cdp, `${rich}.replaceChildren(); ${rich}.dispatchEvent(new Event('input', { bubbles: true }))`)
  await clickToolbar('bold')
  await waitUntil('Bold toggles on and lights up visibly in an empty Blog editor', () => evaluate<boolean>(cdp, `(() => {
    const btn = document.querySelector('[data-richtext-toolbar] [data-action="bold"]')
    const idle = document.querySelector('[data-richtext-toolbar] [data-action="h2"]')
    const bg = btn ? getComputedStyle(btn).backgroundColor : ''
    return btn?.getAttribute('aria-pressed') === 'true'
      && bg !== 'rgba(0, 0, 0, 0)'
      && bg !== (idle ? getComputedStyle(idle).backgroundColor : '')
  })()`), 5_000)
  await cdp.send('Input.insertText', { text: 'bold ' })
  await clickToolbar('bold')
  await waitUntil('Bold toggles off at a trailing blank space', () => evaluate<boolean>(cdp, `(() => {
    const btn = document.querySelector('[data-richtext-toolbar] [data-action="bold"]')
    return btn?.getAttribute('aria-pressed') === 'false' && !btn.classList.contains('is-active')
  })()`), 5_000)
  await clickToolbar('italic')
  await waitUntil('Italic toggles on and lights up visibly at a trailing blank space', () => evaluate<boolean>(cdp, `(() => {
    const btn = document.querySelector('[data-richtext-toolbar] [data-action="italic"]')
    const bold = document.querySelector('[data-richtext-toolbar] [data-action="bold"]')
    const bg = btn ? getComputedStyle(btn).backgroundColor : ''
    return btn?.getAttribute('aria-pressed') === 'true'
      && bg !== 'rgba(0, 0, 0, 0)'
      && bg !== (bold ? getComputedStyle(bold).backgroundColor : '')
  })()`), 5_000)
  await cdp.send('Input.insertText', { text: 'italic' })
  await waitUntil('Mid-line inline toggles produce valid Markdown emphasis', () => evaluate<boolean>(cdp, `
    ${blogText}.value === '**bold** _italic_'`), 5_000)
  await clickToolbar('italic')
  // security-ignore: code/inner-html Static fixture verifying Google Docs uniform vs mixed selection active states.
  await evaluate(cdp, `(() => {
    ${rich}.innerHTML = '<p><strong><em>sdasdsadsada</em></strong></p><p><strong>bold</strong> plain</p>'
    ${rich}.dispatchEvent(new Event('input', { bubbles: true }))
    const range = new Range()
    range.selectNodeContents(${rich}.children[0])
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })()`)
  await waitUntil('Highlighting bold+italic text visibly lights up both B and I buttons', () => evaluate<boolean>(cdp, `(() => {
    const b = document.querySelector('[data-richtext-toolbar] [data-action="bold"]')
    const i = document.querySelector('[data-richtext-toolbar] [data-action="italic"]')
    return b?.getAttribute('aria-pressed') === 'true'
      && i?.getAttribute('aria-pressed') === 'true'
      && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)'
      && getComputedStyle(i).backgroundColor !== 'rgba(0, 0, 0, 0)'
  })()`), 5_000)
  await selectBlock(1)
  await waitUntil('Highlighting mixed bold+plain text leaves B off like Google Docs', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-richtext-toolbar] [data-action="bold"]')?.getAttribute('aria-pressed') === 'false'`), 5_000)
  await clickToolbar('bold')
  await waitUntil('Clicking B on mixed bold+plain selection bolds the whole selection and lights up B', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-richtext-toolbar] [data-action="bold"]')?.getAttribute('aria-pressed') === 'true'
      && ${blogText}.value.endsWith('**bold plain**')`), 5_000)
  await evaluate(cdp, `(() => {
    const plus = document.querySelector('[data-richtext-toolbar] [data-fontsize-step="1"]')
    plus?.click()
    plus?.click()
  })()`)
  await waitUntil('Increasing font size on highlighted text updates the size control, computed size, and Markdown', () => evaluate<boolean>(cdp, `(() => {
    const sel = document.querySelector('[data-richtext-toolbar] [data-fontsize-select]')
    const span = ${rich}.children[1]?.querySelector('span[data-font-size="24"]')
    return sel?.value === '24'
      && Boolean(span)
      && parseFloat(getComputedStyle(span).fontSize) === 24
      && ${blogText}.value.includes('{size:24}**bold plain**{/size}')
  })()`), 5_000)
  await evaluate(cdp, `(() => {
    const family = document.querySelector('[data-richtext-toolbar] [data-fontfamily-select]')
    if (!family) return
    family.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    family.value = 'serif'
    family.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await waitUntil('Choosing a font family updates the picker, computed font, and Markdown while preserving font size', () => evaluate<boolean>(cdp, `(() => {
    const family = document.querySelector('[data-richtext-toolbar] [data-fontfamily-select]')
    const span = ${rich}.children[1]?.querySelector('span[data-font-family="serif"]')
    return family?.value === 'serif'
      && Boolean(span)
      && /charter|cambria|georgia|serif/i.test(getComputedStyle(span).fontFamily)
      && ${blogText}.value.includes('{font:serif}')
      && ${blogText}.value.includes('{size:24}')
  })()`), 5_000)
  const composeTitle = "document.querySelector('[data-compose-title]')"
  await evaluate(cdp, `(() => {
    ${composeTitle}.value = ''
    ${composeTitle}.dispatchEvent(new Event('input', { bubbles: true }))
    ${rich}.replaceChildren()
    ${rich}.dispatchEvent(new Event('input', { bubbles: true }))
    ${rich}.focus()
    const dt = new DataTransfer()
    dt.setData('text/html', '<article><h1>Editorial Launch Headline</h1><p style="margin:0">Lead paragraph with <strong>bold</strong>, <em>italic</em>, and <a href="https://stacksjs.com">Stacks</a>.</p><h2>Why it matters</h2><ul style="padding-left:20px"><li style="font-size:16px"><p>Google Docs bullet one</p></li><li><p>Google Docs bullet two</p></li></ul><blockquote><p>Quoted insight</p></blockquote></article>')
    dt.setData('text/plain', 'Editorial Launch Headline\\n\\nLead paragraph with bold, italic, and Stacks.\\n\\nWhy it matters\\n\\n• Google Docs bullet one\\n• Google Docs bullet two\\n\\nQuoted insight')
    ${rich}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  })()`)
  await waitUntil('Cmd+V formatted article paste extracts leading H1 to Post title and produces clean CSP-safe blocks', () => evaluate<boolean>(cdp, `(() => {
    const toggle = document.querySelector('[data-richtext-toolbar] [data-paste-format-toggle]')
    return ${composeTitle}.value === 'Editorial Launch Headline'
      && ${rich}.children[0]?.tagName === 'P'
      && Boolean(${rich}.querySelector(':scope > p > strong'))
      && Boolean(${rich}.querySelector(':scope > p > em'))
      && ${rich}.querySelector(':scope > p > a')?.getAttribute('href') === 'https://stacksjs.com'
      && ${rich}.querySelector(':scope > h2')?.textContent === 'Why it matters'
      && ${rich}.querySelectorAll(':scope > ul > li').length === 2
      && !${rich}.querySelector('p p, li p, [style]')
      && Boolean(${rich}.querySelector(':scope > blockquote > p'))
      && ${blogText}.value.includes('## Why it matters')
      && toggle && !toggle.hidden && toggle.textContent === 'Paste plain'
  })()`), 5_000)
  await evaluate(cdp, `document.querySelector('[data-richtext-toolbar] [data-paste-format-toggle]')?.click()`)
  await waitUntil('Clicking Paste plain switches the pasted article to unformatted plain text and clears extracted title', () => evaluate<boolean>(cdp, `(() => {
    const toggle = document.querySelector('[data-richtext-toolbar] [data-paste-format-toggle]')
    return ${composeTitle}.value === ''
      && !${rich}.querySelector('h1, h2, strong, em, ul, blockquote, a')
      && ${blogText}.value.includes('Editorial Launch Headline')
      && toggle && !toggle.hidden && toggle.textContent === 'Keep formatting'
  })()`), 5_000)
  await evaluate(cdp, `document.querySelector('[data-richtext-toolbar] [data-paste-format-toggle]')?.click()`)
  await waitUntil('Clicking Keep formatting restores the formatted article and extracted title', () => evaluate<boolean>(cdp, `
    ${composeTitle}.value === 'Editorial Launch Headline'
      && ${rich}.querySelector(':scope > h2')?.textContent === 'Why it matters'
      && document.querySelector('[data-richtext-toolbar] [data-paste-format-toggle]')?.textContent === 'Paste plain'
  `), 5_000)
  await evaluate(cdp, `(() => {
    ${composeTitle}.value = ''
    ${composeTitle}.dispatchEvent(new Event('input', { bubbles: true }))
    ${rich}.replaceChildren()
    ${rich}.dispatchEvent(new Event('input', { bubbles: true }))
    ${rich}.focus()
    const dt = new DataTransfer()
    dt.setData('text/html', '<div style="font-family: Menlo, monospace"><div>## Markdown Section</div><div></div><div>Body with **strong copy**.</div></div>')
    dt.setData('text/plain', '## Markdown Section\\n\\nBody with **strong copy**.\\n\\n- First item\\n- Second item')
    ${rich}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  })()`)
  await waitUntil('Cmd+V Markdown paste renders headings, emphasis, and lists instead of raw Markdown syntax', () => evaluate<boolean>(cdp, `
    ${rich}.querySelector(':scope > h2')?.textContent === 'Markdown Section'
      && ${rich}.querySelector(':scope > p > strong')?.textContent === 'strong copy'
      && ${rich}.querySelectorAll(':scope > ul > li').length === 2
  `), 5_000)
  await evaluate(cdp, `(() => {
    ${rich}.replaceChildren()
    ${rich}.dispatchEvent(new Event('input', { bubbles: true }))
    ${rich}.focus()
    ${rich}.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    const dt = new DataTransfer()
    dt.setData('text/html', '<h2>Should Not Format</h2><p><strong>Plain only</strong></p>')
    dt.setData('text/plain', '## Should Not Format\\n\\n**Plain only**')
    ${rich}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }))
  })()`)
  await waitUntil('Cmd+Shift+V pastes raw unformatted plain text without HTML tags or Markdown conversion', () => evaluate<boolean>(cdp, `
    !${rich}.querySelector('h2, strong')
      && (${rich}.textContent || '').includes('## Should Not Format')
      && (${rich}.textContent || '').includes('**Plain only**')
  `), 5_000)
  await evaluate(cdp, `(() => {
    window.craft = {
      clipboard: {
        readText: async () => 'Plain craft paste',
        readHTML: async () => '<strong>Formatted craft paste</strong>',
      },
    }
    ${rich}.replaceChildren()
    ${rich}.dispatchEvent(new Event('input', { bubbles: true }))
    ${rich}.focus()
    ${rich}.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
  })()`)
  await waitUntil('Cmd+Shift+V works via craft.clipboard in the Blog editor', () => evaluate<boolean>(cdp, `
    !${rich}.querySelector('strong') && (${rich}.textContent || '').trim() === 'Plain craft paste'
  `), 5_000)
  await evaluate(cdp, `(() => {
    ${composeTitle}.value = ''
    ${composeTitle}.focus()
    ${composeTitle}.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
  })()`)
  await waitUntil('Cmd+Shift+V works via craft.clipboard in standard text inputs', () => evaluate<boolean>(cdp, `
    ${composeTitle}.value === 'Plain craft paste'
  `), 5_000)
  await evaluate(cdp, `delete window.craft; ${rich}.focus()`)
  await pressKey(cdp, 's', 83, 4)
  await waitUntil('Saving a Blog draft keeps the words on screen, shows inline Last saved without a toast popup, and reveals New post', () => evaluate<boolean>(cdp, `
    Boolean(document.querySelector('[data-composer-saved]')?.getClientRects().length)
      && (document.querySelector('[data-composer-saved]')?.textContent || '').includes('Last saved ')
      && !(document.querySelector('#stx-toast-container')?.textContent || '').includes('Draft saved to the queue.')
      && ${blogText}.value === 'Plain craft paste'
      && ${composeTitle}.value === 'Plain craft paste'
      && (${rich}.textContent || '').trim() === 'Plain craft paste'
      && Boolean(document.querySelector('[data-composer-new-post]')?.getClientRects().length)
  `), 5_000)
  await pressKey(cdp, 's', 83, 4)
  await waitUntil('Saving a Blog draft a second time updates the existing draft in place without duplicating or throwing', () => evaluate<boolean>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/queue')).json()
    const matches = (data?.items || []).filter(item => item.body === 'Plain craft paste')
    return matches.length === 1 && (${rich}.textContent || '').trim() === 'Plain craft paste'
  })()`), 5_000)
  await evaluate(cdp, `document.querySelector('[data-composer-new-post]')?.click()`)
  await waitUntil('Clicking New post clears the title, hidden textarea, and visible rich-text surface together', () => evaluate<boolean>(cdp, `
    ${blogText}.value === ''
      && ${composeTitle}.value === ''
      && (${rich}.textContent || '').trim() === ''
      && ${rich}.classList.contains('is-empty')
      && !document.querySelector('[data-composer-saved]')?.getClientRects().length
      && !document.querySelector('[data-composer-new-post]')?.getClientRects().length
  `), 5_000)
  await evaluate(cdp, `document.querySelector('[data-provider-toggle^="bluesky:"]')?.click()`)
  await waitUntil('Selecting a thread-capable channel switches off Blog and reveals the Single/Thread format control', () => evaluate<boolean>(cdp, `
    Boolean(${format}?.getClientRects().length)
      && document.querySelector('[data-provider-toggle=blog]')?.getAttribute('aria-pressed') === 'false'`), 5_000)
  await evaluate(cdp, `${format}.focus()`)
  await waitUntil('The Blog editor is empty again', () => evaluate<boolean>(cdp, `${blogText}.value === '' && document.activeElement === ${format}`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Keyboard selection of Thread opens two editors', () => evaluate<boolean>(cdp, `
    ${format}.getAttribute('aria-pressed') === 'true' && ${editors}.length === 2`), 5_000)
  const attachment = `document.querySelector('button[aria-label="Attach images or video"]')`
  await evaluate(cdp, `(() => {
    window.threadAttachmentOpened = false
    document.querySelector('[data-attach-input]').addEventListener('click', event => {
      event.preventDefault()
      window.threadAttachmentOpened = true
    }, { once: true })
    ${attachment}.focus()
  })()`)
  await waitUntil('The attachment button shows its keyboard hint', () => evaluate<boolean>(cdp, `
    document.activeElement === ${attachment}
      && document.getElementById(${attachment}.getAttribute('aria-describedby'))?.textContent.trim() === 'Attach up to four images or one MP4 video'
  `), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Enter on the attachment button opens the file input', () => evaluate<boolean>(cdp, 'window.threadAttachmentOpened'), 5_000)

  await evaluate(cdp, `document.querySelector('button[aria-label="Add post"]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Enter on Add post adds and focuses the third editor', () => evaluate<boolean>(cdp, `
    ${editors}.length === 3 && document.activeElement === ${editors}[2]
  `), 5_000)
  await evaluate(cdp, `document.querySelector('button[aria-label="Remove post 3"]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Removing the extra editor returns the thread to two posts', () => evaluate<boolean>(cdp, `${editors}.length === 2`), 5_000)
  await evaluate(cdp, `(() => {
    const segments = ${JSON.stringify(segments)}
    ${editors}.forEach((editor, index) => {
      editor.value = segments[index]
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })
    ${editors}[1].focus()
  })()`)
  await evaluate(cdp, "document.querySelector('[data-preview-toggle]').click()")
  await waitUntil('Live preview opens with Bluesky thread preview and excludes Blog', () => evaluate<boolean>(cdp, `
    Boolean(document.getElementById('c-prev')?.getClientRects().length)
      && !document.querySelector('[data-composer-image-drop]')?.getClientRects().length
      && !document.querySelector('[data-preview-tab=blog]')`), 5_000)
  await waitUntil('Bluesky previews both thread segments in order', () => evaluate<boolean>(cdp, `
    document.querySelectorAll('[data-network-preview=bluesky] [data-preview-segment]').length === 2
      && document.querySelector('[data-network-preview=bluesky] [data-preview-segment]:nth-of-type(2)')?.textContent.includes('Keyboard thread draft conclusion')`), 5_000)
  await evaluate(cdp, "document.querySelector('[data-preview-close]').click()")
  await evaluate(cdp, "document.querySelector('[data-stx-segmented-control] button[aria-label=Single]').focus()")
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Single format shows the opening without dropping the second segment', () => evaluate<boolean>(cdp, `
    ${editors}.length === 2
      && [...${editors}].filter(editor => editor.closest('[data-composer-post]').getClientRects().length).length === 1
      && ${editors}[0].value === ${JSON.stringify(segments[0])}`), 5_000)
  await evaluate(cdp, `${format}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Returning to Thread restores the second segment', () => evaluate<boolean>(cdp, `
    ${editors}.length === 2 && ${editors}[1].value === ${JSON.stringify(segments[1])}
      && ${editors}[1].getClientRects().length > 0`), 5_000)
  await evaluate(cdp, `document.querySelector('[aria-label="Remove post 2"]').click()`)
  const undoSegment = "document.querySelector('[data-stx-toast-key=composer-post-removed]:not([data-stx-toast-exiting]) [data-stx-toast-action]')"
  await waitUntil('Removing a thread segment offers Undo', () => evaluate<boolean>(cdp, `
    ${editors}.length === 1 && ${undoSegment}?.textContent === 'Undo'`), 5_000)
  await evaluate(cdp, `${undoSegment}.click()`)
  await waitUntil('Undo restores the removed text in one editor', () => evaluate<boolean>(cdp, `
    ${editors}.length === 2 && ${editors}[1].value === ${JSON.stringify(segments[1])}`), 5_000)
  await evaluate(cdp, `(() => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII='), char => char.charCodeAt(0))
    const transfer = new DataTransfer()
    for (const name of ['First', 'Second', 'Third', 'Fourth'])
      transfer.items.add(new File([bytes], name + '.png', { type: 'image/png' }))
    const dropTarget = document.querySelector('[data-composer-image-drop]')
    dropTarget.dispatchEvent(new DragEvent('dragenter', { dataTransfer: transfer, bubbles: true, cancelable: true }))
    dropTarget.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
  })()`)
  const alts = "document.querySelectorAll('[data-image-alt]')"
  const moveFourth = `document.querySelector('button[aria-label="Move Fourth.png earlier"]')`
  await waitUntil('Dropping four images adds alt-text fields and keyboard controls', () => evaluate<boolean>(cdp, `
    ${alts}.length === 4 && ${moveFourth}?.disabled === false
  `), 5_000)
  await evaluate(cdp, `(() => {
    ${alts}.forEach((input, index) => {
      input.value = 'Description ' + (index + 1)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    ${moveFourth}.focus()
  })()`)
  await pressKey(cdp, 'Enter', 13)
  const orderedAlts = ['Description 1', 'Description 2', 'Description 4', 'Description 3']
  await waitUntil('Keyboard reordering keeps focus on the moved image and preserves its alt text', () => evaluate<boolean>(cdp, `
    document.activeElement === ${moveFourth}
      && JSON.stringify([...${alts}].map(input => input.value)) === ${JSON.stringify(JSON.stringify(orderedAlts))}
      && JSON.stringify([...document.querySelectorAll('[data-network-preview=bluesky] [data-preview-images] img')].map(image => image.alt))
        === ${JSON.stringify(JSON.stringify(orderedAlts))}`), 5_000)
  await evaluate(cdp, `(() => {
    const bytes = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), char => char.charCodeAt(0))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([bytes], 'Pasted.gif', { type: 'image/gif' }))
    ${editors}[1].dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })()`)
  await waitUntil('Pasting a fifth image explains the limit inline without losing attachments', () => evaluate<boolean>(cdp, `
    ${alts}.length === 4 && document.querySelector('[data-image-warnings]').textContent.includes('up to 4 images')`), 5_000)
  await evaluate(cdp, `${editors}[1].focus()`)
  await pressKey(cdp, 's', 83, 4)
  await waitUntil('Cmd+S saves the thread draft inline without wiping the editor or popping a toast', () => evaluate<boolean>(cdp, `
    Boolean(document.querySelector('[data-composer-new-post]')?.getClientRects().length)
      && Boolean(document.querySelector('[data-composer-saved]')?.getClientRects().length)
      && (document.querySelector('[data-composer-saved]')?.textContent || '').includes('Last saved ')
      && !(document.querySelector('#stx-toast-container')?.textContent || '').includes('Draft saved to the queue.')
      && JSON.stringify([...${editors}].map(editor => editor.value)) === ${JSON.stringify(JSON.stringify(segments))}`), 5_000)
  const drafts = await evaluate<Array<{ id: number, status: string, body: string }>>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/queue')).json()
    return data.items.filter(item => ${JSON.stringify(segments)}.includes(item.body))
  })()`)
  const draft = drafts.find(item => item.body === segments[1])
  if (!draft || drafts.length !== 2 || drafts.some(item => item.status !== 'draft'))
    throw new Error('The queue did not store both keyboard-saved segments as a draft.')
  const savedAlts = await evaluate<string[]>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/queue/item?id=${draft.id}')).json()
    return data.images.map(image => image.altText)
  })()`)
  if (JSON.stringify(savedAlts) !== JSON.stringify(orderedAlts))
    throw new Error('Opening a later thread segment did not return all four images in order with their alt text.')

  try {
    await auditPage(`${site}/composer?edit=${draft.id}`, { cdp })
    await waitUntil('Reopening a queued thread restores every segment in order', () => evaluate<boolean>(cdp, `
      ${format}.getAttribute('aria-pressed') === 'true'
        && JSON.stringify([...${editors}].map(editor => editor.value)) === ${JSON.stringify(JSON.stringify(segments))}
        && document.querySelector('[data-network-preview=bluesky] [data-preview-images] img')?.naturalWidth === 1
        && document.querySelector('[data-bluesky-publish-label]').textContent === 'Save draft'`), 5_000)
  }
  finally {
    await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
  }
  }
  finally {
    if (threadIdentityId) {
      const cleanup = new Database(database)
      try {
        cleanup.query('DELETE FROM post_targets WHERE social_identity_id = ?').run(threadIdentityId)
        cleanup.query('DELETE FROM social_identities WHERE id = ?').run(threadIdentityId)
      }
      finally {
        cleanup.close()
      }
    }
  }
}

async function checkComposerNetworkOptions(cdp: Cdp): Promise<void> {
  const fixture = new Database(database)
  try {
    const identity = fixture.query(`INSERT INTO social_identities
      (uuid, provider, handle, external_id, auth_status, access_token)
      VALUES (?, ?, ?, ?, 'connected', ?)`)
    identity.run(crypto.randomUUID(), 'mastodon', 'options-test', 'https://mastodon.social', 'fixture-token')
    identity.run(crypto.randomUUID(), 'bluesky', 'options-test.example', 'did:plc:options-test', 'fixture-token')
  }
  finally {
    fixture.close()
  }

  const text = 'Browser fixture with a poll and quote'
  const choices = ['Sunrise', 'Sunset'].join('\n')
  const quote = 'https://bsky.app/profile/example.test/post/3j2'
  await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
  if (production) {
    await auditPage(`${site}/composer?setup=1&target=blog`, { cdp })
    await waitUntil('The Blog-only Composer is ready', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-provider-toggle=blog]')?.getAttribute('aria-pressed') === 'true'
    `), 5_000)
    if (!await evaluate<boolean>(cdp, `
      document.querySelector('[data-stx-fragment="request:composer-network-options"]')?.childNodes.length === 0
        && !document.querySelector('[data-post-options]')
    `)) fail('composer', 'provider options', 'the Blog-only composer loaded the Mastodon and Bluesky fields')
    await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
  }
  await auditPage(`${site}/composer`, { cdp })
  const field = (name: string) => `document.querySelector('form [name=${name}]')`
  const target = (provider: string) => `document.querySelector('[data-provider-toggle^="${provider}:"]')`
  await waitUntil('Composer shows both network accounts', () => evaluate<boolean>(cdp,
    `Boolean(${target('mastodon')}?.getClientRects().length && ${target('bluesky')}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `(() => {
    for (const chip of [${target('mastodon')}, ${target('bluesky')}])
      if (chip.getAttribute('aria-pressed') !== 'true') chip.click()
  })()`)
  await waitUntil('Composer shows the selected Mastodon and Bluesky options', () => evaluate<boolean>(cdp, `
    ${target('mastodon')}?.getAttribute('aria-pressed') === 'true'
      && ${target('bluesky')}?.getAttribute('aria-pressed') === 'true'
      && Boolean(${field('pollChoices')} && ${field('blueskyQuote')})`), 5_000)
  const unspecified = spanishWorkspace ? 'Sin especificar' : 'Not set'
  await waitUntil('The post language menu names its empty option in the workspace language', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-post-language] option[value=""]')?.textContent === ${JSON.stringify(unspecified)}`), 5_000)
  const blueskyPreview = "document.querySelector('[data-network-preview=bluesky]')"
  const previewText = spanishWorkspace
    ? ['Tu publicación aparecerá aquí.', 'Supera el límite por 1 carácter', 'Supera el límite por 2 caracteres']
    : ['Your post will appear here.', 'Over the limit by 1 character', 'Over the limit by 2 characters']
  await waitUntil('The empty Bluesky preview uses the workspace language', () => evaluate<boolean>(cdp, `
    ${blueskyPreview}?.querySelector('[data-preview-copy]')?.textContent === ${JSON.stringify(previewText[0])}`), 5_000)
  for (const overflow of [1, 2]) {
    await evaluate(cdp, `(() => {
      const editor = document.querySelector('[data-bluesky-text]')
      editor.value = 'a'.repeat(${300 + overflow})
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await waitUntil('The Bluesky preview names the exact character excess in the workspace language', () => evaluate<boolean>(cdp, `
      ${blueskyPreview}?.querySelector('[data-preview-overflow]')?.textContent === ${JSON.stringify(previewText[overflow])}
        && ${blueskyPreview}.querySelector('[data-preview-copy]')?.textContent === 'a'.repeat(300) + '…'`), 5_000)
  }
  if (spanishWorkspace) return
  await evaluate(cdp, `(() => {
    ${field('pollChoices')}.closest('details').open = true
    ${field('blueskyQuote')}.closest('details').open = true
    const editor = document.querySelector('[data-bluesky-text]')
    editor.value = ${JSON.stringify(text)}
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    for (const [input, value] of [[${field('pollChoices')}, ${JSON.stringify(choices)}], [${field('blueskyQuote')}, ${JSON.stringify(quote)}], [${field('blueskyLabels')}, 'graphic-media']]) {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    ${field('pollMultiple')}.click()
    editor.focus()
  })()`)
  await pressKey(cdp, 's', 83, 4)
  let id: number | undefined
  await waitUntil('Composer saves the network options draft to Queue', async () => {
    id = await evaluate<number | undefined>(cdp, `(async () => {
      const { data } = await (await fetch('/api/postline/queue')).json()
      return data.items.find(item => item.status === 'draft' && item.body === ${JSON.stringify(text)})?.id
    })()`)
    return typeof id === 'number'
  }, 5_000)

  const gate = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const read = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const fragment = new Headers(options?.headers).get('X-STX-Deferred-Fragment')
      if (${production} && fragment === 'composer-network-options')
        await new Promise(resolve => { window.releaseComposerOptions = resolve })
      if (${production} && fragment === 'composer-preview')
        await new Promise(resolve => { window.releaseComposerPreview = resolve })
      return read(input, options)
    }
  ` })
  try {
    await auditPage(`${site}/composer?edit=${id}`, { cdp })
    if (production) {
      const previewHost = `document.querySelector('[data-stx-fragment="request:composer-preview"]')`
      await waitUntil('The queued draft opens before the preview and provider options arrive', () => evaluate<boolean>(cdp, `
        Boolean(window.releaseComposerOptions && window.releaseComposerPreview
          && document.querySelector('[data-edit-banner]')?.getClientRects().length)
          && !${field('pollChoices')}
          && ${previewHost}?.childNodes.length === 0
          && ${previewHost}.getAttribute('aria-busy') === 'true'
      `), 5_000)
      const editor = `[...document.querySelectorAll('[data-bluesky-text], [data-compose-title]')].find(field => field.getClientRects().length)`
      await waitUntil('The draft has a visible editor while the preview is pending', () => evaluate<boolean>(cdp, `Boolean(${editor})`), 5_000)
      await evaluate(cdp, `(${editor}).focus()`)
      if (!await evaluate<boolean>(cdp, `document.activeElement === ${editor}`))
        fail('composer', 'preview', 'the restored draft did not accept focus while its preview was loading')
      await evaluate(cdp, 'window.releaseComposerOptions(); window.releaseComposerPreview()')
      await waitUntil('The deferred preview prepares the restored draft behind the closed preview view and leaves focus in the editor', () => evaluate<boolean>(cdp, `
        !document.getElementById('c-prev')?.getClientRects().length
          && ${blueskyPreview}?.querySelector('[data-preview-copy]')?.textContent === ${JSON.stringify(text)}
          && document.activeElement === ${editor}
      `), 5_000)
    }
    await waitUntil('Opening a queued draft restores its poll, labels and quote', () => evaluate<boolean>(cdp, `
      ${field('pollChoices')}?.value === ${JSON.stringify(choices)}
        && ${field('pollMultiple')}?.checked
        && ${field('blueskyQuote')}?.value === ${JSON.stringify(quote)}
        && ${field('blueskyLabels')}?.value === 'graphic-media'`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: gate.identifier })
  }
}

async function checkComposerVideo(cdp: Cdp): Promise<void> {
  const clip = readFileSync(join(root, 'tests/fixtures/postline-video.mp4')).toString('base64')
  const text = 'Browser fixture with a private MP4'
  const bluesky = "document.querySelector('[data-provider-toggle^=\"bluesky:\"]')"
  const video = "document.querySelector('video[data-attached-video]')"
  await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
  await auditPage(`${site}/composer`, { cdp })
  await waitUntil('Composer loads the Bluesky video target', () => evaluate<boolean>(cdp,
    `Boolean(${bluesky}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `(() => {
    const selected = ${bluesky}
    for (const chip of document.querySelectorAll('[data-provider-toggle][aria-pressed="true"]'))
      if (chip !== selected) chip.click()
    if (selected.getAttribute('aria-pressed') !== 'true') selected.click()
    const transfer = new DataTransfer()
    const bytes = Uint8Array.from(atob('${clip}'), char => char.charCodeAt(0))
    transfer.items.add(new File([bytes], 'test.mp4', { type: 'video/mp4' }))
    const input = document.querySelector('[data-attach-input]')
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await waitUntil('Composer plays the selected MP4', () => evaluate<boolean>(cdp,
    `${video}?.videoWidth === 32`), 5_000)
  await evaluate(cdp, `(() => {
    const alt = document.querySelector('[data-image-alt][aria-label="Video alt text"]')
    alt.value = 'A blue rectangle'
    alt.dispatchEvent(new Event('input', { bubbles: true }))
    const editor = document.querySelector('[data-bluesky-text]')
    editor.value = ${JSON.stringify(text)}
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    editor.focus()
  })()`)
  await pressKey(cdp, 's', 83, 4)
  await waitUntil('Composer saves the video draft in place without clearing the attachment', () => evaluate<boolean>(cdp,
    `Boolean(document.querySelector('[data-composer-new-post]')?.getClientRects().length) && document.querySelector('[data-bluesky-text]')?.value === ${JSON.stringify(text)} && Boolean(${video}?.getClientRects().length)`), 5_000)
  const id = await evaluate<number>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/queue')).json()
    return data.items.find(item => item.body === ${JSON.stringify(text)} && item.hasVideo)?.id
  })()`)
  if (!id) throw new Error('Composer did not save a video attachment.')
  try {
    await auditPage(`${site}/composer?edit=${id}`, { cdp })
    await waitUntil('The saved video plays with its original description', () => evaluate<boolean>(cdp,
      `${video}?.videoWidth === 32 && ${video}.getAttribute('aria-label') === 'A blue rectangle'`), 5_000)
  }
  finally {
    await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
  }
}

async function checkWorkspaceErasure(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const send = window.fetch.bind(window)
    const profile = 'postline-x-12345678-1234-5678-9012-123456789012'
    window.erasureSteps = []
    const profileWindows = new Map([[profile, 'session'], [profile + '-composer', 'composer']])
    window.allowProfileErasure = false
    window.allowWorkspaceErasure = false
    window.craft = { app: { nativePlatformControls: false }, capabilities: { nativePlatformControls: false }, window: {
      async _call(action, input, name) {
        const windowKind = profileWindows.get(name)
        if (!windowKind) throw Object.assign(new Error('The named X window is absent.'), { code: 'INVALID_PARAMETER' })
        if (action !== 'getState' && action !== 'destroy') throw new Error('Unexpected profile action')
        window.erasureSteps.push(action + '-' + windowKind)
        if (action === 'destroy') profileWindows.delete(name)
      },
      async removeDataStore(name) {
        if (name !== profile) throw new Error('Wrong data store')
        window.erasureSteps.push('remove')
        if (profileWindows.size || !window.allowProfileErasure)
          throw Object.assign(new Error('WebKit still holds this profile.'), { code: 'BUSY' })
      },
    } }
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (url.pathname === '/api/postline/system') {
        const result = await send(input, options).then(response => response.json())
        result.data.localTwitterProfile = profile
        return Response.json(result)
      }
      if (url.pathname === '/api/postline/settings/delete-everything') {
        window.erasureSteps.push('workspace')
        if (options.body.get('removedTwitterProfile') !== profile || options.body.get('confirmation') !== 'DELETE EVERYTHING')
          return Response.json({ ok: false, error: 'Incorrect erasure receipt' }, { status: 409 })
        if (!window.allowWorkspaceErasure)
          return Response.json({ ok: false, error: 'The workspace reset can be retried.' }, { status: 503 })
        return Response.json({ ok: true, data: { deleted: {} } })
      }
      return send(input, options)
    }
  ` })
  const phrase = "document.querySelector('[data-delete-phrase] input')"
  const button = "[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Delete Everything')"
  const confirm = "[...document.querySelectorAll('[role=alertdialog] button')].find(button => button.textContent.trim() === 'Delete everything')"
  const erasureModuleLoaded = `performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname.startsWith('/assets/scripts/workspace-erasure.'))`
  const perform = async (): Promise<void> => {
    await waitUntil('The previous workspace erasure dialog is gone', () => evaluate<boolean>(cdp, "!document.querySelector('[role=alertdialog]')"), 5_000)
    await evaluate(cdp, `${button}.click()`)
    await waitUntil('Workspace erasure confirmation', () => evaluate<boolean>(cdp, `Boolean(${confirm}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${confirm}.click()`)
  }
  const typeConfirmation = async (): Promise<void> => {
    await auditPage(`${site}/settings`, { cdp })
    await evaluate(cdp, "document.querySelector('[data-settings-item=data]').click()")
    await waitUntil('The workspace erasure input is visible', () => evaluate<boolean>(cdp, `Boolean(${phrase}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${phrase}.focus()`)
    await cdp.send('Input.insertText', { text: 'DELETE EVERYTHING' })
    await waitUntil('Typed workspace erasure phrase', () => evaluate<boolean>(cdp, `!${button}.disabled`), 5_000)
  }
  try {
    await typeConfirmation()
    if (await evaluate<boolean>(cdp, erasureModuleLoaded))
      throw new Error('Settings loaded erasure code before the owner confirmed deletion.')
    await perform()
    await waitUntil('Profile erasure errors are shown without clearing the workspace', () => evaluate<boolean>(cdp, `
      document.body.innerText.includes('Close any other window using this X profile, then try again.')
        && window.erasureSteps.join(',') === 'remove,getState-session,destroy-session,getState-composer,destroy-composer,remove'
        && ${erasureModuleLoaded}`), 5_000)
    await evaluate(cdp, 'window.allowProfileErasure = true')
    await perform()
    await waitUntil('An unsuccessful workspace reset reports a retry after profile removal', () => evaluate<boolean>(cdp, `
      document.body.innerText.includes('The workspace reset can be retried.')
        && window.erasureSteps.join(',') === 'remove,getState-session,destroy-session,getState-composer,destroy-composer,remove,remove,workspace'`), 5_000)
    await evaluate(cdp, 'window.allowWorkspaceErasure = true')
    await perform()
    await waitUntil('Workspace erasure retries after the X profile and its window are gone', () => evaluate<boolean>(cdp, `
      document.body.innerText.includes('Workspace data and the X browser profile on this Mac were deleted.')
        && window.erasureSteps.join(',') === 'remove,getState-session,destroy-session,getState-composer,destroy-composer,remove,remove,workspace,remove,workspace'`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
  await typeConfirmation()
  await perform()
  await waitUntil('The web workspace reports only the data it erased', () => evaluate<boolean>(cdp, `
    document.body.innerText.includes('Workspace data on this install was deleted.')
      && !document.body.innerText.includes('Workspace data and the X browser profile on this Mac were deleted.')`), 5_000)
}

async function checkXBrowserSession(cdp: Cdp): Promise<void> {
  const endpoint = '/api/postline/twitter/browser-session'
  const profile = 'postline-x-12345678-1234-5678-9012-123456789012'
  await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
  await waitUntil('The hosted Channels pane is ready', () => evaluate<boolean>(cdp, `
    Boolean(document.querySelector('[data-workspace-channels]')?.getClientRects().length)
  `), 5_000)
  if (!await evaluate<boolean>(cdp, `
    !document.getElementById('x-browser-session-title')?.checkVisibility()
      && !performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname === '${endpoint}')
  `))
    fail('settings', 'X browser session', 'the hosted Channels pane activated Mac browser controls')
  const hostedStatus = await evaluate<number>(cdp, `fetch('${endpoint}').then(response => response.status)`)
  if (hostedStatus !== 404) fail('accounts', 'X browser session', 'the hosted process exposed the desktop session')
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const send = window.fetch.bind(window)
    const profile = ${JSON.stringify(profile)}
    window.xSessionWrites = 0
    window.xSessionImports = 0
    window.xSessionOpens = []
    window.xSessionNavigations = []
    window.xSessionInspections = 0
    window.xSessionWatch = null
    window.xSessionLinkedPost = null
    window.xDeleteOperations = []
    window.xDeleteRecorded = false
    window.xSessionDestroyed = []
    window.xSessionState = { state: 'connected', handle: 'postline_test', measurements: [{ id: '4321', counts: { likes: 2 } }] }
    window.craft = { app: { nativePlatformControls: false }, capabilities: { nativePlatformControls: false }, window: {
      async openExternal(options) {
        window.xSessionOpens.push(options)
        sessionStorage.setItem('test-x-window-open', 'true')
        return { name: profile }
      },
      async _call(action, input, name) {
        if (!sessionStorage.getItem('test-x-window-open')) throw new Error('Window not found')
        if (name === profile + '-composer' && window.xDeleteOperations.length) {
          if (action === 'destroy') return
          for (const [stage, result] of [['open', 'open'], ['ready', 'ready'], ['select', 'waiting'], ['result', 'deleted']]) {
            if (input?.code.includes('location.href, ' + JSON.stringify(stage))) return result
          }
          throw new Error('Unexpected X deletion stage')
        }
        if (action === 'loadURL' && name === profile) {
          window.xSessionNavigations.push({ url: input.url, name })
          return
        }
        if (action === 'destroy' && name === profile + '-listening') {
          window.xSessionDestroyed.push(name)
          return
        }
        if (action !== 'executeJavaScript' || (name !== profile && name !== profile + '-listening') || !input.code.includes('AppTabBar_Profile_Link'))
          throw new Error('Unexpected X window inspection')
        window.xSessionInspections++
        return JSON.stringify(window.xSessionState)
      },
    } }
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (sessionStorage.getItem('test-x-review-queue') && url.pathname === '/api/postline/queue' && options?.method !== 'POST') {
        const linked = Boolean(window.xSessionLinkedPost)
        return Promise.resolve(Response.json({ ok: true, data: { nextCursor: null, items: [{
          id: 711, status: linked ? 'published' : 'failed', body: 'A reviewed X post', createdAt: new Date().toISOString(),
          providers: [{ provider: 'twitter', handle: 'postline_test', status: linked ? 'published' : 'failed',
            ...(linked ? window.xDeleteRecorded ? { xBrowserDeleted: true }
              : { remoteUrl: 'https://x.com/postline_test/status/246811', xBrowserDelete: 712 }
              : { xBrowserReview: 712, failureReason: 'X did not confirm the post.' }) }],
        }] } }))
      }
      if (url.pathname === '/api/postline/queue/delete-x-browser-post') {
        const body = JSON.parse(options.body)
        window.xDeleteOperations.push(body)
        if (body.target_id !== 712) return Promise.resolve(Response.json({ ok: false, error: 'Unexpected X target' }, { status: 422 }))
        let data
        if (body.operation === 'prepare') data = { profile, handle: 'postline_test', id: '246811', receipt: 'fixture-receipt' }
        if (body.operation === 'authorize') data = body.receipt === 'fixture-receipt' ? 'fixture-grant' : null
        if (body.operation === 'result') {
          window.xDeleteRecorded = body.token === 'fixture-grant' && body.state === 'deleted'
          data = window.xDeleteRecorded
        }
        return Promise.resolve(Response.json({ ok: true, data }))
      }
      if (url.pathname === '/api/postline/queue/link-x-browser-post') {
        window.xSessionLinkedPost = JSON.parse(options.body)
        return Promise.resolve(Response.json({ ok: true, data: { url: 'https://x.com/postline_test/status/246811' } }))
      }
      if (url.pathname === '/api/postline/listening' && options?.method === 'POST') {
        window.xSessionWatch = JSON.parse(options.body)
        return Promise.resolve(Response.json({ ok: true, data: {} }))
      }
      if (url.pathname === '${endpoint}/listening') {
        window.xSessionImports++
        const { handle, posts } = JSON.parse(options.body)
        if (options.method !== 'POST' || handle !== 'postline_test' || posts[0]?.authorHandle !== 'fixture_author')
          return Promise.resolve(Response.json({ ok: false, error: 'Invalid session Listening request' }, { status: 422 }))
        return Promise.resolve(Response.json({ ok: true, data: { watches: 1, created: 1 } }))
      }
      if (url.pathname === '${endpoint}/metrics') {
        window.xSessionImports++
        const { handle, measurements } = JSON.parse(options.body)
        if (options.method !== 'POST' || handle !== 'postline_test' || measurements[0]?.counts.likes !== 2)
          return Promise.resolve(Response.json({ ok: false, error: 'Invalid session metrics request' }, { status: 422 }))
        return Promise.resolve(Response.json({ ok: true, data: { synced: 1 } }))
      }
      if (url.pathname !== '${endpoint}') return send(input, options)
      if (options?.method === 'POST') {
        window.xSessionWrites++
        const { handle, signed_out, needs_check, needs_layout_check, checked_layout } = JSON.parse(options.body)
        if (needs_check || signed_out) {
          if (needs_check || localStorage.getItem('test-x-session-handle'))
            localStorage.setItem('test-x-session-needs-check', '1')
          if (needs_layout_check) localStorage.setItem('test-x-session-needs-layout-check', '1')
        }
        else {
          if (!checked_layout && localStorage.getItem('test-x-session-needs-layout-check'))
            return Promise.resolve(Response.json({ ok: false, error: 'Layout check required' }, { status: 422 }))
          localStorage.removeItem('test-x-session-needs-check')
          localStorage.removeItem('test-x-session-needs-layout-check')
          localStorage.removeItem('test-x-session-listening-attention')
          localStorage.setItem('test-x-session-handle', handle)
        }
      }
      const session = {
        profile, isPrimary: true, handle: localStorage.getItem('test-x-session-handle'), needsCheck: localStorage.getItem('test-x-session-needs-check') === '1',
        needsLayoutCheck: localStorage.getItem('test-x-session-needs-layout-check') === '1',
        listeningNeedsAttention: localStorage.getItem('test-x-session-listening-attention') === '1',
      }
      return Promise.resolve(Response.json({ ok: true, data: { ...session, sessions: [session] } }))
    }
  ` })

  const section = `document.querySelector('[data-x-browser-profile="${profile}"]')`
  const open = `${section}?.querySelector('button')`
  const check = `${section}?.querySelectorAll('button')[1]`
  const xCard = "document.querySelector('[data-channel=twitter]')"
  const xCardPrimaryCta = `${xCard}?.querySelector('[data-x-browser-cta]')`
  const signInCta = spanishWorkspace ? 'Iniciar sesión en X' : 'Sign in with X'
  const readyHint = spanishWorkspace ? 'Abre X y espera' : 'Open X and wait'
  const windowTitle = spanishWorkspace ? 'Sesión de X en el navegador' : 'X browser session'
  const queuePrefs = await evaluate<Array<[string, string | null]>>(cdp, `
    ['postline.queue.view.v2', 'postline.queue.tab'].map(key => [key, localStorage.getItem(key)])`)
  try {
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('The isolated X browser controls are ready', () => evaluate<boolean>(cdp, `Boolean(${open}?.getClientRects().length && !${open}.disabled)`), 5_000)
    await waitUntil('The Mac X channel card leads with the free browser session', () => evaluate<boolean>(cdp, `
      Boolean(${xCardPrimaryCta}?.getClientRects().length)
        && ${xCardPrimaryCta}.textContent.trim() === ${JSON.stringify(signInCta)}
        && !${xCard}.innerText.includes('Set up this app under Your network apps')
        && !${xCard}.innerText.includes('Configura esta aplicación en Tus aplicaciones de redes sociales')
    `), 5_000)
    await evaluate(cdp, `${xCardPrimaryCta}.click()`)
    await waitUntil('Clicking the Mac X card CTA focuses the Open X button', () => evaluate<boolean>(cdp, `
      document.activeElement === ${open}
    `), 5_000)
    await evaluate(cdp, `${check}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Checking sign-in requires an open X window', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes(${JSON.stringify(readyHint)}) && window.xSessionOpens.length === 0`), 5_000)
    await evaluate(cdp, `${open}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The visible isolated X window uses the workspace title', () => evaluate<boolean>(cdp, `
      window.xSessionOpens.length === 1 && window.xSessionOpens[0].url === 'https://x.com/home'
        && window.xSessionOpens[0].title === ${JSON.stringify(windowTitle)}
        && window.xSessionOpens[0].name === window.xSessionOpens[0].dataStore && !window.xSessionOpens[0].headless`), 5_000)
    await evaluate(cdp, `${check}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The checked X handle is saved', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('@postline_test') && window.xSessionWrites === 1`), 5_000)
    if (spanishWorkspace) return
    await evaluate(cdp, `${section}.querySelectorAll('button')[4].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The confirmed X profile opens in the isolated child window', () => evaluate<boolean>(cdp, `
      window.xSessionNavigations[0]?.url === 'https://x.com/postline_test'
        && window.xSessionNavigations[0].name === window.xSessionOpens[0].dataStore
        && ${section}.textContent.includes('Your profile is opening in the X window')
        && window.xSessionWrites === 1 && window.xSessionImports === 0`), 5_000)
    await evaluate(cdp, `${section}.querySelectorAll('button')[5].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('X Mentions opens without importing any posts', () => evaluate<boolean>(cdp, `
      window.xSessionNavigations[1]?.url === 'https://x.com/notifications/mentions'
        && window.xSessionNavigations[1].name === window.xSessionOpens[0].dataStore
        && ${section}.textContent.includes('Mentions is opening in the X window')
        && window.xSessionWrites === 1 && window.xSessionImports === 0`), 5_000)
    await evaluate(cdp, `${section}.querySelectorAll('button')[2].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Reading visible engagement saves the X measurements', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Updated 1 published post in Analytics.')`), 5_000)
    await evaluate(cdp, `${section}.querySelectorAll('button')[3].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Importing requires Search or Mentions', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Open Search or Mentions')`), 5_000)
    await evaluate(cdp, `window.xSessionState.readIssue = 'loading'; ${section}.querySelectorAll('button')[3].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A timeline still loading leaves imports enabled and persists no hold', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('wait for the page to finish loading')
        && !${section}.querySelectorAll('button')[3].disabled && window.xSessionWrites === 1 && window.xSessionImports === 1`), 5_000)
    await evaluate(cdp, `window.xSessionState.readIssue = 'layout'; ${section}.querySelectorAll('button')[3].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('An unrecognized X layout pauses both imports and records the reason', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Postline could not read this X timeline')
        && ${section}.querySelectorAll('button')[2].disabled && ${section}.querySelectorAll('button')[3].disabled
        && window.xSessionWrites === 2 && window.xSessionImports === 1`), 5_000)
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('The layout hold survives reloading the document', () => evaluate<boolean>(cdp, `
      ${section}?.textContent.includes('Postline could not read this X timeline')
        && ${section}.querySelectorAll('button')[3].disabled && !${check}.disabled`), 5_000)
    await evaluate(cdp, `${check}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A signed-in page without a timeline cannot lift the hold', () => evaluate<boolean>(cdp, `
      ${section}.querySelectorAll('button')[3].disabled && !${check}.disabled
        && window.xSessionInspections === 1 && window.xSessionWrites === 0`), 5_000)
    await evaluate(cdp, `window.xSessionState = { state: 'signed-out' }; ${check}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A sign-in page leaves the layout hold and last account in place', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Sign in to X, then select Check sign-in')
        && ${section}.textContent.includes('@postline_test')
        && ${section}.querySelectorAll('button')[3].disabled
        && localStorage.getItem('test-x-session-needs-layout-check') === '1'
        && window.xSessionWrites === 1 && window.xSessionOpens.length === 1`), 5_000)
    await evaluate(cdp, `(() => {
      window.xSessionState = { state: 'connected', handle: 'postline_test', posts: [
        { id: '4321', authorHandle: 'fixture_author', body: 'Postline launch', postedAt: '2026-11-27T05:00:00.000Z' },
      ] }
      ${check}.focus()
    })()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A readable timeline and confirmed account resume imports', () => evaluate<boolean>(cdp, `
      !${section}.querySelectorAll('button')[3].disabled && window.xSessionWrites === 2 && window.xSessionImports === 0`), 5_000)
    await evaluate(cdp, `${section}.querySelectorAll('button')[3].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The visible X posts are imported into Listening', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Saved 1 new X mention in Listening.')`), 5_000)
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('The confirmed handle survives a reload', () => evaluate<boolean>(cdp, `
      ${section}?.textContent.includes('@postline_test')`), 5_000)

    await evaluate(cdp, `window.xSessionState = { state: 'needs-attention' }; ${section}.querySelectorAll('button')[5].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('An account challenge stops imports and reopens the same named window', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('X needs your attention')
        && ${section}.querySelectorAll('button')[2].disabled && ${section}.querySelectorAll('button')[3].disabled
        && window.xSessionWrites === 1 && window.xSessionImports === 0
        && window.xSessionNavigations.length === 0 && window.xSessionOpens.length === 2
        && window.xSessionOpens.every(opened => opened.name === opened.dataStore)`), 5_000)

    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('The requested sign-in check survives a document reload', () => evaluate<boolean>(cdp, `
      ${section}?.textContent.includes('Check sign-in to resume browser reads')
        && ${section}.querySelectorAll('button')[2].disabled && ${section}.querySelectorAll('button')[3].disabled
        && !${check}.disabled && window.xSessionWrites === 0`), 5_000)
    await evaluate(cdp, `window.xSessionState = { state: 'connected', handle: 'postline_test' }; ${check}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Confirming sign-in enables X imports again', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Signed in to X as @postline_test.')
        && !${section}.querySelectorAll('button')[2].disabled && !${section}.querySelectorAll('button')[3].disabled
        && window.xSessionWrites === 1`), 5_000)

    await evaluate(cdp, `window.xSessionState = { state: 'signed-out' }; ${section}.querySelectorAll('button')[3].focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A signed-out page stops Listening imports', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Sign in to X, then select Check sign-in')
        && ${section}.querySelectorAll('button')[3].disabled && window.xSessionWrites === 2
        && window.xSessionImports === 0 && window.xSessionOpens.length === 1 && !${check}.disabled`), 5_000)

    await evaluate(cdp, `${check}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Checking while signed out keeps both reads paused and shows the sign-in page', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Sign in to X, then select Check sign-in')
        && ${section}.textContent.includes('@postline_test')
        && ${section}.querySelectorAll('button')[2].disabled && ${section}.querySelectorAll('button')[3].disabled
        && window.xSessionWrites === 3 && window.xSessionOpens.length === 2`), 5_000)

    await evaluate(cdp, `localStorage.setItem('test-x-session-listening-attention', '1'); ${open}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Open X brings back the isolated Listening challenge window', () => evaluate<boolean>(cdp, `
      window.xSessionOpens.at(-1)?.name === window.xSessionOpens.at(-1)?.dataStore + '-listening' && !${open}.disabled`), 5_000)
    await evaluate(cdp, `window.xSessionState = { state: 'connected', handle: 'postline_test' }; ${check}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Check sign-in clears the scheduled Listening challenge', () => evaluate<boolean>(cdp, `
      ${section}.textContent.includes('Signed in to X as @postline_test.') && window.xSessionDestroyed[0]?.endsWith('-listening')`), 5_000)

    await auditPage(`${site}/listening`, { cdp })
    const form = "document.querySelector('[data-postline-page=listening] form')"
    const provider = `Array.from(${form}?.querySelectorAll('fieldset button') ?? []).find(button => button.textContent.trim() === 'X')`
    const source = `${form}?.querySelector('select:has(option[value=browser])')`
    const optIn = `Array.from(${form}?.querySelectorAll('label') ?? []).find(label => label.textContent.includes('Check X in the background'))`
    await waitUntil('Listening offers Bluesky by default', () => evaluate<boolean>(cdp, `
      ${provider}?.getAttribute('aria-pressed') === 'false'
        && ${form}?.querySelector('fieldset button[aria-pressed="true"]')?.textContent.trim() === 'Bluesky'`), 5_000)
    if (production && !await evaluate<boolean>(cdp, `
      ${form}?.querySelector('[data-stx-fragment="request:listening-x-read-options"]')?.childNodes.length === 0
        && !${source}`)) fail('listening', 'X browser session', 'the X source controls loaded before X was selected')
    await evaluate(cdp, `${provider}.focus()`)
    await pressKey(cdp, ' ', 32)
    await waitUntil('Choosing X defaults to API and keeps browser checks hidden', () => evaluate<boolean>(cdp, `
      ${source}?.value === 'api' && Boolean(${source}?.getClientRects().length) && !${optIn}?.getClientRects().length`), 5_000)
    await evaluate(cdp, `(() => {
      const select = ${source}
      select.value = 'browser'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await waitUntil('A watch using the browser offers an unchecked background setting', () => evaluate<boolean>(cdp, `
      Boolean(${optIn}?.getClientRects().length) && !${optIn}.querySelector('input').checked`), 5_000)
    await evaluate(cdp, `(() => {
      ${optIn}.querySelector('input').click()
      const name = ${form}.querySelector('input[required]')
      const keyword = ${form}.querySelector('textarea[required]')
      name.value = 'Paced X fixture'
      keyword.value = 'quiet research'
      for (const control of [name, keyword]) control.dispatchEvent(new Event('input', { bubbles: true }))
      ${form}.requestSubmit()
    })()`)
    await waitUntil('Saving the watch persists its explicit browser opt-in', () => evaluate<boolean>(cdp, `
      window.xSessionWatch?.name === 'Paced X fixture' && window.xSessionWatch.twitter_read_source === 'browser'
        && window.xSessionWatch.twitter_browser_background === true`), 5_000)

    await evaluate(cdp, `sessionStorage.setItem('test-x-review-queue', '1');
      localStorage.setItem('postline.queue.view.v2', JSON.stringify('list'));
      localStorage.setItem('postline.queue.tab', JSON.stringify('attention'))`)
    await auditPage(`${site}/queue`, { cdp })
    const queue = "document.querySelector('[data-postline-page=queue]')"
    const button = (label: string, scope = queue) => `[...${scope}.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(label)})`
    const findOnX = button('Find on X')
    const linkPost = button('Link open X post')
    const reviewModuleLoaded = `performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname.startsWith('/assets/scripts/x-browser-review.'))`
    await waitUntil('An uncertain X target offers profile review and keeps Retry hidden', () => evaluate<boolean>(cdp, `
      Boolean(${findOnX}?.getClientRects().length) && !${button('Try again now')}?.getClientRects().length`), 5_000)
    if (await evaluate<boolean>(cdp, reviewModuleLoaded))
      throw new Error('Queue loaded the X inspector before starting a review.')
    await evaluate(cdp, `${findOnX}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Queue opens the original X account profile', () => evaluate<boolean>(cdp, `
      window.xSessionNavigations.at(-1)?.url === 'https://x.com/postline_test'
        && window.xSessionOpens.at(-1)?.title === ${JSON.stringify(windowTitle)}
        && !${findOnX}.disabled && ${reviewModuleLoaded}`), 5_000)

    await evaluate(cdp, `window.xSessionState.posts = [
      { id: '246811', authorHandle: 'postline_test', body: 'A reviewed X post', postedAt: new Date().toISOString() },
    ]; ${linkPost}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const verifyDialog = "document.querySelector('[role=alertdialog]')"
    await waitUntil('The open X post needs explicit confirmation', () => evaluate<boolean>(cdp, `
      ${verifyDialog}?.textContent.includes('including any images') && window.xSessionLinkedPost === null`), 5_000)
    await evaluate(cdp, `${button('Link this post', verifyDialog)}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Queue records only the verified X observation', () => evaluate<boolean>(cdp, `
      window.xSessionLinkedPost?.target_id === 712 && window.xSessionLinkedPost.post?.id === '246811'
        && !${findOnX}?.getClientRects().length`), 5_000)

    const published = `[...${queue}.querySelectorAll('[role=tab]')].find(tab => tab.textContent.trim().startsWith('Published'))`
    await evaluate(cdp, `${published}.click()`)
    const removeOnX = button('Delete from X')
    await waitUntil('The published X row has its Delete from X action', () => evaluate<boolean>(cdp, `
      Boolean(${removeOnX} && ${removeOnX}.closest('details'))`), 5_000)
    await evaluate(cdp, `${removeOnX}.closest('details').open = true; ${removeOnX}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Deleting on X requires an explicit account confirmation', () => evaluate<boolean>(cdp, `
      ${verifyDialog}?.textContent.includes('@postline_test') && window.xDeleteOperations.length === 0`), 5_000)
    await evaluate(cdp, `${button('Cancel', verifyDialog)}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Cancel leaves the X post alone', () => evaluate<boolean>(cdp, `
      !${verifyDialog} && window.xDeleteOperations.length === 0 && !${removeOnX}.disabled`), 5_000)
    await evaluate(cdp, `${removeOnX}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The reopened X confirmation is ready', () => evaluate<boolean>(cdp, `Boolean(${verifyDialog})`), 5_000)
    await evaluate(cdp, `${button('Delete from X', verifyDialog)}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A confirmed browser deletion preserves Queue history and removes the live link', () => evaluate<boolean>(cdp, `
      window.xDeleteOperations.map(item => item.operation).join(',') === 'prepare,authorize,result'
        && window.xSessionOpens.at(-1)?.title === 'Delete X post'
        && ${queue}.textContent.includes('A reviewed X post') && ${queue}.textContent.includes('Deleted from X')
        && !${queue}.querySelector('a[href="https://x.com/postline_test/status/246811"]')`), 8_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
    await evaluate(cdp, `for (const [key, value] of ${JSON.stringify(queuePrefs)}) {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    }`)
    await evaluate(cdp, `sessionStorage.removeItem('test-x-window-open'); sessionStorage.removeItem('test-x-review-queue'); localStorage.removeItem('test-x-session-handle'); localStorage.removeItem('test-x-session-needs-check'); localStorage.removeItem('test-x-session-needs-layout-check'); localStorage.removeItem('test-x-session-listening-attention')`)
  }
}

async function checkTwitterDmControls(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const fetchInbox = window.fetch.bind(window)
    window.xInboxRequests = []
    window.fetch = (input, options) => {
      const path = new URL(input instanceof Request ? input.url : input, location.href).pathname
      if (path === '/api/postline/inbox') return Promise.resolve(Response.json({ ok: true, data: {
        conversations: [], unreadCount: 0, providers: {
          supported: [], unavailable: [], accounts: [{ id: 47, provider: 'twitter', handle: 'x_fixture' }],
          twitter: {
            accounts: [{ id: 47, handle: 'x_fixture', older: window.xInboxRequests.length === 1 }],
            readUsage: { estimatedUsd: window.xInboxRequests.length * 0.02, limitUsd: 2 }, maxReadUsd: 0.5, replyUsd: 0.015,
          },
        },
      } }))
      if (path === '/api/postline/inbox/sync') {
        const body = JSON.parse(options.body)
        window.xInboxRequests.push(body)
        return Promise.resolve(Response.json({ ok: true, data: { messages: 1 } }))
      }
      return fetchInbox(input, options)
    }
  ` })
  const group = `document.querySelector('[aria-label="X messages for @x_fixture"]')`
  const sync = `Array.from(${group}?.querySelectorAll('button') || []).find(button => button.textContent.trim() === 'Sync X messages')`
  const older = `Array.from(${group}?.querySelectorAll('button') || []).find(button => button.textContent.trim() === 'Load older from X')`
  try {
    await auditPage(`${site}/inbox`, { cdp })
    if (production && !await evaluate<boolean>(cdp, `(async () => {
      const response = await fetch('/inbox', { cache: 'no-store' })
      if (!response.ok) return false
      const html = new DOMParser().parseFromString(await response.text(), 'text/html')
      const panel = html.querySelector('[aria-labelledby="x-inbox-title"]')
      return Boolean(panel?.querySelector('[data-stx-fragment="request:inbox-x-accounts"]'))
        && !panel.querySelector('[data-inbox-x-sync]')
    })()`))
      fail('inbox', 'X messages', 'the initial document shipped the X account actions')
    await waitUntil('Inbox shows the X refresh and projected cost without a paid request', () => evaluate<boolean>(cdp, `
      Boolean(${sync}?.getClientRects().length) && !${older}?.getClientRects().length
      && document.querySelector('[data-x-inbox-cost]')?.textContent.includes('$0.50')
      && window.xInboxRequests.length === 0`), 5_000)
    await evaluate(cdp, `${sync}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Inbox offers the next X history page after syncing', () => evaluate<boolean>(cdp, `
      Boolean(${older}?.getClientRects().length) && !${older}.disabled
      && document.querySelector('[data-x-inbox-cost]')?.textContent.includes('$0.02')`), 5_000)
    await evaluate(cdp, `${older}.click()`)
    await waitUntil('X history uses one paid request and updates the cost', () => evaluate<boolean>(cdp, `
      !${older}?.getClientRects().length && document.querySelector('[data-x-inbox-cost]')?.textContent.includes('$0.04')
      && JSON.stringify(window.xInboxRequests) === '[{"twitter_identity_id":47,"older":false},{"twitter_identity_id":47,"older":true}]'`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkDeferredPublicInbox(cdp: Cdp): Promise<void> {
  await waitUntil('The Public activity control', () => evaluate<boolean>(cdp, `
    document.querySelector('button[aria-controls="inbox-public-activity"]')?.getAttribute('aria-pressed') === 'false'
  `), 5_000)
  if (production && !await evaluate<boolean>(cdp, `
    Boolean(document.querySelector('[data-stx-fragment="request:inbox-public-activity"]'))
      && !document.querySelector('[data-testid="public-inbox"]')
  `))
    throw new Error('The initial Inbox document did not defer Public activity.')
}

async function checkPublicInbox(cdp: Cdp): Promise<void> {
  const fixture = new Database(database)
  try {
    const identity = fixture.query(`INSERT INTO social_identities (uuid, provider, handle, auth_status)
      VALUES (?, 'bluesky', 'inbox-check.example', 'missing') RETURNING id`).get(crypto.randomUUID()) as { id: number }
    fixture.query(`INSERT INTO inbox_mentions (uuid, social_identity_id, remote_id, kind, author, body, url, posted_at)
      VALUES (?, ?, 'browser-check', 'reply', 'fixture-author.example', 'A public reply fixture', ?, CURRENT_TIMESTAMP)`)
      .run(crypto.randomUUID(), identity.id, 'https://bsky.app/profile/fixture-author.example/post/abc')
  }
  finally {
    fixture.close()
  }

  await auditPage(`${site}/inbox`, { cdp })
  await checkDeferredPublicInbox(cdp)
  const sections = `document.querySelectorAll('[aria-label="Inbox sections"] button')`
  const inbox = `document.querySelector('[data-testid="public-inbox"]')`
  await evaluate(cdp, `${sections}[1].focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Inbox opens public replies with the keyboard and loads the saved post', () => evaluate<boolean>(cdp, `
    ${sections}[1].getAttribute('aria-pressed') === 'true'
      && ${sections}[0].getAttribute('aria-pressed') === 'false'
      && !document.querySelector('[aria-label="Conversations"]').getClientRects().length
      && Boolean(${inbox}?.getClientRects().length)
      && ${inbox}?.querySelector('article p')?.textContent === 'A public reply fixture'
      && ${inbox}?.querySelector('article a')?.href === 'https://bsky.app/profile/fixture-author.example/post/abc'
      && Boolean(${inbox}?.querySelector('article time')?.textContent)`), 5000)
  const mark = `${inbox}.querySelector('button[aria-label="Mark as read, activity by fixture-author.example"]')`
  const openReply = `${inbox}.querySelector('button[aria-label="Reply to fixture-author.example"]')`
  await evaluate(cdp, `(() => {
    const original = window.fetch.bind(window)
    let attempts = 0
    window.fetch = (target, options) => {
      if (new URL(target instanceof Request ? target.url : target, location.href).pathname !== '/api/postline/inbox/mentions/read')
        return original(target, options)
      const response = ++attempts === 1
        ? Response.json({ ok: false, error: 'Could not mark this item as read.' }, { status: 422 })
        : original(target, options)
      return new Promise(resolve => {
        window.finishPublicMark = () => {
          window.finishPublicMark = null
          resolve(response)
        }
      })
    }
  })()`)
  const markWithKeyboard = async () => {
    await evaluate(cdp, `${mark}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The selected public activity action announces its pending update', () => evaluate<boolean>(cdp, `
      Boolean(window.finishPublicMark) && ${mark}.disabled && ${mark}.getAttribute('aria-busy') === 'true'
    `), 5_000)
  }
  await markWithKeyboard()
  await evaluate(cdp, `${sections}[1].focus(); window.finishPublicMark()`)
  await waitUntil('A failed read update leaves focus where the reader moved it', () => evaluate<boolean>(cdp, `
    ${inbox}.querySelector('[role=alert]').textContent === 'Could not mark this item as read.'
      && !${mark}.disabled && document.activeElement === ${sections}[1]
  `), 5_000)
  await markWithKeyboard()
  await evaluate(cdp, 'window.finishPublicMark()')
  await waitUntil('Inbox marks the reply as read and focuses the reply action', () => evaluate<boolean>(cdp, `(async () => {
    const payload = await fetch('/api/postline/inbox/mentions').then(response => response.json())
    return !${mark}?.getClientRects().length && document.activeElement === ${openReply}
      && payload.data?.entries?.some(entry => entry.author === 'fixture-author.example' && entry.read)
  })()`), 5000)
  await evaluate(cdp, `(() => {
    const original = window.fetch.bind(window)
    window.publicReplyAttempts = []
    window.fetch = (input, options) => {
      if (new URL(input instanceof Request ? input.url : input, location.href).pathname !== '/api/postline/inbox/mentions/reply')
        return original(input, options)
      window.publicReplyAttempts.push(JSON.parse(options.body))
      if (window.publicReplyAttempts.length === 1)
        return new Promise(resolve => {
          window.rejectPublicReply = () => resolve(Response.json({
            ok: false, error: 'The original post is unavailable.',
          }, { status: 422 }))
        })
      return Promise.resolve(Response.json({ ok: true, data: { postId: 42, status: 'sent' } }))
    }
  })()`)
  const reply = `${inbox}.querySelector('dialog')`
  const submit = `${reply}.querySelector('button[type=submit]')`
  await evaluate(cdp, `${openReply}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Inbox opens the public reply editor and names the receiving account', () => evaluate<boolean>(cdp, `
    ${reply}.open && document.activeElement === ${reply}.querySelector('textarea')
      && ${reply}.querySelector('#public-reply-account').textContent.includes('inbox-check.example')`), 5000)
  await evaluate(cdp, `(() => {
    const text = ${reply}.querySelector('textarea')
    text.value = 'Reply from the browser fixture'
    text.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await waitUntil('The public reply can be sent', () => evaluate<boolean>(cdp, `!${submit}.disabled`), 5000)
  await evaluate(cdp, `${submit}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The public reply button announces the pending send', () => evaluate<boolean>(cdp, `
    Boolean(window.rejectPublicReply) && ${submit}.disabled && ${submit}.getAttribute('aria-busy') === 'true'
      && ${submit}.innerText.trim() === 'Sending…'`), 5000)
  await evaluate(cdp, 'window.rejectPublicReply()')
  await waitUntil('A rejected public reply keeps the authored text', () => evaluate<boolean>(cdp, `
    ${reply}.open && ${reply}.querySelector('[role=alert]').textContent === 'The original post is unavailable.'
      && ${reply}.querySelector('textarea').value === 'Reply from the browser fixture'
      && !${submit}.disabled && ${submit}.getAttribute('aria-busy') === 'false'
      && document.activeElement === ${submit}`), 5000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Inbox confirms the public reply and restores focus', () => evaluate<boolean>(cdp, `
    !${reply}.open && document.activeElement === ${openReply}
      && [...${inbox}.querySelectorAll('[role=status]')].some(el => el.innerText === 'Public reply sent.')
      && window.publicReplyAttempts.length === 2 && window.publicReplyAttempts.every(attempt =>
        Number.isInteger(attempt.id) && attempt.text === 'Reply from the browser fixture')`), 5000)
  await evaluate(cdp, `${sections}[0].focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Inbox returns to direct messages', () => evaluate<boolean>(cdp, `
    ${sections}[0].getAttribute('aria-pressed') === 'true'
      && Boolean(document.querySelector('[aria-label="Conversations"]').getClientRects().length)
      && !${inbox}?.getClientRects().length`), 5000)
  await evaluate(cdp, `${sections}[1].focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Public activity reopens with the saved read state', () => evaluate<boolean>(cdp, `
    ${sections}[1].getAttribute('aria-pressed') === 'true'
      && ${inbox}?.querySelector('article p')?.textContent === 'A public reply fixture'
      && !${mark}?.getClientRects().length`), 5000)
}

async function checkInboxRequestOwnership(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const realFetch = window.fetch.bind(window)
    const older = {}
    const input = { older, loadedThreads: [], readThreads: [], threadFragmentRequests: 0, listFragments: [] }
    window.directMessageFixture = input
    const conversations = [
      { id: 701, provider: 'bluesky', participantHandle: 'first.example', participantName: 'First conversation', unreadCount: 1 },
      { id: 702, provider: 'mastodon', participantHandle: 'second.example', participantName: 'Second conversation', unreadCount: 0 },
    ]
    const archived = new Set()
    const ok = data => Response.json({ ok: true, data })
    const fresh = (id, number, body, direction = 'incoming') => ({
      id: id * 10 + number, provider: id === 701 ? 'bluesky' : 'mastodon', direction, body,
      sentAt: '2026-11-24T12:00:00Z', status: 'sent',
    })
    window.fetch = async (target, options) => {
      const request = new Request(target, options)
      const url = new URL(request.url)
      const fragment = request.headers.get('X-STX-Deferred-Fragment')
      if (fragment?.startsWith('inbox-list-') || fragment === 'inbox-unavailable') input.listFragments.push(fragment)
      if (fragment === 'inbox-conversation'
        && ++input.threadFragmentRequests === 1)
        return new Response(null, { status: 503 })
      if (url.pathname === '/api/postline/inbox') {
        const provider = url.searchParams.get('provider')
        const showingArchived = url.searchParams.get('status') === 'archived'
        if (provider === 'bluesky')
          await new Promise(resolve => { input.finishFirstFilter = resolve })
        return ok({
          conversations: conversations.filter(item => archived.has(item.id) === showingArchived && (!provider || item.provider === provider)),
          providers: { unavailable: [{ provider: 'instagram', reason: 'Fixture unavailable reason' }] },
        })
      }
      if (url.pathname === '/api/postline/inbox/thread') {
        const id = Number(url.searchParams.get('conversation_id'))
        const person = id === 701 ? 'First' : 'Second'
        if (url.searchParams.has('offset')) {
          const failure = await new Promise(resolve => { older[id] = resolve })
          if (failure) return Response.json({ ok: false, error: 'Could not load older messages. Try again.' }, { status: 503 })
          return ok({ messages: [fresh(id, 1, person + ' older message')], olderOffset: null })
        }
        input.loadedThreads.push(id)
        if (input.failedConversation === id)
          return Response.json({ ok: false, error: 'Temporary thread failure' }, { status: 503 })
        const recent = id === 701 ? Array.from({ length: 16 }, (_, index) => fresh(id, index + 10, 'First earlier message ' + index)) : []
        return ok({ messages: [...recent, fresh(id, 2, person + ' latest message')], olderOffset: 1 })
      }
      if (url.pathname === '/api/postline/inbox/read') {
        const { conversation_id: id } = await request.json()
        input.readThreads.push(id)
        const record = conversations.find(item => item.id === id)
        if (record) record.unreadCount = 0
        return ok({})
      }
      if (url.pathname === '/api/postline/inbox/reply') {
        input.sent = await request.json()
        await new Promise(resolve => { input.finishReply = resolve })
        const record = conversations.find(item => item.id === input.sent.conversation_id)
        record.lastMessagePreview = input.sent.body
        record.lastMessageOutgoing = true
        return ok({ message: fresh(record.id, 3, input.sent.body, 'outgoing') })
      }
      if (url.pathname === '/api/postline/inbox/archive') {
        const operation = await request.json()
        input.archiveOperation = operation
        await new Promise(resolve => { input.finishArchive = resolve })
        if (operation.status === 'archived') archived.add(operation.conversation_id)
        else archived.delete(operation.conversation_id)
        return ok({})
      }
      return realFetch(target, options)
    }
  ` })
  const aside = "document.querySelector('[data-testid=inbox-page] aside')"
  const entry = (name: string) => `[...${aside}.querySelectorAll('button')].find(button => button.innerText.includes(${JSON.stringify(name)}))`
  const statusSwitch = `[...${aside}.querySelectorAll('button')].find(button => ['Show archived', 'Show inbox'].includes(button.innerText.trim()))`
  const network = `${aside}.querySelector('select[aria-label=Network]')`
  const thread = "document.querySelector('[data-inbox-thread]')"
  const threadPanel = "document.querySelector('[data-stx-defer-fragment=inbox-conversation]')"
  const retry = `${threadPanel}?.parentElement.querySelector('button[data-deferred-retry]')`
  const older = `[...${thread}.querySelectorAll('button')].find(button => ['Show older messages', 'Loading…'].includes(button.innerText.trim()) && button.getClientRects().length)`
  const editor = "document.querySelector('[data-testid=inbox-page] textarea[aria-label=Reply]')"
  const submit = `${editor}.closest('form').querySelector('button[type=submit]')`
  const activate = async (selector: string) => {
    await waitUntil('The Inbox control is ready', () => evaluate<boolean>(cdp, `Boolean((${selector})?.getClientRects().length && !(${selector}).disabled)`), 5_000)
    await evaluate(cdp, `(${selector}).focus()`)
    await pressKey(cdp, 'Enter', 13)
  }
  const select = async (name: 'First' | 'Second') => {
    await activate(entry(`${name} conversation`))
    await waitUntil(`${name} conversation renders its latest page`, () => evaluate<boolean>(cdp, `
      ${thread}.innerText.includes('${name} latest message')`), 5_000)
  }
  const pressFilter = (provider: string) => evaluate(cdp, `
    (() => { const chooser = ${aside}.querySelector('select[aria-label=Network]')
      chooser.value = ${JSON.stringify(provider)}
      chooser.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
  try {
    await auditPage(`${site}/inbox`, { cdp })
    await waitUntil('Inbox leaves the conversation controls out until selection', () => evaluate<boolean>(cdp, `
      ${threadPanel}?.getAttribute('data-stx-fragment') === 'request:inbox-conversation'
        && !${thread} && !${editor} && window.directMessageFixture.threadFragmentRequests === 0`), 5_000)
    if (production) {
      await waitUntil('Inbox requests conversation rows and the notice when the response supplies them', () => evaluate<boolean>(cdp, `
        ${aside}.innerText.includes('First conversation') && ${aside}.innerText.includes('Fixture unavailable reason')
          && window.directMessageFixture.listFragments.slice().sort().join() === 'inbox-list-results,inbox-unavailable'`), 5_000)
    }
    await activate(entry('First conversation'))
    await waitUntil('Inbox offers a retry when the selected conversation controls fail to load', () => evaluate<boolean>(cdp, `
      Boolean((${retry})?.getClientRects().length) && !${thread}
        && window.directMessageFixture.loadedThreads.includes(701)
        && window.directMessageFixture.threadFragmentRequests === 1`), 5_000)
    await evaluate(cdp, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    if (await evaluate<boolean>(cdp, 'window.directMessageFixture.readThreads.length > 0'))
      throw new Error('A conversation was marked read while its panel could not be shown.')
    await activate(retry)
    await waitUntil('Retry mounts the selected conversation at its newest messages with focus in the panel', () => evaluate<boolean>(cdp, `
      ${thread}?.innerText.includes('First latest message')
        && ${thread}.scrollTop > 0 && ${thread}.scrollHeight - ${thread}.scrollTop - ${thread}.clientHeight <= 1
        && document.activeElement === ${threadPanel}
        && window.directMessageFixture.readThreads.join(',') === '701'
        && window.directMessageFixture.threadFragmentRequests === 2`), 5_000)
    await evaluate(cdp, 'window.directMessageFixture.failedConversation = 702')
    await activate(entry('Second conversation'))
    const threadError = `${thread}.querySelector('[data-stx-error-state]')`
    const threadRetry = `${threadError}?.querySelector('button')`
    await waitUntil('The selected conversation announces a failed message request', () => evaluate<boolean>(cdp, `
      ${threadError}?.getClientRects().length > 0 && ${threadError}.textContent.includes('Temporary thread failure')`), 5_000)
    await evaluate(cdp, 'window.directMessageFixture.failedConversation = null')
    await activate(threadRetry)
    await waitUntil('Retrying messages returns focus to the conversation region', () => evaluate<boolean>(cdp, `
      ${thread}.innerText.includes('Second latest message')
        && document.activeElement === ${thread}.closest('section[aria-label="Conversation"]')`), 5_000)
    await select('First')
    await activate(older)
    await waitUntil('The first conversation requests older messages', () => evaluate<boolean>(cdp, 'Boolean(window.directMessageFixture.older[701])'), 5_000)
    await select('Second')
    await activate(older)
    await waitUntil('The second conversation announces its pending history request', () => evaluate<boolean>(cdp, `
      Boolean(window.directMessageFixture.older[702]) && (${older})?.disabled
        && (${older})?.getAttribute('aria-busy') === 'true' && (${older})?.innerText.trim() === 'Loading…'`), 5_000)
    await evaluate(cdp, `(async () => {
      const fixture = window.directMessageFixture
      fixture.older[701]()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })()`)
    if (!await evaluate<boolean>(cdp, `(${older})?.disabled && !${thread}.innerText.includes('First older message')`))
      throw new Error('A late page from the first conversation changed the second conversation.')
    await evaluate(cdp, 'window.directMessageFixture.older[702](true); delete window.directMessageFixture.older[702]')
    await waitUntil('Older-message errors are announced in the selected conversation', () => evaluate<boolean>(cdp, `
      (${older})?.disabled === false && (${older})?.getAttribute('aria-busy') === 'false'
        && [...document.querySelectorAll('[role=alert]')].some(node =>
          node.innerText.includes('Could not load older messages. Try again.'))`), 5_000)
    await activate(older)
    await waitUntil('The same older page can be retried', () => evaluate<boolean>(cdp, 'Boolean(window.directMessageFixture.older[702])'), 5_000)
    await evaluate(cdp, 'window.directMessageFixture.older[702]()')
    await waitUntil('Only the selected conversation’s older page is appended', () => evaluate<boolean>(cdp, `
      ${thread}.innerText.includes('Second older message') && !${thread}.innerText.includes('First older message')`), 5_000)

    await evaluate(cdp, `${editor}.focus()`)
    await cdp.send('Input.insertText', { text: 'Sent reply' })
    await activate(submit)
    await waitUntil('The reply is sent to the second conversation and the button announces it is busy', () => evaluate<boolean>(cdp, `
      window.directMessageFixture.sent?.conversation_id === 702 && window.directMessageFixture.sent?.body === 'Sent reply'
        && ${submit}.disabled && ${submit}.getAttribute('aria-busy') === 'true' && ${submit}.innerText.trim() === 'Sending…'`), 5_000)
    await evaluate(cdp, `${editor}.focus(); ${editor}.select()`)
    await cdp.send('Input.insertText', { text: 'Next unfinished reply' })
    await select('First')
    await evaluate(cdp, 'window.directMessageFixture.finishReply()')
    await waitUntil('The reply updates the original conversation preview', () => evaluate<boolean>(cdp, `
      (${entry('Second conversation')})?.innerText.includes('Sent reply')`), 5_000)
    await select('Second')
    if (!await evaluate<boolean>(cdp, `${editor}.value === 'Next unfinished reply'`))
      throw new Error('Completing the previous send erased the next draft.')

    const threadAction = (label: string) => `[...document.querySelectorAll('section[aria-label=Conversation] header button')].find(button => button.innerText.trim() === ${JSON.stringify(label)})`
    const archive = threadAction('Archive')
    const restore = threadAction('Restore')
    const archivePending = (id: number, status: 'archived' | 'open') => evaluate<boolean>(cdp, `
      window.directMessageFixture.archiveOperation?.conversation_id === ${id}
        && window.directMessageFixture.archiveOperation?.status === '${status}'
        && Boolean(window.directMessageFixture.finishArchive)`)
    await activate(archive)
    await waitUntil('The second conversation starts archiving', () => archivePending(702, 'archived'), 5_000)
    await select('First')
    await evaluate(cdp, `${network}.focus()`)
    await evaluate(cdp, 'window.directMessageFixture.finishArchive()')
    await waitUntil('Archiving an earlier selection preserves the open thread and focus', () => evaluate<boolean>(cdp, `
      !(${entry('Second conversation')}) && ${thread}.innerText.includes('First latest message')
        && document.activeElement === ${network}`), 5_000)

    await activate(archive)
    await waitUntil('The first conversation starts archiving', () => archivePending(701, 'archived'), 5_000)
    await evaluate(cdp, 'window.directMessageFixture.finishArchive()')
    await waitUntil('Archiving the open conversation focuses the archive switch', () => evaluate<boolean>(cdp, `
      !${thread}.getClientRects().length && document.activeElement === (${statusSwitch})`), 5_000)
    await pressKey(cdp, 'Enter', 13)
    await select('First')
    await activate(restore)
    await waitUntil('The first conversation starts restoring', () => archivePending(701, 'open'), 5_000)
    await evaluate(cdp, 'window.directMessageFixture.finishArchive()')
    await waitUntil('Restoring the open conversation focuses the inbox switch', () => evaluate<boolean>(cdp, `
      !${thread}.getClientRects().length && document.activeElement === (${statusSwitch})`), 5_000)
    await pressKey(cdp, 'Enter', 13)
    await select('First')

    await pressFilter('bluesky')
    await waitUntil('The first filter request is pending', () => evaluate<boolean>(cdp, 'Boolean(window.directMessageFixture.finishFirstFilter)'), 5_000)
    await pressFilter('mastodon')
    await waitUntil('The newer filter displays its result', () => evaluate<boolean>(cdp, `
      !(${entry('First conversation')}) && !${thread}.getClientRects().length`), 5_000)
    await evaluate(cdp, `(async () => {
      window.directMessageFixture.finishFirstFilter()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })()`)
    if (await evaluate<boolean>(cdp, `Boolean(${entry('First conversation')})`))
      throw new Error('An older network filter replaced the current conversation list.')
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkInstagramPagePicker(cdp: Cdp): Promise<void> {
  const state = 'a'.repeat(64)
  const picker = `document.querySelector('[aria-labelledby="instagram-page-choice-title"]')`
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.craft = {
      app: { nativePlatformControls: false },
      capabilities: { nativePlatformControls: false },
      shell: { openExternal: async url => sessionStorage.setItem('test-instagram-browser', url) },
    }
    const send = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (url.pathname === '/api/postline/desktop-network-consent') {
        const request = new Request(input, options)
        const body = await request.json()
        if (body.operation === 'begin' && body.provider === 'instagram' && !body.test)
          return Response.json({ ok: true, data: { id: 'instagram-consent', launchUrl: location.origin + url.pathname + '/launch?ticket=instagram-consent' } })
        if (body.operation === 'result' && body.id === 'instagram-consent')
          return Response.json({ ok: true, data: { state: 'complete', location: '${CHANNELS_PATH}&instagram=choose&instagram_state=${state}' } })
        return Response.json({ ok: false, error: 'Unexpected Instagram consent request' }, { status: 422 })
      }
      if (url.pathname === '/api/postline/bootstrap') {
        const response = await send(input, options)
        if (!response.ok) return response
        const payload = await response.json()
        const instagram = payload.data.providers.find(provider => provider.provider === 'instagram')
        instagram.oauthConfigured = true
        return Response.json(payload)
      }
      if (url.pathname !== '/api/postline/instagram/pages') return send(input, options)
      if (options?.method === 'POST') {
        const selection = JSON.parse(options.body)
        if (selection.state !== '${state}' || selection.page_id !== '701')
          return Response.json({ ok: false, error: 'Unexpected Page selection' }, { status: 422 })
        sessionStorage.setItem('test-instagram-page', selection.page_id)
        return new Promise(resolve => {
          window.releaseInstagramChoice = () => resolve(Response.json({ ok: true, data: { handle: 'second.page' } }))
        })
      }
      if (url.searchParams.get('state') !== '${state}')
        return Response.json({ ok: false, error: 'Missing connection state' }, { status: 422 })
      return Response.json({ ok: true, data: [
        { pageId: '700', pageName: 'First Page', username: 'first.page', igUserId: '9001' },
        { pageId: '701', pageName: 'Second Page', username: 'second.page', igUserId: '9002' },
      ] })
    }
  ` })
  try {
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    const connect = "[...document.querySelectorAll('[data-channel=instagram] button')].find(button => button.textContent.trim() === 'Connect Instagram')"
    await waitUntil('The Mac can request Instagram consent', () => evaluate<boolean>(cdp, `Boolean((${connect})?.getClientRects().length)`), 5_000)
    if (!await evaluate<boolean>(cdp, `
      !${picker}?.checkVisibility()
        && !performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname === '/api/postline/instagram/pages')
    `))
      throw new Error('Channels opened the Instagram Page picker before consent needed it.')
    await evaluate(cdp, `(${connect}).focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The Mac opens Instagram consent in the browser', () => evaluate<boolean>(cdp, `
      Boolean(sessionStorage.getItem('test-instagram-browser')?.includes('/desktop-network-consent/launch?ticket=instagram-consent'))
    `), 5_000)
    await waitUntil('Instagram consent returns to the Channels picker', () => evaluate<boolean>(cdp, `
      location.pathname === '/settings'
        && new URLSearchParams(location.search).get('pane') === 'channels'
        && new URLSearchParams(location.search).get('instagram') === 'choose'
        && new URLSearchParams(location.search).get('instagram_state') === '${state}'
    `), 5_000)
    await waitUntil('The Instagram Page picker shows both authorized Pages', () => evaluate<boolean>(cdp, `
      Boolean(${picker}?.getClientRects().length
        && ${picker}.querySelector('select')?.options[1]?.textContent === 'First Page · @first.page'
        && ${picker}.querySelector('select')?.options[2]?.textContent === 'Second Page · @second.page'
        && ${picker}.querySelector('button[type="submit"]')?.disabled)`), 5_000)
    await evaluate(cdp, `(() => {
      const select = ${picker}.querySelector('select')
      select.value = '701'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    const submit = `${picker}.querySelector('button[type="submit"]')`
    await waitUntil('The chosen Instagram Page can be connected', () => evaluate<boolean>(cdp, `!${submit}.disabled`), 5_000)
    const pickerDocument = await evaluate<number>(cdp, 'performance.timeOrigin')
    await evaluate(cdp, `${submit}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Instagram submits the selected Page and marks the form busy', () => evaluate<boolean>(cdp, `
      sessionStorage.getItem('test-instagram-page') === '701'
        && typeof window.releaseInstagramChoice === 'function'
        && ${picker}?.querySelector('form')?.getAttribute('aria-busy') === 'true'
        && ${submit}?.disabled`), 5_000)
    await evaluate(cdp, 'window.releaseInstagramChoice()')
    await waitUntil('Instagram reloads Channels and clears the Page picker after connecting', () => evaluate<boolean>(cdp, `
      performance.timeOrigin !== ${pickerDocument} && location.pathname === '/settings'
        && new URLSearchParams(location.search).get('pane') === 'channels'
        && !document.querySelector('#instagram-page-choice-title')?.getClientRects().length`), 5_000)
    await waitUntil('Channels announces that Instagram is connected', () => evaluate<boolean>(cdp, `
      [...document.querySelectorAll('[data-workspace-channels] [role="status"]')]
          .some(status => status.getClientRects().length && status.textContent.includes('Instagram connected.'))
    `), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
    await evaluate(cdp, "sessionStorage.removeItem('test-instagram-page'); sessionStorage.removeItem('test-instagram-browser')")
  }
}

async function checkDeferredGeneralSettings(cdp: Cdp): Promise<void> {
  if (!production) return
  const storageKey = 'stx:settings:postline'
  const previous = await evaluate<string | null>(cdp, `localStorage.getItem('${storageKey}')`)
  await evaluate(cdp, `localStorage.removeItem('${storageKey}')`)
  const pane = "document.querySelector('[data-settings-pane=general]')"
  const copy = spanishWorkspace
    ? { failed: 'No se pudo cargar esta sección.', retry: 'Volver a intentar', timezone: 'Zona horaria' }
    : { failed: 'Could not load this pane.', retry: 'Try again', timezone: 'Time zone' }
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const read = window.fetch.bind(window)
    let failed = false
    window.fetch = (input, options) => {
      const request = new Request(input, options)
      if (!failed && request.headers.get('X-STX-Deferred-Fragment') === 'settings-general') {
        failed = true
        return Promise.resolve(new Response(null, { status: 503 }))
      }
      return read(input, options)
    }
  ` })
  try {
    await auditPage(`${site}/settings`, { cdp })
    const retry = `${pane}?.querySelector('button')`
    await waitUntil('Settings selects General by default and reports the failed fragment', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-settings-item=general]')?.getAttribute('aria-selected') === 'true'
        && ${pane}?.getAttribute('data-stx-fragment') === 'request:settings-general'
        && ${pane}?.querySelector('[role=status]')?.textContent === ${JSON.stringify(copy.failed)}
        && ${retry}?.textContent === ${JSON.stringify(copy.retry)}
    `), 12_000)
    await evaluate(cdp, `${retry}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Retry loads the General form and keeps focus in the pane', () => evaluate<boolean>(cdp, `
      ${pane}?.querySelector('[data-setting=workspace-name] input')?.value
        && !${pane}?.hasAttribute('aria-busy') && document.activeElement === ${pane}
    `), 12_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }

  try {
    await evaluate(cdp, `localStorage.setItem('${storageKey}', 'appearance')`)
    await auditPage(`${site}/settings`, { cdp })
    const search = "document.querySelector('[data-settings-search-input]')"
    await waitUntil('A remembered pane leaves General unloaded', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-settings-item=appearance]')?.getAttribute('aria-selected') === 'true'
        && ${pane}?.getAttribute('data-stx-fragment') === 'request:settings-general' && ${pane}.hidden
    `), 12_000)
    await evaluate(cdp, `${search}.focus()`)
    await cdp.send('Input.insertText', { text: copy.timezone })
    const result = `[...document.querySelectorAll('[data-settings-result]')].find(button =>
      button.querySelector('.stx-settings-result-label')?.textContent === ${JSON.stringify(copy.timezone)})`
    await waitUntil('Settings search finds a row in the unopened General pane', () => evaluate<boolean>(cdp, `Boolean((${result})?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `(${result}).focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A keyboard search selection loads and highlights the General row', () => evaluate<boolean>(cdp, `
      Boolean(${pane}?.querySelector('[data-setting=timezone][data-highlight]')?.getClientRects().length)
    `), 12_000)
  }
  finally {
    await evaluate(cdp, previous === null
      ? `localStorage.removeItem('${storageKey}')`
      : `localStorage.setItem('${storageKey}', ${JSON.stringify(previous)})`)
  }
}

async function checkSettingsChannels(cdp: Cdp): Promise<void> {
  const tab = "document.querySelector('[data-settings-item=channels]')"
  const panel = "document.querySelector('[data-settings-pane=channels]')"
  const channels = `${panel}?.querySelector('[data-workspace-channels]')`
  // The earlier notification check leaves its pane selected. Start this flow
  // without a remembered pane, then deliberately set one before the deep link.
  await evaluate(cdp, "localStorage.removeItem('stx:settings:postline')")
  await auditPage(`${site}/settings`, { cdp })
  if (production && !await evaluate<boolean>(cdp, `Array.from(document.styleSheets).some(sheet =>
    sheet.href?.includes('/_stx/css.') && Array.from(sheet.cssRules).some(rule => rule.cssText.includes('--stx-settings-sidebar-width')))`))
    fail('settings', 'styles', 'the document did not load Settings component styles from the served CSS asset')
  await waitUntil('Settings opens General with the Channels pane hidden', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-settings-item=general]')?.getAttribute('aria-selected') === 'true'
      && Boolean(${tab}?.getClientRects().length) && !${channels}?.getClientRects().length
  `), 5_000)
  if (production && !await evaluate<boolean>(cdp, `!${channels} &&
    ${panel}?.getAttribute('data-stx-fragment') === 'request:settings-channels'`))
    fail('settings', 'channels', 'the request-rendered page shipped the inactive Channels controls')
  await evaluate(cdp, `${tab}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Channels loads in the Settings window', () => evaluate<boolean>(cdp, `
    location.pathname === '/settings' && ${tab}.getAttribute('aria-selected') === 'true'
      && Boolean(${channels}?.querySelector('[data-channel=bluesky]')?.getClientRects().length)
      && Boolean(${channels}?.querySelector('[data-network-app=linkedin]')?.getClientRects().length)
  `), 5_000)
  await checkAccessibleControls(cdp, 'settings (channels)')
  await evaluate(cdp, "document.querySelector('[data-settings-item=general]').focus()")
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Settings remembers General before opening the consent link', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-settings-item=general]')?.getAttribute('aria-selected') === 'true'
  `), 5_000)
  await auditPage(`${site}/accounts?linkedin=tested`, { cdp })
  await waitUntil('A channel consent result opens its Settings pane', () => evaluate<boolean>(cdp, `
    location.pathname === '/settings' && ${tab}?.getAttribute('aria-selected') === 'true'
      && [...(${channels}?.querySelectorAll('[role=status]') || [])].some(node => node.innerText.includes('LinkedIn sign-in passed.'))
      && !new URLSearchParams(location.search).has('linkedin')
  `), 5_000)
}

async function checkChannels(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    ${layoutShiftMeasurement}
    const send = window.fetch.bind(window)
    const gate = new Promise(resolve => {
      window.releaseChannels = () => { startLayoutShiftMeasurement(); resolve() }
    })
    const status = { provider: 'bluesky', connected: true, canPublish: true, authStatus: 'connected' }
    let channelNeedsReconnect = false
    let accounts = [
      { ...status, id: 101, handle: 'news.example', isDefault: true, expiresSoon: true, expiresAt: new Date(Date.now() + 172800000).toISOString() },
      { ...status, id: 102, handle: 'radio.example', isDefault: false, expiresSoon: false },
    ]
    window.channelReads = []
    window.fetch = async (input, options) => {
      const request = new Request(input, options)
      const path = new URL(request.url).pathname
      if (request.method === 'GET' && (path === '/api/postline/bootstrap' || path === '/api/postline/network-apps' || path.endsWith('/status') && path.startsWith('/api/postline/'))) window.channelReads.push(path)
      if (path === '/api/postline/bluesky/connect') {
        const form = await request.formData()
        window.manualChannelHandle = form.get('identifier')
        await new Promise(resolve => { window.finishManualChannel = resolve })
        if (window.acceptManualChannel) return Response.json({ ok: true, data: {} })
        return Response.json({ ok: false, error: 'Check the app password and try again.' }, { status: 400 })
      }
      if (path === '/api/postline/accounts/default' || path === '/api/postline/accounts/disconnect') {
        const id = Number((await request.formData()).get('id'))
        await new Promise(resolve => { window.finishAccountUpdate = resolve })
        accounts = path.endsWith('/default') ? accounts.map(account => ({ ...account, isDefault: account.id === id })) : accounts.filter(account => account.id !== id)
        if (path.endsWith('/disconnect')) channelNeedsReconnect = true
        return Response.json({ ok: true })
      }
      if (path !== '/api/postline/bootstrap') return send(input, options)
      await gate
      const response = await send(input, options)
      if (!response.ok) return response
      const payload = await response.json()
      payload.data.accounts = accounts
      payload.data.networkApps = payload.data.networkApps.map(app => app.provider === 'linkedin'
        ? { ...app, configured: true, source: 'settings', clientId: 'test-app', hasSecret: true }
        : app)
      payload.data.providers = payload.data.providers.map(provider => provider.provider === 'bluesky'
        ? { ...provider, ...status, canPublish: !channelNeedsReconnect, handle: accounts.find(account => account.isDefault)?.handle, accounts }
        : provider)
      return Response.json(payload)
    }
  ` })
  try {
    await auditPage(`${site}${CHANNELS_PATH}&linkedin=tested`, { cdp })
    await waitUntil('Channels reports a completed sign-in test', () => evaluate<boolean>(cdp, `
      [...document.querySelectorAll('[role=status]')].some(node => node.textContent.includes('LinkedIn sign-in passed.'))`), 5_000)
    await waitUntil('Channels loading without a disconnected flash', () => evaluate<boolean>(cdp, `
      (() => {
        const loading = document.querySelector('[data-channels-loading]')
        const placeholders = [...(loading?.querySelectorAll(':scope > [aria-hidden=true]') ?? [])]
        return loading?.closest('[aria-busy]')?.getAttribute('aria-busy') === 'true'
          && placeholders.length === 3 && placeholders.every(card => card.getClientRects().length > 0)
          && !document.querySelector('[data-channel]')
      })()`), 5_000)
    await evaluate(cdp, 'document.fonts.ready.then(() => true)')
    await evaluate(cdp, 'window.releaseChannels()')
    const card = "document.querySelector('[data-channel=bluesky]')"
    await waitUntil('The shared channel cards and account health', () => evaluate<boolean>(cdp, `
      document.querySelectorAll('[data-channel]').length === 9
      && ${card}?.innerText.includes('@news.example')
      && ${card}.innerText.includes('Expires in')
      && document.querySelectorAll('[data-network-app]').length === 5`), 5_000)
    const channelBadge = `${card}.querySelector('[data-channel-status] .rounded-pill')`
    await waitUntil('The channel badge shows a connected state', () => evaluate<boolean>(cdp, `
      ${channelBadge}?.textContent.trim() === 'Connected'
        && ${channelBadge}.classList.contains('bg-success-soft')
        && !${channelBadge}.hasAttribute('aria-live')`), 5_000)
    await waitUntil('Only an account that needs attention carries its own badge', () => evaluate<boolean>(cdp, `
      (() => {
        const rows = [...${card}.querySelectorAll('[data-channel-accounts] li')]
        const badge = handle => rows.find(row => row.innerText.includes(handle))?.querySelector('[data-account-attention]')
        const said = [...${card}.querySelectorAll('.rounded-pill')].filter(node => node.getClientRects().length && node.textContent.trim() === 'Connected')
        return said.length === 1
          && badge('@news.example')?.getClientRects().length > 0 && badge('@news.example').innerText.includes('Expires in')
          && badge('@radio.example') && !badge('@radio.example').getClientRects().length
      })()`), 5_000)
    const channelShift = await evaluate<number>(cdp, 'window.readLayoutShiftScore()')
    if (channelShift > 0) fail('accounts', 'channels', `applying the channel response shifted the layout by ${channelShift.toFixed(3)}`)
    const requests = await evaluate<string[]>(cdp, 'window.channelReads')
    if (requests.length !== 1 || requests[0] !== '/api/postline/bootstrap')
      fail('accounts', 'channels', `expected one bootstrap request, saw ${requests.join(', ')}`)

    const twitterApp = `document.querySelector('[data-network-app=twitter]')`
    await evaluate(cdp, `${twitterApp}.querySelector('summary').click()`)
    await waitUntil('Channels shows the current X API read estimate', () => evaluate<boolean>(cdp, `
      ${twitterApp}.querySelector('[data-x-read-usage]')?.getClientRects().length > 0
        && ${twitterApp}.querySelector('[data-x-read-usage]').textContent.includes('Resets at midnight UTC.')`), 5_000)
    await evaluate(cdp, `${twitterApp}.querySelector('summary').click()`)
    const linkedInApp = `document.querySelector('[data-network-app=linkedin]')`
    await evaluate(cdp, `${linkedInApp}.querySelector('summary').click()`)
    await waitUntil('Channels shows the LinkedIn setup guide', () => evaluate<boolean>(cdp, `
      ${linkedInApp}.querySelector('ol').innerText.includes('Sign In with LinkedIn using OpenID Connect')
        && ${linkedInApp}.querySelector('[aria-label="Full LinkedIn setup guide"]')?.href.endsWith('/docs/networks/linkedin.md')`), 5_000)
    const testConnection = `[...${linkedInApp}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Test connection')`
    await waitUntil('The saved network app can be tested', () => evaluate<boolean>(cdp, `
      ${testConnection}?.getClientRects().length > 0 && !(${testConnection}).disabled`), 5_000)
    await evaluate(cdp, `${linkedInApp}.querySelector('[data-app-client-id]').focus()`)
    await cdp.send('Input.insertText', { text: '-unsaved' })
    await waitUntil('The app must be saved before testing changes', () => evaluate<boolean>(cdp, `(${testConnection}).disabled`), 5_000)
    await evaluate(cdp, `${linkedInApp}.querySelector('summary').click()`)

    await evaluate(cdp, `${card}.querySelector('summary').click()`)
    await waitUntil('Channels shows the Bluesky app password guide', () => evaluate<boolean>(cdp, `
      ${card}.querySelector('ol').innerText.includes('Allow access to your direct messages')
        && ${card}.querySelector('[aria-label="Full Bluesky setup guide"]')?.href.endsWith('/docs/networks/bluesky.md')`), 5_000)
    const connectForm = `${card}.querySelector('details form')`
    const connect = `${connectForm}.querySelector('button[type=submit]')`
    await evaluate(cdp, `
      ${connectForm}.elements.identifier.value = 'keyboard.example'
      ${connectForm}.elements.password.value = 'fixture-app-password'
      ${connect}.focus()
    `)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Channels announces a pending manual connection', () => evaluate<boolean>(cdp, `
      Boolean(window.finishManualChannel) && window.manualChannelHandle === 'keyboard.example'
        && ${connect}.disabled && ${connect}.getAttribute('aria-busy') === 'true'
        && ${connect}.innerText.trim() === 'Connecting…'
    `), 5_000)
    await evaluate(cdp, 'window.finishManualChannel()')
    await waitUntil('A refused channel connection can be retried', () => evaluate<boolean>(cdp, `
      ${card}.querySelector('[role=alert]')?.innerText === 'Check the app password and try again.'
        && !${connect}.disabled && ${connect}.getAttribute('aria-busy') === 'false'
    `), 5_000)
    await evaluate(cdp, `
      delete window.finishManualChannel
      window.acceptManualChannel = true
      ${connectForm}.elements.identifier.value = 'keyboard.example'
      ${connectForm}.elements.password.value = 'fixture-app-password'
      ${connect}.focus()
    `)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The retried connection is pending', () => evaluate<boolean>(cdp, 'Boolean(window.finishManualChannel)'), 5_000)
    await evaluate(cdp, 'window.finishManualChannel()')
    await waitUntil('A successful connection folds its form away and keeps focus on the card', () => evaluate<boolean>(cdp, `
      !${card}.querySelector('details').open
        && document.activeElement === ${card}.querySelector('summary')
        && ${card}.querySelector('[role=status]')?.innerText === 'Bluesky connected.'
    `), 5_000)
    await evaluate(cdp, 'window.acceptManualChannel = false')

    const makeDefault = `${card}.querySelector('button[aria-label="Publish to @radio.example by default"]')`
    await evaluate(cdp, `${makeDefault}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Changing the default account identifies the busy row action', () => evaluate<boolean>(cdp, `
      Boolean(window.finishAccountUpdate) && ${makeDefault}.disabled
        && ${makeDefault}.getAttribute('aria-busy') === 'true'
    `), 5_000)
    await evaluate(cdp, 'window.finishAccountUpdate(); delete window.finishAccountUpdate')
    await waitUntil('The new default channel account', () => evaluate<boolean>(cdp, `
      [...${card}.querySelectorAll('li')].find(row => row.innerText.includes('@radio.example'))?.innerText.includes('Default')
      && !${makeDefault}.getClientRects().length`), 5_000)

    const disconnect = `${card}.querySelector('button[aria-label="Disconnect @news.example"]')`
    const disconnectDialog = `${card}.querySelector('dialog')`
    const confirm = `${disconnectDialog}.querySelector('button[type=button]')`
    await evaluate(cdp, `${disconnect}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Disconnect confirmation puts focus on Cancel', () => evaluate<boolean>(cdp, `
      ${disconnectDialog}.open && ${disconnectDialog}.querySelector('h3').innerText.includes('@news.example')
        && document.activeElement === ${disconnectDialog}.querySelector('button[type=submit]')`), 5_000)
    await pressKey(cdp, 'Escape', 27)
    if (!await evaluate<boolean>(cdp, `!${disconnectDialog}.open && document.activeElement === ${disconnect}`))
      fail('accounts', 'channels', 'closing confirmation did not restore focus')
    await pressKey(cdp, 'Enter', 13)
    await evaluate(cdp, `${confirm}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Disconnect confirmation stays busy while the account changes', () => evaluate<boolean>(cdp, `
      Boolean(window.finishAccountUpdate) && ${disconnectDialog}.open
        && ${confirm}.disabled && ${confirm}.getAttribute('aria-busy') === 'true'
    `), 5_000)
    await pressKey(cdp, 'Escape', 27)
    if (!await evaluate<boolean>(cdp, `${disconnectDialog}.open`))
      fail('accounts', 'channels', 'Escape hid the pending disconnect')
    await evaluate(cdp, 'window.finishAccountUpdate()')
    await waitUntil('The disconnected account is removed from its card', () => evaluate<boolean>(cdp, `
      !${disconnect} && ${card}.innerText.includes('@radio.example') && !${card}.querySelector('dialog').open`), 5_000)
    if (await evaluate<number>(cdp, `${card}.innerText.split('@radio.example').length - 1`) !== 1)
      fail('accounts', 'channels', 'a card with one account named it twice')
    await waitUntil('A live channel status change updates the badge text and color', () => evaluate<boolean>(cdp, `
      ${channelBadge}?.textContent.trim() === 'Reconnect'
        && ${channelBadge}.classList.contains('bg-warning-soft')
        && !${channelBadge}.classList.contains('bg-success-soft')`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkCleanupPreview(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const send = window.fetch.bind(window)
    const activeRunKey = 'postline-test-cleanup-active'
    const cleanup = { previews: [], cancelled: false, cancels: 0, statusUnavailable: false, failedStatusReads: 0 }
    window.cleanupTest = cleanup
    const response = data => Response.json({ ok: true, data })
    const progress = () => ({ runId: 'cleanup-fixture', status: cleanup.cancelled ? 'cancelled' : 'running',
      limit: 2, deleted: 0, failed: 0, result: null })
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (url.pathname === '/api/postline/purge/preview') {
        const entry = { scope: url.searchParams.get('scope'), providers: url.searchParams.get('providers') }
        return new Promise(resolve => {
          entry.finish = (matched, previewToken) => {
            const data = { matched, confirmation: 'DELETE ' + matched + ' POSTS', previewToken,
              providers: [{ provider: 'bluesky', handle: 'fixture', supported: true, connected: true, matched }] }
            const reply = response(data)
            reply.json = async () => { entry.read = true; return { ok: true, data } }
            resolve(reply)
          }
          cleanup.previews.push(entry)
        })
      }
      if (url.pathname === '/api/postline/purge') {
        cleanup.submitted = Object.fromEntries(options.body)
        sessionStorage.setItem(activeRunKey, 'true')
        return response(progress())
      }
      if (url.pathname === '/api/postline/purge/status') {
        if (!url.searchParams.has('run')) {
          if (sessionStorage.getItem(activeRunKey)) return response(progress())
          const reply = await send(input, options)
          cleanup.idleStatus = { status: reply.status, cache: reply.headers.get('Cache-Control'), data: (await reply.clone().json()).data }
          return reply
        }
        if (cleanup.statusUnavailable) {
          cleanup.failedStatusReads++
          return Response.json({ ok: false, error: 'Temporarily unavailable.' }, { status: 503 })
        }
        return response(progress())
      }
      if (url.pathname === '/api/postline/purge/cancel') {
        cleanup.cancelRun = options.body.get('run')
        if (++cleanup.cancels === 1)
          return Response.json({ ok: false, error: 'The stop request was not accepted. Try again.' }, { status: 503 })
        cleanup.cancelled = true
        sessionStorage.removeItem(activeRunKey)
        return response(progress())
      }
      return send(input, options)
    }
  ` })
  const card = "document.querySelector('[data-purge-card]')"
  const button = (label: string) => `[...${card}.querySelectorAll('button')].find(button => button.innerText.trim() === ${JSON.stringify(label)})`
  const preview = button('Preview what would be deleted')
  const run = button('Delete permanently')
  const cancel = button('Stop deleting')
  const phrase = `${card}.querySelector('[data-purge-phrase]')`
  const confirmation = `${card}.querySelector('[data-purge-confirmation]')`
  const summary = `${card}.querySelector('[data-purge-summary]')`
  try {
    await auditPage(`${site}${CLEANUP_PATH}`, { cdp })
    await waitUntil('Cleanup becomes available', () => evaluate<boolean>(cdp, `Boolean(${card}?.getClientRects().length)`), 5_000)
    await waitUntil('Idle cleanup is discovered through the signed-in status route', () => evaluate<boolean>(cdp, `
      window.cleanupTest.idleStatus?.status === 200 && window.cleanupTest.idleStatus.data === null
        && window.cleanupTest.idleStatus.cache.includes('no-store')
    `), 5_000)
    await evaluate(cdp, `${card}.querySelector('summary').focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The cleanup preview control is ready', () => evaluate<boolean>(cdp, `Boolean(${preview}?.getClientRects().length)`), 5_000)
    const { nodes } = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
    if (!nodes.some(node => node.role?.value === 'group' && node.name?.value === 'Accounts'))
      throw new Error('The cleanup account controls need a named group.')
    await evaluate(cdp, `${preview}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The first cleanup preview is pending', () => evaluate<boolean>(cdp, 'window.cleanupTest.previews.length === 1'), 5_000)
    for (const scope of ['all', 'tracked']) {
      await evaluate(cdp, `${card}.querySelector('[data-purge-scope][value=${scope}]').focus()`)
      await pressKey(cdp, ' ', 32)
    }
    await evaluate(cdp, `${card}.querySelector('[data-purge-provider][value=linkedin]').focus()`)
    await pressKey(cdp, ' ', 32)
    await waitUntil('Changed cleanup choices release the preview button and keep deletion locked', () => evaluate<boolean>(cdp, `
      ${preview}?.disabled === false && ${run}.disabled && !${summary}.innerText.includes('matched')
    `), 5_000)
    await evaluate(cdp, `${preview}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Cleanup previews the current selection', () => evaluate<boolean>(cdp, `
      window.cleanupTest.previews[1]?.scope === 'tracked'
        && window.cleanupTest.previews[1]?.providers === 'bluesky,twitter,mastodon'
    `), 5_000)
    await evaluate(cdp, "window.cleanupTest.previews[1].finish(2, 'current-preview')")
    await waitUntil('Cleanup shows the current preview results', () => evaluate<boolean>(cdp, `
      ${summary}.innerText === '2 posts matched.' && ${phrase}.innerText === 'DELETE 2 POSTS'
    `), 5_000)
    await evaluate(cdp, "window.cleanupTest.previews[0].finish(5, 'old-preview')")
    await waitUntil('The delayed response reaches the cleanup controller', () => evaluate<boolean>(cdp, 'window.cleanupTest.previews[0].read === true'), 5_000)
    if (!await evaluate<boolean>(cdp, `${summary}.innerText === '2 posts matched.' && ${phrase}.innerText === 'DELETE 2 POSTS'`))
      throw new Error('An earlier cleanup preview replaced the current selection.')

    const authorize = async () => {
      await evaluate(cdp, `${confirmation}.focus()`)
      await cdp.send('Input.insertText', { text: 'DELETE 2 POSTS' })
      await waitUntil('Typing the exact cleanup phrase unlocks confirmation', () => evaluate<boolean>(cdp, `${run}.disabled === false`), 5_000)
    }
    await authorize()
    await evaluate(cdp, `${preview}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A new cleanup preview is pending', () => evaluate<boolean>(cdp, 'window.cleanupTest.previews.length === 3'), 5_000)
    await evaluate(cdp, "window.cleanupTest.previews[2].finish(2, 'confirmed-preview')")
    await waitUntil('A fresh preview requires a new confirmation even if its count is unchanged', () => evaluate<boolean>(cdp, `
      ${summary}.innerText === '2 posts matched.' && ${confirmation}.value === '' && ${run}.disabled
    `), 5_000)
    await authorize()
    await evaluate(cdp, `${run}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const confirm = "[...document.querySelectorAll('[role=alertdialog] button')].find(button => button.textContent.trim() === 'Delete posts')"
    await waitUntil('The cleanup dialog identifies the approved count before starting', () => evaluate<boolean>(cdp, `
      Boolean(${confirm}?.closest('[role=alertdialog]')?.textContent.includes('Delete 2 posts that Postline published'))
        && !window.cleanupTest.submitted
    `), 5_000)
    await evaluate(cdp, `${confirm}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Cleanup starts with the approved selection and preview token', () => evaluate<boolean>(cdp, `
      window.cleanupTest.submitted?.preview_token === 'confirmed-preview' && window.cleanupTest.submitted?.scope === 'tracked'
        && window.cleanupTest.submitted?.providers === 'bluesky,twitter,mastodon'
        && window.cleanupTest.submitted?.confirmation === 'DELETE 2 POSTS'
        && Boolean(${cancel}?.getClientRects().length) && ${run}.getAttribute('aria-busy') === 'true'
    `), 5_000)
    await evaluate(cdp, 'window.cleanupTest.statusUnavailable = true')
    await waitUntil('An unavailable status request leaves Stop available', () => evaluate<boolean>(cdp, `
      window.cleanupTest.failedStatusReads > 0 && ${cancel}?.disabled === false
        && ${card}.querySelector('[data-purge-feedback][role=alert]')?.innerText.includes('Retrying')
    `), 5_000)
    await evaluate(cdp, 'window.cleanupTest.statusUnavailable = false')
    await waitUntil('A successful retry clears the status error', () => evaluate<boolean>(cdp, `
      ${cancel}?.disabled === false && !${card}.querySelector('[data-purge-feedback][role=alert]')?.innerText
    `), 5_000)
    await auditPage(`${site}${CLEANUP_PATH}`, { cdp })
    await waitUntil('Reload opens the cleanup card and resumes the confirmed run', () => evaluate<boolean>(cdp, `
      ${card}?.open && Boolean(${cancel}?.getClientRects().length)
        && ${card}.querySelector('progress[aria-label="Deletion progress"]')?.checkVisibility()
        && ${run}.disabled && ${confirmation}.value === ''
    `), 5_000)
    await evaluate(cdp, `${cancel}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('A refused stop request can be retried while cleanup is running', () => evaluate<boolean>(cdp, `
      window.cleanupTest.cancels === 1 && ${cancel}?.disabled === false
        && ${card}.querySelector('[data-purge-feedback][role=alert]')?.innerText.includes('The stop request was not accepted.')
    `), 5_000)
    await evaluate(cdp, `${cancel}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The canceled cleanup finishes and requires a fresh preview', () => evaluate<boolean>(cdp, `
      window.cleanupTest.cancelRun === 'cleanup-fixture' && ${summary}.innerText === '0 of 2 deleted.'
        && !${cancel}?.getClientRects().length && ${run}.disabled && ${confirmation}.value === ''
    `), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
    await evaluate(cdp, "sessionStorage.removeItem('postline-test-cleanup-active')")
  }
}

async function checkUnreadableNetworkApp(cdp: Cdp): Promise<void> {
  const copy = spanishWorkspace
    ? { status: 'Reemplaza el secreto de cliente', problem: 'Postline no pudo leer el secreto de cliente guardado.', test: 'Probar conexión', saved: 'Se guardó la aplicación de X.' }
    : { status: 'Secret needs replacement', problem: 'Postline could not read the saved client secret.', test: 'Test connection', saved: 'X app saved.' }
  const clientId = 'fixture-unreadable-app'
  const callback = 'https://callback.example.test/api/postline/twitter/callback'
  const app = "document.querySelector('[data-network-app=twitter]')"
  const redirect = `${app}.querySelector('code')`
  const client = `${app}.querySelector('[data-app-client-id]')`
  const secret = `${app}.querySelector('[data-app-client-secret]')`
  const publicClient = `${app}.querySelector('[data-app-public-client]')`
  const retry = `[...(${app}?.querySelectorAll('button') ?? [])].find(button => button.textContent.trim() === ${JSON.stringify(copy.test)})`
  const save = `${app}.querySelector('form button[type=submit]')`
  using fixture = new Database(database)
  await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
  try {
    await evaluate(cdp, `(async () => {
      const response = await fetch('/api/postline/network-apps', {
        method: 'POST',
        body: new URLSearchParams({
          provider: 'twitter', client_id: ${JSON.stringify(clientId)}, client_secret: 'fixture-original-secret', redirect_url: ${JSON.stringify(callback)},
        }),
      })
      if (!response.ok) throw new Error('Could not save the confidential fixture app.')
    })()`)
    fixture.query("UPDATE network_apps SET client_secret = ? WHERE provider = 'twitter' AND client_id = ?")
      .run('enc:v1:fixture-unreadable-ciphertext', clientId)
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('Channels can load the app with an unreadable secret', () => evaluate<boolean>(cdp, `
      ${app}?.querySelector('summary').textContent.includes(${JSON.stringify(copy.status)})`), 5_000)
    await evaluate(cdp, `${app}.querySelector('summary').focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The damaged app can be edited without enabling consent', () => evaluate<boolean>(cdp, `
      ${client}.value === ${JSON.stringify(clientId)} && ${secret}.getClientRects().length > 0
        && ${secret}.value === '' && !${publicClient}.checked && (${retry})?.disabled
        && ${app}.innerText.includes(${JSON.stringify(copy.problem)})
        && ${redirect}.textContent === ${JSON.stringify(callback)}`), 5_000)
    await evaluate(cdp, `${save}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Saving without a replacement reports the error', () => evaluate<boolean>(cdp, `
      ${app}.querySelector('[data-network-app-feedback][role=alert]')?.innerText.includes(${JSON.stringify(copy.problem)})
        && (${retry})?.disabled`), 5_000)
    await evaluate(cdp, `${secret}.focus()`)
    await cdp.send('Input.insertText', { text: 'fixture-replacement-secret' })
    await evaluate(cdp, `${save}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Saving a replacement preserves the callback and restores the connection test', () => evaluate<boolean>(cdp, `
      (${retry})?.disabled === false && ${secret}.value === '' && ${redirect}.textContent === ${JSON.stringify(callback)}
        && ${app}.querySelector('[data-network-app-feedback][role=status]')?.innerText.includes(${JSON.stringify(copy.saved)})`), 5_000)
    const cleared = await evaluate<boolean>(cdp, `(async () => {
      const response = await fetch('/api/postline/network-apps', {
        method: 'POST', body: new URLSearchParams({ provider: 'twitter', client_id: ${JSON.stringify(clientId)}, redirect_url: '' }),
      })
      return response.ok && (await response.json()).data.redirectUrl !== ${JSON.stringify(callback)}
    })()`)
    if (!cleared)
      throw new Error('An explicit blank redirect address did not clear the custom callback.')
  }
  finally {
    fixture.query("DELETE FROM network_apps WHERE provider = 'twitter' AND client_id = ?").run(clientId)
  }
}

async function checkXPublicAppSettings(cdp: Cdp): Promise<void> {
  await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
  const app = "document.querySelector('[data-network-app=twitter]')"
  const secret = `${app}.querySelector('[data-app-client-secret]')`
  const publicClient = `${app}.querySelector('[data-app-public-client]')`
  const test = `[...${app}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Test connection')`
  const save = `${app}.querySelector('form button[type=submit]')`
  const remove = `[...${app}.querySelectorAll('form button')].find(button => button.textContent.trim() === 'Remove')`
  const linkedIn = "document.querySelector('[data-network-app=linkedin]')"
  const linkedInId = `${linkedIn}.querySelector('[data-app-client-id]')`
  const setting = `fetch('/api/postline/network-apps').then(async response => (await response.json()).data.apps.find(app => app.provider === 'twitter'))`
  try {
    await waitUntil('Channels offers the X developer app form', () => evaluate<boolean>(cdp, `Boolean(${app})`), 5_000)
    await evaluate(cdp, `(async () => {
      const response = await fetch('/api/postline/network-apps', {
        method: 'POST', body: new URLSearchParams({ provider: 'twitter', client_id: 'fixture-web', client_secret: 'fixture-web-secret' }),
      })
      if (!response.ok) throw new Error('Could not save the confidential X fixture app.')
    })()`)
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('Channels loads the saved X developer app', () => evaluate<boolean>(cdp, `Boolean(${app})`), 5_000)
    await evaluate(cdp, `${app}.querySelector('summary').click(); ${publicClient}.focus()`)
    await pressKey(cdp, ' ', 32)
    await waitUntil('The public-client option hides the secret field and warns that Save removes it', () => evaluate<boolean>(cdp, `
      ${publicClient}.checked && ${secret}.disabled && !${secret}.getClientRects().length && (${test}).disabled
        && ${app}.innerText.includes('Saving this option removes the stored client secret.')
    `), 5_000)
    await evaluate(cdp, `(() => {
      const send = window.fetch.bind(window)
      let refused = false
      window.fetch = async (target, options) => {
        const path = new URL(target instanceof Request ? target.url : target, location.href).pathname
        const body = options?.body
        if (!(body instanceof FormData) || body.get('provider') !== 'twitter') return send(target, options)
        if (path === '/api/postline/network-apps' && !refused) {
          refused = true
          await new Promise(resolve => { window.releaseAppSave = resolve })
          return Response.json({ ok: false, error: 'The app could not be saved. Try again.' }, { status: 422 })
        }
        if (path === '/api/postline/network-apps/clear')
          await new Promise(resolve => { window.releaseAppRemoval = resolve })
        return send(target, options)
      }
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async address => { window.copiedRedirect = address },
      } })
    })()`)
    const copy = `[...${app}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Copy')`
    await evaluate(cdp, `${copy}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Copy sends the displayed redirect address to the clipboard service', () => evaluate<boolean>(cdp, `
      Boolean(window.copiedRedirect) && window.copiedRedirect === ${app}.querySelector('code')?.textContent
    `), 5_000)

    await evaluate(cdp, `${save}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The pending X app save protects its own form', () => evaluate<boolean>(cdp, `
      Boolean(window.releaseAppSave) && ${save}.disabled && ${save}.getAttribute('aria-busy') === 'true'
        && ${save}.innerText.trim() === 'Saving…' && ${publicClient}.matches(':disabled')
        && !${linkedInId}.matches(':disabled')
    `), 5_000)
    await evaluate(cdp, `${linkedIn}.querySelector('summary').click(); ${linkedInId}.focus()`)
    await cdp.send('Input.insertText', { text: 'another-provider-draft' })
    await evaluate(cdp, 'window.releaseAppSave()')
    await waitUntil('A refused app save preserves both forms and can be retried', () => evaluate<boolean>(cdp, `
      ${app}.querySelector('[data-network-app-feedback][role=alert]')?.innerText.includes('The app could not be saved. Try again.')
        && ${publicClient}.checked && !${publicClient}.matches(':disabled')
        && !${save}.disabled && ${save}.getAttribute('aria-busy') === 'false'
        && ${linkedInId}.value === 'another-provider-draft'
    `), 5_000)
    await evaluate(cdp, `${save}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The saved X public app can be tested', () => evaluate<boolean>(cdp, `
      (${test})?.disabled === false && ${linkedInId}.value === 'another-provider-draft'
    `), 5_000)
    const stored = await evaluate<{ configured: boolean, hasSecret: boolean, publicClient: boolean }>(cdp, setting)
    if (!stored.configured || stored.hasSecret || !stored.publicClient) throw new Error('The X app did not persist its public client configuration.')

    await evaluate(cdp, `${remove}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const confirm = "[...document.querySelectorAll('[role=alertdialog] button')].find(button => button.textContent.trim() === 'Remove app')"
    await waitUntil('Removing the developer app asks for confirmation', () => evaluate<boolean>(cdp, `
      Boolean(${confirm}?.closest('[role=alertdialog]')?.textContent.includes('Remove your X app?'))
    `), 5_000)
    await evaluate(cdp, `${confirm}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The pending removal identifies its own action', () => evaluate<boolean>(cdp, `
      Boolean(window.releaseAppRemoval) && ${remove}.disabled && ${remove}.getAttribute('aria-busy') === 'true'
    `), 5_000)
    await evaluate(cdp, 'window.releaseAppRemoval()')
    await waitUntil('The removed developer app can no longer be tested', () => evaluate<boolean>(cdp, `
      !${remove}?.getClientRects().length && (${test})?.disabled === true
    `), 5_000)
    if ((await evaluate<{ configured: boolean }>(cdp, setting)).configured)
      throw new Error('The removed X app remains configured.')
  }
  finally {
    await evaluate(cdp, `fetch('/api/postline/network-apps/clear', {
      method: 'POST', body: new URLSearchParams({ provider: 'twitter' }),
    })`)
  }
}

async function checkThreadsCleanupSettings(cdp: Cdp): Promise<void> {
  const app = "document.querySelector('[data-network-app=threads]')"
  const permission = `${app}.querySelector('[data-app-threads-cleanup]')`
  const save = `${app}.querySelector('form button[type=submit]')`
  const label = spanishWorkspace ? 'Solicitar permiso de Limpieza de Threads' : 'Request Threads Cleanup permission'
  const settings = '/api/postline/network-apps'
  const read = `fetch('${settings}').then(async response => (await response.json()).data.apps.find(app => app.provider === 'threads')?.threadsCleanup)`
  await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
  await waitUntil('Channels offers the Threads developer app form', () => evaluate<boolean>(cdp, `Boolean(${app})`), 5_000)
  try {
    await evaluate(cdp, `(async () => {
      const response = await fetch('${settings}', {
        method: 'POST', body: new URLSearchParams({ provider: 'threads', client_id: 'threads-cleanup-fixture', client_secret: 'fixture-secret' }),
      })
      if (!response.ok) throw new Error('Could not save the Threads fixture app.')
    })()`)
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('Channels loads the saved Threads developer app', () => evaluate<boolean>(cdp, `Boolean(${app})`), 5_000)
    await evaluate(cdp, `${app}.querySelector('summary').click()`)
    await waitUntil('Threads offers the localized cleanup option, unchecked', () => evaluate<boolean>(cdp, `
      ${permission}.getClientRects().length > 0 && !${permission}.checked
        && ${permission}.closest('label').innerText.includes(${JSON.stringify(label)})
    `), 5_000)
    await evaluate(cdp, `${permission}.focus()`)
    await pressKey(cdp, ' ', 32)
    await evaluate(cdp, `${save}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The Threads cleanup option is persisted', () => evaluate<boolean>(cdp, read), 5_000)
    await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    await waitUntil('Threads cleanup stays checked after reload', () => evaluate<boolean>(cdp, `${permission}?.checked === true`), 5_000)
  }
  finally {
    await evaluate(cdp, `fetch('${settings}/clear', {
      method: 'POST', body: new URLSearchParams({ provider: 'threads' }),
    })`)
  }
}

async function checkDesktopNetworkConsent(cdp: Cdp): Promise<void> {
  const copy = spanishWorkspace
    ? {
        linkedIn: 'Usar el inicio de sesión nativo de LinkedIn con solo el ID de cliente',
        removesSecret: 'Al guardar esta opción se elimina el secreto de cliente almacenado.',
        connect: 'Conectar X', test: 'Probar conexión',
        browser: 'Completa la conexión en tu navegador predeterminado y vuelve a Postline.',
        denied: 'La red no autorizó la conexión. Vuelve a intentarlo desde Canales.',
        tested: 'Se verificó el inicio de sesión en X.',
        connected: 'Se conectó X.',
      }
    : {
        linkedIn: 'Use LinkedIn native sign-in with a client ID only',
        removesSecret: 'Saving this option removes the stored client secret.',
        connect: 'Connect X', test: 'Test connection',
        browser: 'Complete the connection in your default browser, then return to Postline.',
        denied: 'The network did not authorize the connection. Try connecting again from Channels.',
        tested: 'X sign-in passed.',
        connected: 'X connected.',
      }
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.craft = {
      app: { nativePlatformControls: false },
      capabilities: { nativePlatformControls: false },
      shell: { openExternal: async url => { window.consentBrowser = url } },
    }
    window.consentWorkspaceReads = 0
    const send = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const request = new Request(input, options)
      const path = new URL(request.url).pathname
      if (path === '/api/postline/desktop-network-consent') {
        const body = await request.json()
        if (body.operation === 'begin') {
          window.consentStart = body
          window.consentBrowser = ''
          window.consentFinished = ''
          return Response.json({ ok: true, data: {
            id: 'fixture-consent', launchUrl: location.origin + path + '/launch?ticket=fixture-consent',
          } })
        }
        const params = new URLSearchParams({ twitter: window.consentFinished })
        if (window.consentFinished === 'error') params.set('message', ${JSON.stringify(copy.denied)})
        return Response.json({ ok: true, data: !window.consentFinished ? { state: 'pending' }
          : { state: 'complete', location: '${CHANNELS_PATH}&' + params } })
      }
      if (path === '/api/postline/network-apps' && request.method === 'POST') {
        const form = await request.clone().formData()
        if (form.get('provider') === 'linkedin') {
          window.savedLinkedInApp = Object.fromEntries(form)
          return Response.json({ ok: true, data: {} })
        }
      }
      const response = await send(input, options)
      if (path !== '/api/postline/bootstrap' || !response.ok) return response
      window.consentWorkspaceReads++
      const payload = await response.json()
      for (const provider of payload.data.providers) {
        if (provider.provider === 'twitter') provider.oauthConfigured = true
      }
      for (const app of payload.data.networkApps) {
        if (app.provider === 'twitter') Object.assign(app, { configured: true, source: 'settings', clientId: 'fixture-app', hasSecret: true })
        if (app.provider === 'linkedin') Object.assign(app, {
          configured: true, source: 'settings', clientId: 'fixture-linkedin-app',
          allowsPublicClient: true, publicClient: Boolean(window.savedLinkedInApp), hasSecret: !window.savedLinkedInApp,
        })
      }
      return Response.json(payload)
    }
  ` })
  try {
    const report = await auditPage(`${site}${CHANNELS_PATH}`, { cdp })
    for (const error of [...report.errors, ...report.failed]) fail('accounts', 'desktop consent', error)
    const linkedIn = "document.querySelector('[data-network-app=linkedin]')"
    const publicLinkedIn = `${linkedIn}.querySelector('[data-app-public-client]')`
    await waitUntil('The Mac shows the LinkedIn developer app', () => evaluate<boolean>(cdp, `Boolean(${linkedIn})`), 5_000)
    await evaluate(cdp, `${linkedIn}.querySelector('summary').click(); ${publicLinkedIn}.focus()`)
    await pressKey(cdp, ' ', 32)
    await waitUntil('LinkedIn native sign-in hides the secret and describes what saving does', () => evaluate<boolean>(cdp, `
      ${publicLinkedIn}.checked && ${linkedIn}.querySelector('[data-app-client-secret]').disabled
        && ${linkedIn}.innerText.includes(${JSON.stringify(copy.linkedIn)})
        && ${linkedIn}.innerText.includes(${JSON.stringify(copy.removesSecret)})
    `), 5_000)
    await evaluate(cdp, `${linkedIn}.querySelector('button[type=submit]').focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Mac Channels saves the public LinkedIn app using its client ID', () => evaluate<boolean>(cdp, `
      window.savedLinkedInApp?.client_id === 'fixture-linkedin-app'
        && window.savedLinkedInApp?.public_client === '1' && !('client_secret' in window.savedLinkedInApp)
    `), 5_000)
    const connect = `[...document.querySelectorAll('[data-channel=twitter] button')].find(button => button.textContent.trim() === ${JSON.stringify(copy.connect)})`
    const test = `[...document.querySelectorAll('[data-network-app=twitter] button')].find(button => button.textContent.trim() === ${JSON.stringify(copy.test)})`
    const twitterSettings = "document.querySelector('[data-network-app=twitter] summary')"
    const timeOrigin = await evaluate<number>(cdp, 'performance.timeOrigin')
    for (const [result, message] of [['error', copy.denied], ['tested', copy.tested], ['connected', copy.connected]]) {
      const testOnly = result === 'tested'
      const trigger = testOnly ? test : connect
      if (testOnly) {
        await waitUntil('The X developer app settings are visible', () => evaluate<boolean>(cdp, `Boolean(${twitterSettings}?.getClientRects().length)`), 5_000)
        await evaluate(cdp, `${twitterSettings}.focus()`)
        await pressKey(cdp, 'Enter', 13)
      }
      await waitUntil('The X consent control is enabled', () => evaluate<boolean>(cdp, `!${trigger}?.disabled && Boolean(${trigger}?.getClientRects().length)`), 5_000)
      await evaluate(cdp, `(${trigger}).focus()`)
      await pressKey(cdp, 'Enter', 13)
      await waitUntil('The Mac opens consent in the system browser', () => evaluate<boolean>(cdp, `
        window.consentBrowser?.includes('/desktop-network-consent/launch?ticket=fixture-consent')
          && window.consentStart?.provider === 'twitter' && window.consentStart?.test === ${testOnly}
          && (${trigger}).disabled
          && document.querySelector('[data-workspace-channels]').textContent.includes(${JSON.stringify(copy.browser)})
      `), 5_000)
      const reads = await evaluate<number>(cdp, 'window.consentWorkspaceReads')
      await evaluate(cdp, `window.consentFinished = ${JSON.stringify(result)}`)
      await waitUntil('The Postline window displays the consent result', () => evaluate<boolean>(cdp, `
        location.pathname === '/settings' && location.search === '?pane=channels' && performance.timeOrigin === ${timeOrigin}
          && (${trigger})?.disabled === false
          && [...document.querySelectorAll('[role=${result === 'error' ? 'alert' : 'status'}]')].some(node => node.textContent.includes(${JSON.stringify(message)}))
      `), 8_000)
      if (result === 'connected') {
        await waitUntil('The current workspace refreshes after connecting', () => evaluate<boolean>(cdp, `
          window.consentWorkspaceReads > ${reads} && performance.timeOrigin === ${timeOrigin}
        `), 5_000)
      }
    }
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkBrowserPasskey(cdp: Cdp): Promise<void> {
  const copy = spanishWorkspace
    ? {
        passkey: 'Iniciar sesión con una llave de acceso',
        duplicate: 'Este dispositivo ya tiene una llave de acceso para Postline.',
        rateLimited: 'Demasiados intentos con una llave de acceso. Espera un momento o usa tu contraseña.',
      }
    : {
        passkey: 'Sign in with a passkey',
        duplicate: 'This device already has a passkey for Postline.',
        rateLimited: 'Too many passkey attempts. Wait a moment or use your password.',
      }
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send<{ authenticatorId: string }>('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  try {
    const addPasskey = "document.querySelector('[data-setting=passkey-add] button')"
    await auditPage(`${site}/settings`, { cdp })
    await waitUntil('The Account pane', () => evaluate<boolean>(cdp, `Boolean(document.querySelector('[data-settings-item=account]')?.getClientRects().length)`), 5_000)
    await evaluate(cdp, "document.querySelector('[data-settings-item=account]').click()")
    await waitUntil('The Add Passkey button', () => evaluate<boolean>(cdp, `Boolean(${addPasskey}?.getClientRects().length) && !${addPasskey}.disabled`), 5_000)
    await evaluate(cdp, `${addPasskey}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The new passkey in Settings', () => evaluate<boolean>(cdp, "Boolean(document.querySelector('[data-passkey-row]')?.getClientRects().length)"), 10_000)
    await waitUntil('Add Passkey is available after registration', () => evaluate<boolean>(cdp, `!${addPasskey}.disabled`), 5_000)
    await evaluate(cdp, `${addPasskey}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The registered authenticator cannot add a duplicate passkey', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-security-message]')?.textContent === ${JSON.stringify(copy.duplicate)}
        && document.querySelectorAll('[data-passkey-row]').length === 1
        && !${addPasskey}.disabled`), 10_000)
    await evaluate(cdp, "document.querySelector('[data-passkey-row] button').focus()")
    await pressKey(cdp, 'Enter', 13)
    const confirmation = "document.querySelector('[data-security-confirm]')"
    const passwordName = spanishWorkspace ? 'Contraseña' : 'Password'
    await waitUntil('Passkey removal shows the explicitly labelled password field', () => evaluate<boolean>(cdp, `
      Boolean(${confirmation}?.getClientRects().length)
        && ${confirmation}.querySelector('input[type=password]')?.labels?.[0]?.textContent.trim() === ${JSON.stringify(passwordName)}
    `), 5_000)
    const cancel = spanishWorkspace ? 'Cancelar' : 'Cancel'
    await evaluate(cdp, `[...${confirmation}.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(cancel)}).focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Cancelling passkey removal preserves the registered passkey', () => evaluate<boolean>(cdp, `
      !${confirmation}?.getClientRects().length && document.querySelectorAll('[data-passkey-row]').length === 1
    `), 5_000)
    await evaluate(cdp, "document.querySelector('[data-setting=sign-out] button').click()")
    const signIn = `[...document.querySelectorAll('[data-testid=login-page] button[type=button]')].find(button => button.innerText.trim() === ${JSON.stringify(copy.passkey)})`
    await waitUntil('The ready passkey sign-in button after signing out', () => evaluate<boolean>(cdp, `
      location.pathname === '/login' && Boolean(${signIn}?.getClientRects().length)
        && ${signIn}.classList.contains('inline-flex') && !${signIn}.disabled`), 15_000)
    await evaluate(cdp, `(() => {
      const fetchOptions = window.fetch
      window.fetch = (input, options) => {
        if (new URL(input instanceof Request ? input.url : input, location.href).pathname !== '/api/auth/passkeys/authentication/options')
          return fetchOptions.call(window, input, options)
        window.fetch = fetchOptions
        return new Promise(resolve => {
          window.releasePasskeyOptions = () => resolve(Response.json({ error: 'Too many requests from the API fixture' }, { status: 429 }))
        })
      }
    })()`)
    await evaluate(cdp, `${signIn}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Passkey sign-in announces which action is pending', () => evaluate<boolean>(cdp, `
      Boolean(window.releasePasskeyOptions) && ${signIn}.disabled && ${signIn}.getAttribute('aria-busy') === 'true'
        && document.querySelector('[data-testid=login-page] button[type=submit]')?.disabled
        && document.querySelector('[data-testid=login-page] button[type=submit]')?.getAttribute('aria-busy') === 'false'
    `), 5_000)
    await evaluate(cdp, 'window.releasePasskeyOptions()')
    await waitUntil('Passkey rate limiting is announced in the workspace language', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-testid=login-page] [role=alert]')?.textContent === ${JSON.stringify(copy.rateLimited)}
        && !${signIn}.disabled`), 5_000)

    await evaluate(cdp, `(() => {
      const get = navigator.credentials.get
      navigator.credentials.get = () => {
        navigator.credentials.get = get
        return Promise.reject(new DOMException('Prompt dismissed by fixture', 'AbortError'))
      }
    })()`)
    await evaluate(cdp, `${signIn}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Cancelling the passkey prompt keeps sign-in available without an error', () => evaluate<boolean>(cdp, `
      location.pathname === '/login' && !${signIn}.disabled
        && document.querySelector('[data-testid=login-page] [role=alert]')?.textContent === ''`), 5_000)

    await evaluate(cdp, `${signIn}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    try {
      await waitUntil('Passkey sign-in returns to the workspace', () => evaluate<boolean>(cdp, `
        location.pathname === '/composer' && !!document.querySelector('[data-postline-page=composer]')`), 15_000)
    }
    catch (error) {
      const message = await evaluate<string>(cdp, "document.querySelector('[role=alert]')?.textContent?.trim() || ''")
      if (message) throw new Error(`Passkey sign-in reported ${message}`)
      throw error
    }
  }
  finally {
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId })
    await cdp.send('WebAuthn.disable')
  }
}

async function checkPhoneNavigation(cdp: Cdp): Promise<void> {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
  await auditPage(`${site}/queue`, { cdp })
  await waitUntil('The bottom navigation on a phone', () => evaluate<boolean>(cdp, `
    (() => {
      const nav = document.querySelector('[data-postline-mobile-nav]')
      const queue = nav.querySelector('a[href="/queue"]')
      return nav.getBoundingClientRect().bottom === innerHeight && nav.clientWidth === nav.scrollWidth
        && queue.getAttribute('aria-current') === 'page'
        && getComputedStyle(queue).display === 'grid' && queue.getBoundingClientRect().height === 48
    })()`), 5_000)

  await waitUntil('Phone Queue compacts automation drawers and keeps search on one row', () => evaluate<boolean>(cdp, `
    (() => {
      const toggle = document.querySelector('[data-queue-tools-toggle]')
      const slots = document.querySelector('[data-posting-slots]')
      const input = document.getElementById('queue-search')
      const submit = input?.form?.querySelector('button[type="submit"]')
      return Boolean(toggle?.getClientRects().length)
        && toggle.getAttribute('aria-expanded') === 'false'
        && !slots?.getClientRects().length
        && Boolean(input && submit)
        && Math.abs(input.getBoundingClientRect().top - submit.getBoundingClientRect().top) <= 4
    })()`), 5_000)
  await evaluate(cdp, "document.querySelector('[data-queue-tools-toggle]').click()")
  await waitUntil('Tapping Automation on phone Queue expands its drawers', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-queue-tools-toggle]')?.getAttribute('aria-expanded') === 'true'
      && Boolean(document.querySelector('[data-posting-slots]')?.getClientRects().length)
  `), 5_000)
  await evaluate(cdp, "document.querySelector('[data-queue-tools-toggle]').click()")

  const phoneNav = "document.querySelector('[data-postline-mobile-nav]')"
  const queueLink = `${phoneNav}.querySelector('a[href="/queue"]')`
  const inboxLink = `${phoneNav}.querySelector('a[href="/inbox"]')`
  const activeBackground = await evaluate<string>(cdp, `getComputedStyle(${queueLink}).backgroundColor`)
  if (activeBackground === 'rgba(0, 0, 0, 0)' || !await evaluate<boolean>(cdp, `getComputedStyle(${queueLink}).backgroundColor !== getComputedStyle(${inboxLink}).backgroundColor`))
    throw new Error('The active phone navigation link has no background.')
  await evaluate(cdp, `${inboxLink}.click()`)
  await waitUntil('Phone navigation moves both the current-page state and its background', () => evaluate<boolean>(cdp, `
    location.pathname === '/inbox' && ${inboxLink}.getAttribute('aria-current') === 'page'
      && !${queueLink}.hasAttribute('aria-current')
      && getComputedStyle(${inboxLink}).backgroundColor === ${JSON.stringify(activeBackground)}
      && getComputedStyle(${queueLink}).backgroundColor !== ${JSON.stringify(activeBackground)}`), 5_000)
  await evaluate(cdp, `${queueLink}.click()`)
  await waitUntil('Phone navigation returns to Queue', () => evaluate<boolean>(cdp, `
    location.pathname === '/queue' && ${queueLink}.getAttribute('aria-current') === 'page'
      && Boolean(document.querySelector('[aria-label="Queue view"]'))`), 5_000)

  const more = '[aria-controls="workspace-more"]'
  if (production && !await evaluate<boolean>(cdp, `!document.querySelector('[data-mobile-more-links]') && Boolean(
    document.querySelector('#workspace-more [data-stx-fragment="request:workspace-more-links"]'))`))
    fail('queue', 'phone', 'the More dialog shipped unopened navigation')
  await evaluate(cdp, `document.querySelector('${more}').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The More dialog and its focused Close button', () => evaluate<boolean>(cdp, `
    document.querySelector('#workspace-more').open
      && document.querySelector('${more}').getAttribute('aria-expanded') === 'true'
      && document.activeElement.getAttribute('aria-label') === 'Close menu'`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Closing More returns focus', () => evaluate<boolean>(cdp, `
    !document.querySelector('#workspace-more').open
      && document.activeElement.matches('${more}')
      && document.activeElement.getAttribute('aria-expanded') === 'false'`), 5_000)

  await evaluate(cdp, `Array.from(document.querySelectorAll('[aria-label="Queue view"] button')).find(button => button.innerText.includes('Agenda')).click()`)
  await waitUntil('The agenda replaces the month grid', () => evaluate<boolean>(cdp, `
    document.querySelector('[aria-label="Monthly agenda"]').getClientRects().length > 0
      && !document.querySelector('[data-cal-cell]')?.getClientRects().length`), 5_000)
  const zone = await evaluate<string>(cdp, `(async () => {
    const response = await fetch('/api/postline/bootstrap')
    if (!response.ok) throw new Error('Could not read the workspace timezone for the agenda fixture.')
    return (await response.json()).data.workspace.timezone
  })()`)
  // Match the workspace's calendar date even when the browser is still in
  // the previous month. Seed here so a long suite cannot age the fixture.
  const today = wallTimeInZone(new Date(), zone).slice(0, 10)
  const anchor = new Date(`${today}T00:00:00Z`)
  const nextMonth = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 15)).toISOString().slice(0, 10)
  const upcoming = instantFromWallTime(`${nextMonth} 12:00:00`, zone)
  if (!upcoming) throw new Error('Could not schedule the agenda fixture in the workspace timezone.')
  await evaluate(cdp, `(async () => {
    const scheduled_at = ${JSON.stringify(upcoming.toISOString().slice(0, 19).replace('T', ' '))}
    for (let index = 1; index <= 4; index++) {
      const scheduled = await fetch('/api/postline/queue', { method: 'POST', body: new URLSearchParams({ text: 'Phone agenda fixture ' + index, providers: 'bluesky', scheduled_at }) })
      if (!scheduled.ok) throw new Error('Could not create the agenda fixture: ' + await scheduled.text())
    }
  })()`)
  await waitUntil('The agenda is on the workspace’s current month', () => evaluate<boolean>(cdp, `
    Boolean(document.querySelector('[aria-label="Monthly agenda"] time[aria-current="date"][datetime=${JSON.stringify(today)}]'))`), 5_000)
  await evaluate(cdp, `document.querySelector('[aria-label="Queue calendar"] button[aria-label="Next month"]').click()`)
  await waitUntil('All posts scheduled on the same day are available in the agenda', () => evaluate<boolean>(cdp, `
    [...document.querySelectorAll('[aria-label="Monthly agenda"] a')].filter(link => link.textContent.includes('Phone agenda fixture')).length === 4`), 5_000)
  await evaluate(cdp, `Array.from(document.querySelectorAll('[aria-label="Monthly agenda"] a')).find(link => link.textContent.includes('Phone agenda fixture')).scrollIntoView({ block: 'center' })`)
  const agendaScreenshot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(out, 'queue-agenda-phone.png'), Buffer.from(agendaScreenshot.data, 'base64'))

  await evaluate(cdp, `document.querySelector('${more}').click()`)
  await waitUntil('More loads the Analytics link', () => evaluate<boolean>(cdp, `
    (() => {
      const link = document.querySelector('#workspace-more[open] a[href="/analytics"]')
      return link && getComputedStyle(link).display === 'flex' && link.getBoundingClientRect().height >= 44
    })()
  `), 5_000)
  await evaluate(cdp, `document.querySelector('#workspace-more a[href="/analytics"]').click()`)
  await waitUntil('The Analytics view opens and closes the menu', () => evaluate<boolean>(cdp, `
    location.pathname === '/analytics' && !document.querySelector('#workspace-more').open`), 10_000)
  await waitUntil('Analytics explains when there is too little data and fits the phone', () => evaluate<boolean>(cdp, `
    document.querySelector('[aria-labelledby=analytics-chart-title] p')?.textContent.includes('Publish on at least two days')
      && document.querySelector('[aria-labelledby=analytics-chart-title] p').getClientRects().length > 0
      && document.documentElement.scrollWidth - innerWidth <= 1`), 5_000)

  await evaluate(cdp, `document.querySelector('${more}').focus()`)
  await pressKey(cdp, 'Enter', 13)
  const settings = "document.querySelector('#workspace-more[open] a[href=\"/settings\"]')"
  await waitUntil('Settings is available in the phone navigation', () => evaluate<boolean>(cdp, `Boolean(${settings}?.getClientRects().length)`), 5_000)
  if (!await evaluate<boolean>(cdp, `document.querySelector('#workspace-more[open] a[href="/analytics"]')?.getAttribute('aria-current') === 'page'`))
    fail('analytics', 'phone', 'More did not announce Analytics as the current view after client navigation')
  await evaluate(cdp, `${settings}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The phone Settings link loads the Settings document', () => evaluate<boolean>(cdp, `
    location.pathname === '/settings'
      && new URL(performance.getEntriesByType('navigation')[0].name).pathname === '/settings'
      && Boolean(document.querySelector('[data-postline-page=settings]'))
      && !document.querySelector('[data-postline-shell]')
  `), 10_000)

  await auditPage(`${site}/composer`, { cdp })
  const picker = '[data-postline-schedule-picker] [data-date-time-trigger]'
  const actions = '[data-composer-actions]'
  await waitUntil('The composer publishing menu', () => evaluate<boolean>(cdp, `
    Boolean(document.querySelector('${actions} summary')?.getClientRects().length)`), 5_000)
  const timezone = await evaluate<string>(cdp, `(async () => {
    const response = await fetch('/api/postline/bootstrap')
    return (await response.json()).data.workspace.timezone
  })()`)
  await evaluate(cdp, `document.querySelector('${actions} summary').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The composer scheduling picker', () => evaluate<boolean>(cdp, `
    document.querySelector('${picker}')?.getAttribute('aria-expanded') === 'false'`), 5_000)
  await pressKey(cdp, 'Tab', 9)
  await pressKey(cdp, 'Tab', 9)
  await waitUntil('Tab reaches Schedule in the open action menu', () => evaluate<boolean>(cdp, `
    document.querySelector('${actions}').open && document.activeElement === document.querySelector('${picker}')`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The workspace calendar fits at 375 pixels', () => evaluate<boolean>(cdp, `
    (() => {
      const panel = document.querySelector('[data-date-time-panel]')
      const bounds = panel?.getBoundingClientRect()
      return bounds?.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth
        && panel.textContent.includes(${JSON.stringify(timezone)})
        && document.activeElement === panel.querySelector('[data-date-time-clock]')
    })()`), 5_000)
  await evaluate(cdp, `document.querySelector('[data-date-time-preset=hour]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('In an hour schedules the composer post', () => evaluate<boolean>(cdp, `
    !document.querySelector('[data-date-time-panel]')
      && !document.querySelector('${actions}').open
      && document.querySelector('[data-bluesky-publish-label]')?.textContent?.startsWith('Schedule for ')`), 5_000)

  const blog = "document.querySelector('[data-provider-toggle=blog]')"
  const scheduledBody = 'Keyboard scheduling fixture'
  await waitUntil('The phone composer shows only connected or ready publishing channels', () => evaluate<boolean>(cdp, `
    (() => {
      const blogChip = ${blog}
      return Boolean(blogChip?.getClientRects().length)
        && !document.querySelector('[data-provider-toggle="instagram"]')
        && !document.querySelector('[data-provider-toggle="mastodon"]')
    })()`), 5_000)
  await evaluate(cdp, `(() => {
    for (const chip of document.querySelectorAll('[data-provider-toggle][aria-pressed=true]'))
      if (chip !== ${blog}) chip.click()
    if (${blog}.getAttribute('aria-pressed') !== 'true') ${blog}.click()
    const editor = document.querySelector('[data-bluesky-text]')
    editor.value = ${JSON.stringify(scheduledBody)}
    editor.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await pressKey(cdp, 'Enter', 13, 2)
  await waitUntil('Ctrl+Enter saves the chosen publishing time', () => evaluate<boolean>(cdp, `
    document.querySelector('#stx-toast-container')?.textContent.includes('Scheduled. Check the Queue page')`), 5_000)
  const scheduledAt = await evaluate<string | null>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/queue')).json()
    return data.items.find(item => item.status === 'scheduled' && item.body === ${JSON.stringify(scheduledBody)})?.scheduledAt || null
  })()`)
  const delay = scheduledAt ? Date.parse(scheduledAt.replace(' ', 'T') + 'Z') - Date.now() : 0
  if (delay < 58 * 60_000 || delay > 60 * 60_000) throw new Error('Keyboard scheduling did not store the one-hour preset.')
}

async function checkQueueRescheduling(cdp: Cdp): Promise<void> {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  await auditPage(`${site}/queue`, { cdp })
  const fixtures = await evaluate<Array<{ id: number, scheduledAt: string }>>(cdp, `(async () => {
    const posts = []
    for (let day = 1; day <= 5; day++) {
      const scheduledAt = '2099-02-0' + day + ' 15:00:00'
      const response = await fetch('/api/postline/queue', { method: 'POST', body: new URLSearchParams({
        text: 'Bulk move fixture ' + day,
        providers: 'bluesky',
        scheduled_at: scheduledAt,
      }) })
      if (!response.ok) throw new Error('Could not save a bulk move fixture.')
      posts.push({ id: (await response.json()).data.postId, scheduledAt })
    }
    return posts
  })()`)
  const publishBlog = `[...document.querySelectorAll('#queue-results article')]
    .find(row => row.textContent.includes('Keyboard scheduling fixture'))
    ?.querySelector('button.workspace-toolbar-ghost')`
  const gate = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    ${layoutShiftMeasurement}
    localStorage.setItem('postline.queue.view.v2', JSON.stringify('list'))
    localStorage.setItem('postline.queue.tab', JSON.stringify('scheduled'))
    window.queueListRequests = 0
    window.queueListStateRequests = 0
    window.queueInitialRequests = 0
    const gate = new Promise(resolve => { window.releaseQueue = () => { startLayoutShiftMeasurement(); resolve() } })
    const listGate = new Promise(resolve => { window.releaseQueueList = resolve })
    const read = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const fragment = new Headers(options?.headers).get('X-STX-Deferred-Fragment')
      if (fragment === 'queue-list-state') window.queueListStateRequests++
      if (fragment === 'queue-list-results') {
        window.queueListRequests++
        await listGate
      }
      const request = new Request(input, options)
      const pathname = new URL(request.url).pathname
      if (request.method !== 'GET' || !['/api/postline/queue', '/api/postline/system', '/api/postline/alerts'].includes(pathname))
        return read(input, options)
      if (pathname === '/api/postline/queue') window.queueInitialRequests++
      await gate
      const response = await read(input, options)
      if (!response.ok || pathname === '/api/postline/queue') return response
      const payload = await response.json()
      const notice = pathname === '/api/postline/system'
        ? { scheduler: { state: 'never', lastRunAt: null }, paused: false }
        : { unread: 2 }
      return Response.json({ ...payload, data: { ...payload.data, ...notice } })
    }
  ` })
  try {
    const report = await auditPage(`${site}/queue`, { cdp })
    const fragment = `document.querySelector('#queue-results [data-stx-fragment="request:queue-list-results"]')`
    const skeleton = `document.querySelector('#queue-results [data-workspace-list-skeleton]')`
    try {
      await waitUntil('The Queue lists a loading state', () => evaluate<boolean>(cdp, `Boolean(${skeleton}?.getClientRects().length)`), 5_000)
    }
    catch (error) {
      const observed = await evaluate(cdp, `({
        path: location.pathname,
        view: localStorage.getItem('postline.queue.view.v2'),
        skeleton: Boolean(${skeleton}),
        cloaked: Boolean(${skeleton}?.closest('[x-cloak]')),
        initialRequests: window.queueInitialRequests,
        fragmentRequests: window.queueListRequests,
      })`).catch(() => null)
      throw new Error(`${String(error)}. Queue state: ${JSON.stringify(observed)}. Browser errors: ${JSON.stringify(report.errors)}.`)
    }
    if (production && !await evaluate<boolean>(cdp, `window.queueListRequests === 0 && ${fragment}?.childNodes.length === 0`))
      fail('queue', 'startup', 'the list requested row markup before any posts were available')
    const queueTop = "document.getElementById('queue-results').getBoundingClientRect().top"
    const before = await evaluate<number>(cdp, `document.fonts.ready.then(() => ${queueTop})`)
    await evaluate(cdp, 'window.releaseQueue()')
    if (production) {
      await waitUntil('Queue loads the result markup after posts arrive', () => evaluate<boolean>(cdp, `
        window.queueListRequests === 1 && ${fragment}?.childNodes.length === 0 && ${fragment}.getAttribute('aria-busy') === 'true'
          && [...document.querySelectorAll('#queue-results [role=status]')].some(status => status.getClientRects().length > 0)
      `), 5_000)
    }
    // The dev server streams the rows as a deferred fragment too; the gate
    // above holds that request in either mode until it is released.
    await evaluate(cdp, 'window.releaseQueueList()')
    await waitUntil('The scheduled Blog post has a quiet Publish now button', () => evaluate<boolean>(cdp, `
      ${publishBlog}?.textContent.trim() === 'Publish now' && !(${publishBlog}).disabled`), 5_000)
    await waitUntil('The scheduler warning and unread alerts appear', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-scheduler-warning]')?.innerText.includes('the scheduler has not run yet')
        && document.querySelector('[data-attention-link]')?.innerText.includes('2 things need your attention')
    `), 5_000)
    const queueShift = await evaluate<number>(cdp, 'window.readLayoutShiftScore()')
    const after = await evaluate<number>(cdp, queueTop)
    if (queueShift > 0 || before !== after)
      fail('queue', 'startup', `applying the queued posts and notices shifted the layout by ${queueShift.toFixed(6)} and moved the list from ${before} to ${after}px`)
    if (production && !await evaluate<boolean>(cdp, 'window.queueListStateRequests === 0'))
      fail('queue', 'startup', 'the populated list requested the empty or error panel')
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: gate.identifier })
  }
  await evaluate(cdp, `${publishBlog}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Queue button publishes the Blog post', () => evaluate<boolean>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/queue')).json()
    return data.items.some(item => item.body === 'Keyboard scheduling fixture' && item.status === 'published')
  })()`), 5_000)
  const select = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Select posts')`
  const checkboxes = `[...document.querySelectorAll('#queue-results input[type=checkbox][aria-label^="Select Bulk move fixture"]')]`
  if (production && !await evaluate<boolean>(cdp, `!document.querySelector('[data-queue-selection-schedule]') && Boolean(
    document.querySelector('[data-stx-fragment="request:queue-selection-schedule"]'))`))
    fail('queue', 'rescheduling', 'the initial list shipped unopened bulk scheduling controls')
  await waitUntil('Five scheduled posts with the selection control', () => evaluate<boolean>(cdp, `
    ${checkboxes}.length === 5 && ${select}.getClientRects().length > 0
      && ${select}.getAttribute('aria-pressed') === 'false'`), 5_000)
  await evaluate(cdp, `${select}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Keyboard selection exposes its pressed state and row checkboxes', () => evaluate<boolean>(cdp, `
    document.activeElement === ${select}
      && ${select}.getAttribute('aria-pressed') === 'true'
      && ${checkboxes}.every(checkbox => checkbox.getClientRects().length > 0)`), 5_000)
  await evaluate(cdp, `${checkboxes}.forEach(checkbox => checkbox.click())`)
  const clearSelection = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Clear selection')`
  await waitUntil('Selected posts can be cleared', () => evaluate<boolean>(cdp, `
    Boolean(${clearSelection} && !${clearSelection}.disabled)
      && [...document.querySelectorAll('[role=status]')].some(status => status.textContent === '5 selected')`), 10_000)
  await evaluate(cdp, `${clearSelection}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Clearing the selection leaves all five posts available', () => evaluate<boolean>(cdp, `
    ${checkboxes}.length === 5 && ${checkboxes}.every(checkbox => !checkbox.checked) && ${clearSelection}.disabled`), 5_000)
  await evaluate(cdp, `${checkboxes}.forEach(checkbox => checkbox.click())`)
  const move = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Move one week later')`
  await waitUntil('Five posts selected for one move', () => evaluate<boolean>(cdp, `
    ${checkboxes}.every(checkbox => checkbox.checked) && !${move}.disabled
      && [...document.querySelectorAll('[role=status]')].some(status => status.textContent === '5 selected')`), 5_000)
  await evaluate(cdp, `${move}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The bulk rescheduling success notice', () => evaluate<boolean>(cdp, `
    document.querySelector('#stx-toast-container')?.textContent.includes('Moved 5 posts.')`), 5_000)
  const moved = await evaluate<Array<{ id: number, scheduledAt: string }>>(cdp, `(async () => {
    const response = await fetch('/api/postline/queue?limit=500')
    return (await response.json()).data.items
  })()`)
  if (!fixtures.every(post => {
    const expected = new Date(Date.parse(`${post.scheduledAt.replace(' ', 'T')}Z`) + 7 * 86_400_000)
      .toISOString().slice(0, 19).replace('T', ' ')
    return moved.some(item => item.id === post.id && item.scheduledAt === expected)
  })) fail('queue', 'rescheduling', 'one bulk action did not move all five dates by one week')

  await waitUntil('The moved posts can be selected for removal', () => evaluate<boolean>(cdp, `
    ${checkboxes}.length === 5 && ${checkboxes}.every(checkbox => !checkbox.checked && !checkbox.disabled)`), 5_000)
  await evaluate(cdp, `${checkboxes}.forEach(checkbox => checkbox.click())`)
  const deleteSelected = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Delete selected')`
  await evaluate(cdp, `${deleteSelected}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const confirm = `[...document.querySelectorAll('[role=alertdialog] button')].find(button => button.textContent === 'Delete posts')`
  await waitUntil('The bulk removal confirms the selected posts', () => evaluate<boolean>(cdp, `
    ${confirm}?.closest('[role=alertdialog]')?.textContent.includes('Delete 5 posts?')`), 5_000)
  await evaluate(cdp, `${confirm}.click()`)
  await waitUntil('The five posts are removed together', () => evaluate<boolean>(cdp, `
    ${checkboxes}.length === 0 && document.querySelector('#stx-toast-container')?.textContent.includes('5 posts removed from the queue.')`), 5_000)
  await auditPage(`${site}/queue`, { cdp })
  const undo = `document.querySelector('#stx-toast-container button[data-stx-toast-action]')`
  await waitUntil('Undo is available again after reload', () => evaluate<boolean>(cdp, `
    ${undo}?.textContent === 'Undo' && ${checkboxes}.length === 0`), 10_000)
  await evaluate(cdp, `${undo}.click()`)
  await waitUntil('Undo restores the whole batch', () => evaluate<boolean>(cdp, `
    ${checkboxes}.length === 5 && document.querySelector('#stx-toast-container')?.textContent.includes('5 posts restored to the queue.')`), 5_000)

  const day = await evaluate<{ key: string, label: string, zone: string }>(cdp, `(async () => {
    const zone = (await (await fetch('/api/postline/bootstrap')).json()).data.workspace.timezone
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const day = new Date(today + 'T00:00:00Z')
    day.setUTCDate(day.getUTCDate() + 7)
    return { key: day.toISOString().slice(0, 10), label: day.toLocaleDateString('en-US', { timeZone: 'UTC' }), zone }
  })()`)
  const dayPicker = '[data-schedule-day-details]'
  const openDayPicker = `document.querySelector('${dayPicker} summary')`
  const chooseDay = `document.querySelector('${dayPicker} button[aria-label="${day.label}"]')`
  await evaluate(cdp, `${select}.click()
    document.querySelector('input[aria-label^="Select Bulk move fixture 1,"]').click()
  `)
  await waitUntil('The deferred Queue date picker trigger is available', () => evaluate<boolean>(cdp, `Boolean(${openDayPicker}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${openDayPicker}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Queue date picker opens the shared Calendar', () => evaluate<boolean>(cdp, `
    document.querySelector('${dayPicker}')?.open
      && document.querySelector('${dayPicker}').textContent.includes(${JSON.stringify(day.zone)})
      && !!document.querySelector('${dayPicker} button[aria-label="Next month"]')`), 5_000)
  await evaluate(cdp, `if (!${chooseDay}) document.querySelector('${dayPicker} button[aria-label="Next month"]').click()`)
  await waitUntil('The chosen workspace day is available', () => evaluate<boolean>(cdp, `Boolean(${chooseDay} && !${chooseDay}.disabled)`), 5_000)
  await evaluate(cdp, `${chooseDay}.click()`)
  const moveToDate = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Move to date')`
  await waitUntil('The selected calendar date is ready to submit', () => evaluate<boolean>(cdp, `
    !document.querySelector('${dayPicker}').open && ${moveToDate}.type === 'submit' && !${moveToDate}.disabled`), 5_000)
  await evaluate(cdp, `${moveToDate}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The date move completes', () => evaluate<boolean>(cdp, `document.querySelector('#stx-toast-container')?.textContent.includes('Moved 1 post.')`), 5_000)
  const preservesClock = await evaluate<boolean>(cdp, `(async () => {
    const items = (await (await fetch('/api/postline/queue?limit=500')).json()).data.items
    const post = items.find(item => item.id === ${fixtures[0]!.id})
    const at = new Date(post.scheduledAt.replace(' ', 'T') + 'Z')
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: ${JSON.stringify(day.zone)}, year: 'numeric', month: '2-digit', day: '2-digit',
    })
    const time = instant => instant.toLocaleTimeString('en-GB', { timeZone: ${JSON.stringify(day.zone)} })
    const original = new Date(${JSON.stringify(fixtures[0]!.scheduledAt.replace(' ', 'T') + 'Z')})
    return formatter.format(at) === ${JSON.stringify(day.key)} && time(at) === time(original)
  })()`)
  if (!preservesClock) fail('queue', 'schedule picker', 'moving to a calendar day changed the post’s workspace clock time')
}

async function checkQueueCalendar(cdp: Cdp): Promise<void> {
  const fixture = await evaluate<{ id: number, from: string, to: string }>(cdp, `(async () => {
    const saved = await fetch('/api/postline/settings/workspace', { method: 'POST', body: new URLSearchParams({ timezone: 'UTC' }) })
    if (!saved.ok) throw new Error('Could not use UTC for the calendar check.')
    const start = new Date()
    start.setUTCHours(15, 0, 0, 0)
    start.setUTCDate(start.getUTCDate() + 7 - start.getUTCDay())
    const from = start.toISOString().slice(0, 10)
    const to = new Date(start.getTime() + 2 * 86_400_000).toISOString().slice(0, 10)
    const response = await fetch('/api/postline/queue', { method: 'POST', body: new URLSearchParams({
      text: 'Move this calendar post', providers: 'bluesky', scheduled_at: from + ' 15:00:00',
    }) })
    if (!response.ok) throw new Error('Could not schedule the calendar fixture.')
    const pending = await fetch('/api/postline/queue', { method: 'POST', body: new URLSearchParams({
      text: 'Restore this calendar post', providers: 'bluesky', scheduled_at: from + ' 16:00:00',
    }) })
    if (!pending.ok) throw new Error('Could not schedule the Calendar Undo fixture.')
    const { data: { postId } } = await pending.json()
    const removal = await fetch('/api/postline/queue/delete', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [postId] }),
    })
    if (!removal.ok) throw new Error('Could not remove the Calendar Undo fixture.')
    return { id: (await response.json()).data.postId, from, to }
  })()`)
  const savedView = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.setItem('postline.queue.view.v2', JSON.stringify('calendar'))
    localStorage.setItem('postline.queue.tab', JSON.stringify('scheduled'))
    window.queueListRequests = 0
    window.queueListDataRequests = 0
    const read = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      if (new Headers(options?.headers).get('X-STX-Deferred-Fragment') === 'queue-list-results') window.queueListRequests++
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (url.pathname === '/api/postline/queue' && url.searchParams.has('calendar_from') && !window.allowCalendarRead)
        return Response.json({ ok: false, error: 'Temporary calendar failure' }, { status: 503 })
      if (url.pathname === '/api/postline/queue' && !url.searchParams.has('calendar_from') && (options?.method ?? 'GET') === 'GET')
        window.queueListDataRequests++
      return read(input, options)
    }
  ` })
  try {
    await auditPage(`${site}/queue`, { cdp })
    if (production) {
      if (!await evaluate<boolean>(cdp, `window.queueListRequests === 0
        && document.querySelector('[data-stx-fragment="request:queue-list-results"]')?.childNodes.length === 0`))
        fail('queue', 'calendar', 'restoring Calendar requested the hidden list results')
    }
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: savedView.identifier })
  }
  const calendar = `document.querySelector('section[aria-label="Queue calendar"]')`
  const calendarError = `${calendar}.querySelector('[data-stx-error-state]')`
  const calendarRetry = `${calendarError}?.querySelector('button')`
  await waitUntil('Calendar announces a failed read', () => evaluate<boolean>(cdp, `
    ${calendarError}?.getClientRects().length > 0 && ${calendarError}.textContent.includes('Temporary calendar failure')`), 5_000)
  await evaluate(cdp, `window.allowCalendarRead = true; ${calendarRetry}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Calendar retry restores the dates and retains focus in the calendar', () => evaluate<boolean>(cdp, `
    !${calendarError}?.getClientRects().length && ${calendar}.querySelector('[data-calendar-date]')
      && document.activeElement === ${calendar}`), 5_000)

  const undo = "document.querySelector('#stx-toast-container button[data-stx-toast-action]')"
  await waitUntil('Calendar restores the pending Undo notice', () => evaluate<boolean>(cdp, `${undo}?.textContent === 'Undo'`), 5_000)
  await evaluate(cdp, `${undo}.click()`)
  await waitUntil('Undo restores the post from the Calendar view', () => evaluate<boolean>(cdp, `
    document.querySelector('#stx-toast-container')?.textContent.includes('Post restored to the queue.')
  `), 5_000)
  if (!await evaluate<boolean>(cdp, 'window.queueListDataRequests === 0'))
    fail('queue', 'calendar', 'opening Calendar or undoing a removal requested the hidden list data')

  const viewButton = (label: string) => `[...document.querySelectorAll('[aria-label="Queue view"] button')].find(button => button.textContent.trim() === ${JSON.stringify(label)})`
  await evaluate(cdp, `${viewButton('List')}.click()`)
  await waitUntil('Opening List fetches its data once and shows the restored post', () => evaluate<boolean>(cdp, `
    window.queueListDataRequests === 1
      && document.getElementById('queue-results')?.innerText.includes('Restore this calendar post')
  `), 5_000)
  await evaluate(cdp, `${viewButton('Calendar')}.click()`)

  const week = `[...document.querySelectorAll('[aria-label="Calendar period"] button')].find(button => button.textContent === 'Week')`
  await waitUntil('The Calendar period controls', () => evaluate<boolean>(cdp, `Boolean(${week}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${week}.click()`)
  await waitUntil('Seven days in the week grid', () => evaluate<boolean>(cdp, `
    ${week}.getAttribute('aria-pressed') === 'true'
      && document.querySelectorAll('[data-calendar-date]').length === 7
      && !!document.querySelector('[aria-label="Next week"]')`), 5_000)
  const nextWeek = `document.querySelector('button[aria-label="Next week"]')`
  const tip = `document.getElementById(${nextWeek}?.getAttribute('aria-describedby') || '')`
  await evaluate(cdp, `${nextWeek}.focus()`)
  await waitUntil('Next week shows its current tooltip on keyboard focus', () => evaluate<boolean>(cdp, `
    Boolean(${tip}?.getClientRects().length) && ${tip}.textContent.trim() === 'Next week'`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escape dismisses the calendar tooltip and keeps focus', () => evaluate<boolean>(cdp, `
    !${tip}?.getClientRects().length && document.activeElement === ${nextWeek}`), 5_000)
  await pressKey(cdp, 'Enter', 13)

  const source = `[...document.querySelectorAll('[data-calendar-date="${fixture.from}"] a[draggable=true]')].find(link => link.textContent.includes('Move this calendar post'))`
  const target = `document.querySelector('[data-calendar-date="${fixture.to}"]')`
  await waitUntil('The scheduled post in next week’s calendar', () => evaluate<boolean>(cdp, `Boolean(${source}) && Boolean(${target})`), 5_000)
  const accepted = await evaluate<boolean>(cdp, `(() => {
    const post = ${source}
    const day = ${target}
    const dataTransfer = new DataTransfer()
    const options = { dataTransfer, bubbles: true, cancelable: true }
    post.dispatchEvent(new DragEvent('dragstart', options))
    const allowed = !day.dispatchEvent(new DragEvent('dragover', options))
    day.dispatchEvent(new DragEvent('drop', options))
    return allowed
  })()`)
  if (!accepted) fail('queue', 'calendar', 'the calendar did not accept a scheduled post dropped on a future date')
  await waitUntil('The moved post reappears on its new calendar day', () => evaluate<boolean>(cdp, `
    !${source} && ${target}?.textContent.includes('Move this calendar post')`), 10_000)
  const newTime = await evaluate<string>(cdp, `(async () => {
    const response = await fetch('/api/postline/queue?limit=500')
    return (await response.json()).data.items.find(item => item.id === ${fixture.id})?.scheduledAt
  })()`)
  if (newTime !== `${fixture.to} 15:00:00`)
    fail('queue', 'calendar', 'the dropped post lost its scheduled clock time')

  const today = new Date().toISOString().slice(0, 10)
  const todayButton = `[...document.querySelectorAll('[aria-label="Queue calendar"] button')].find(button => button.textContent.trim() === 'Today')`
  await evaluate(cdp, `${todayButton}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Today returns to the current week from the keyboard', () => evaluate<boolean>(cdp, `
    Boolean(document.querySelector('[data-calendar-date="${today}"]')?.getClientRects().length)
  `), 5_000)

  const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${today}T00:00:00Z`))
  const checkTodayLinkName = async (layout: string): Promise<void> => {
    const { nodes } = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
    const links = nodes.filter(node => !node.ignored && node.role?.value === 'link'
      && node.name?.value === `Schedule a post on ${fullDate}`)
    if (links.length !== 1)
      fail('queue', layout, 'the schedule link did not expose the full date exactly once')
  }
  const calendarToday = `document.querySelector('[data-calendar-date="${today}"] [data-cal-day]')`
  await waitUntil('The calendar link marks the current date', () => evaluate<boolean>(cdp, `
    ${calendarToday}?.getAttribute('aria-current') === 'date'`), 5_000)
  await checkTodayLinkName('calendar')

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
  try {
    await waitUntil('The weekly agenda on a phone', () => evaluate<boolean>(cdp, `(() => {
      const agenda = document.querySelector('[aria-label="Weekly agenda"]')
      return agenda?.getClientRects().length && agenda.querySelectorAll('[role=listitem]').length === 7
        && document.documentElement.scrollWidth - innerWidth <= 1
    })()`), 5_000)
    await checkTodayLinkName('agenda')
    const agendaToday = `document.querySelector('[aria-label="Weekly agenda"] time[datetime="${today}"] + a')`
    await evaluate(cdp, `${agendaToday}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The agenda link opens Composer for the named date', () => evaluate<boolean>(cdp, `
      location.pathname === '/composer' && new URLSearchParams(location.search).get('schedule') === ${JSON.stringify(today)}
    `), 5_000)
    await waitUntil('Composer starts the selected date at nine in the workspace time zone', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-bluesky-publish-label]')?.textContent.includes('9:00 AM')
    `), 5_000)
  }
  finally {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  }
}

async function checkQueueTargetStatuses(cdp: Cdp): Promise<void> {
  const subject = 'Queue per-destination status fixture'
  const rejection = 'The destination refused the post.'
  const expected = spanishWorkspace
    ? { sent: 'Bluesky · enviado', failed: 'Mastodon @failed@example.test · error', waiting: 'Mastodon @pending@example.test · sin enviar' }
    : { sent: 'Bluesky · sent', failed: 'Mastodon @failed@example.test · failed', waiting: 'Mastodon @pending@example.test · not sent' }
  const queueSettings = { 'postline.queue.view.v2': 'list', 'postline.queue.tab': 'attention' }
  const savedSettings = await evaluate<Array<[string, string | null]>>(cdp, `
    ${JSON.stringify(Object.keys(queueSettings))}.map(key => [key, localStorage.getItem(key)])
  `)
  const id = await evaluate<number>(cdp, `(async () => {
    const response = await fetch('/api/postline/queue', { method: 'POST', body: new URLSearchParams({
      text: ${JSON.stringify(subject)}, providers: 'bluesky',
    }) })
    if (!response.ok) throw new Error('Could not create the per-destination Queue fixture.')
    return (await response.json()).data.postId
  })()`)
  using fixture = new Database(database)
  const identityIds: number[] = []
  try {
    fixture.transaction(() => {
      fixture.query("UPDATE posts SET status = 'published', published_at = CURRENT_TIMESTAMP WHERE id = ?").run(id)
      fixture.query("UPDATE post_targets SET status = 'published' WHERE post_id = ?").run(id)
      const identity = fixture.query<{ id: number }, [string, string, string]>(`
        INSERT INTO social_identities (uuid, provider, handle, external_id, auth_status, access_token)
        VALUES (?, 'mastodon', ?, ?, 'connected', 'fixture-token') RETURNING id
      `)
      const failedAccount = identity.get(crypto.randomUUID(), '@failed@example.test', 'https://failed.example.test')!
      const pendingAccount = identity.get(crypto.randomUUID(), '@pending@example.test', 'https://pending.example.test')!
      identityIds.push(failedAccount.id, pendingAccount.id)
      const target = fixture.query(`
        INSERT INTO post_targets (uuid, post_id, provider, status, created_at, failure_reason, social_identity_id)
        VALUES (?, ?, 'mastodon', ?, CURRENT_TIMESTAMP, ?, ?)
      `)
      target.run(crypto.randomUUID(), id, 'failed', rejection, failedAccount.id)
      target.run(crypto.randomUUID(), id, 'draft', null, pendingAccount.id)
    })()
    await evaluate(cdp, `Object.entries(${JSON.stringify(queueSettings)}).forEach(([key, value]) => {
      localStorage.setItem(key, JSON.stringify(value))
    })`)
    await auditPage(`${site}/queue`, { cdp })
    const row = `[...document.querySelectorAll('#queue-results article')].find(row => row.textContent.includes(${JSON.stringify(subject)}))`
    try {
      await waitUntil('Queue shows a status in text for each destination', () => evaluate<boolean>(cdp, `(() => {
        const row = ${row}
        return ['sent', 'failed', 'waiting'].every(state => {
          const chip = row?.querySelector('[data-target-chip][data-state="' + state + '"]')
          return chip?.getClientRects().length && chip.textContent.trim() === ${JSON.stringify(expected)}[state]
        }) && row.textContent.includes(${JSON.stringify(`Mastodon @failed@example.test: ${rejection}`)})
          && document.querySelector('#queue-tab-attention')?.getAttribute('data-tone') === 'danger'
      })()`), 5_000)
    }
    catch (error) {
      const observed = await evaluate(cdp, `(() => {
        const row = ${row}
        return {
          tab: document.querySelector('[data-queue-tab][aria-selected=true]')?.id,
          row: row?.innerText,
          chips: [...(row?.querySelectorAll('[data-target-chip]') ?? [])].map(chip => [chip.dataset.state, chip.textContent.trim()]),
        }
      })()`)
      throw new Error(`${String(error)}. Queue state: ${JSON.stringify(observed)}`)
    }
    const { nodes } = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
    for (const label of Object.values(expected)) {
      if (!nodes.some(node => !node.ignored && node.role?.value === 'StaticText' && node.name?.value === label))
        fail('queue', 'accessibility', `the status text “${label}” was absent from the accessibility tree`)
    }
  }
  finally {
    fixture.query('DELETE FROM post_targets WHERE post_id = ?').run(id)
    fixture.query('DELETE FROM posts WHERE id = ?').run(id)
    for (const identityId of identityIds) fixture.query('DELETE FROM social_identities WHERE id = ?').run(identityId)
    await evaluate(cdp, `${JSON.stringify(savedSettings)}.forEach(([key, value]) => {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    })`)
  }
}

async function checkPostingSlots(cdp: Cdp): Promise<void> {
  await auditPage(`${site}/queue`, { cdp })
  const panel = "document.querySelector('[data-posting-slots]')"
  const form = `${panel}.querySelector('[data-posting-slot-form]')`
  if (production && !await evaluate<boolean>(cdp, `!${form} &&
    Boolean(${panel}.querySelector('[data-stx-fragment="request:queue-posting-slots"]'))`))
    fail('queue', 'posting slots', 'the request-rendered page shipped the closed posting slot controls')
  await evaluate(cdp, `${panel}.querySelector('summary').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Posting slots open from the keyboard', () => evaluate<boolean>(cdp, `
    ${panel}?.open && ${form}.querySelector('option[value=blog]') && ${form}.getClientRects().length > 0`), 5_000)
  await checkAccessibleControls(cdp, 'queue posting slots')
  const timezone = await evaluate<string>(cdp, `(async () => {
    return (await (await fetch('/api/postline/posting-slots')).json()).data.timezone
  })()`)
  const from = new Date()
  const day = new Date(wallTimeInZone(from, timezone).slice(0, 10) + 'T00:00:00Z')
  const weekday = (day.getUTCDay() + 2) % 7
  const expected = nextPostingSlot([{ provider: 'blog', weekday, minute: 555 }], timezone, from, new Set())
  await evaluate(cdp, `
    ${form}.elements.provider.value = 'blog'
    ${form}.elements.weekday.value = '${weekday}'
    ${form}.elements.time.value = '09:15'
    ${form}.requestSubmit()
  `)
  await waitUntil('The weekly time is saved and displayed', () => evaluate<boolean>(cdp, `
    ${panel}.querySelector('[role=status]')?.innerText === 'Posting slot saved.'
      && ${panel}.querySelector('li')?.innerText.includes('Blog')
      && ${panel}.querySelector('li')?.innerText.includes('09:15')`), 5_000)

  await auditPage(`${site}/composer`, { cdp })
  const actions = "document.querySelector('[data-composer-actions]')"
  const blog = "document.querySelector('[data-provider-toggle=blog]')"
  const body = 'Weekly posting slot fixture'
  await waitUntil('Composer has a Blog channel', () => evaluate<boolean>(cdp, `Boolean(${blog})`), 5_000)
  await evaluate(cdp, `(() => {
    for (const chip of document.querySelectorAll('[data-provider-toggle][aria-pressed=true]'))
      if (chip !== ${blog}) chip.click()
    if (${blog}.getAttribute('aria-pressed') !== 'true') ${blog}.click()
    const editor = document.querySelector('[data-bluesky-text]')
    editor.value = ${JSON.stringify(body)}
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    ${actions}.querySelector('summary').click()
  })()`)
  const add = `[...${actions}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Add to queue')`
  await waitUntil('The publishing menu can add the selected post to the queue', () => evaluate<boolean>(cdp, `
    Boolean((${add})?.getClientRects().length && !(${add}).disabled)
  `), 5_000)
  await evaluate(cdp, `(${add}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Add to queue schedules the post for the weekly time', () => evaluate<boolean>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/queue')).json()
    return data.items.some(item => item.body === ${JSON.stringify(body)} && item.status === 'scheduled'
      && item.scheduledAt === ${JSON.stringify(expected)})
  })()`), 5_000)
}

async function checkRecurringPosts(cdp: Cdp): Promise<void> {
  const title = 'Recurring post keyboard fixture'
  const labels = spanishWorkspace
    ? { drafts: 'Borradores', view: 'Vista de la cola', list: 'Lista', menu: 'Más acciones de la publicación', repeat: 'Repetir…', monthly: 'mensual', paused: 'En pausa', pause: 'Pausar', resume: 'Reanudar', edit: 'Editar programación' }
    : { drafts: 'Drafts', view: 'Queue view', list: 'List', menu: 'More post actions', repeat: 'Repeat…', monthly: 'monthly', paused: 'Paused', pause: 'Pause', resume: 'Resume', edit: 'Edit schedule' }
  const namedButton = (scope: string, name: string) => `[...${scope}.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(name)})`
  const draftsTab = `[...document.querySelectorAll('[data-queue-tab]')].find(tab => tab.textContent.includes(${JSON.stringify(labels.drafts)}))`
  await evaluate(cdp, `(async () => {
    const response = await fetch('/api/postline/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: ${JSON.stringify(title)}, providers: 'blog' }) })
    if (!response.ok) throw new Error('Could not create the recurring post fixture.')
  })()`)
  await auditPage(`${site}/queue`, { cdp })
  const panel = "document.querySelector('[data-recurring-posts]')"
  const dialog = "document.querySelector('[data-recurring-dialog]')"
  if (production && !await evaluate<boolean>(cdp, `!${dialog} &&
    Boolean(${panel}.querySelector('[data-stx-fragment="request:queue-recurring-posts"]'))`))
    fail('queue', 'recurring posts', 'the request-rendered page shipped the closed recurring post controls')
  await waitUntil('Queue has a Drafts tab', () => evaluate<boolean>(cdp, `
    Boolean(${draftsTab})`), 5_000)
  const view = `document.querySelector(${JSON.stringify(`[aria-label="${labels.view}"]`)})`
  await evaluate(cdp, `
    ${namedButton(view, labels.list)}?.click()
    ;(${draftsTab}).click()
  `)
  const row = `[...document.querySelectorAll('[data-postline-page=queue] article')].find(row => row.innerText.includes(${JSON.stringify(title)}))`
  await waitUntil('The draft is available to repeat', () => evaluate<boolean>(cdp, `Boolean(${row}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${row}.querySelector(${JSON.stringify(`[aria-label="${labels.menu}"]`)}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  await evaluate(cdp, `${namedButton(row, labels.repeat)}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The repeat dialog opens for the selected draft', () => evaluate<boolean>(cdp, `
    ${dialog}.open && ${dialog}.textContent.includes(${JSON.stringify(title)})`), 5_000)
  await checkAccessibleControls(cdp, 'queue repeat dialog')
  const timezone = await evaluate<string>(cdp, `document.querySelector('#recurring-zone').textContent`)
  const startAt = wallTimeInZone(new Date(Date.now() + 172_800_000), timezone).slice(0, 16).replace(' ', 'T')
  await evaluate(cdp, `
    ${dialog}.querySelector('[name=interval]').value = 'monthly'
    ${dialog}.querySelector('[name=startAt]').value = ${JSON.stringify(startAt)}
    ${dialog}.querySelector('button[type=submit]').focus()
  `)
  await pressKey(cdp, 'Enter', 13)
  const rule = `${panel}.querySelector('[data-recurring-rule]')`
  await waitUntil('The next monthly repeat is listed', () => evaluate<boolean>(cdp, `
    !${dialog}.open && ${panel}.open && ${rule}?.textContent.includes(${JSON.stringify(title)})
      && ${rule}.textContent.includes(${JSON.stringify(labels.monthly)}) && ${rule}.textContent.includes('Blog')`), 5_000)
  const pause = namedButton(rule, labels.pause)
  const resume = namedButton(rule, labels.resume)
  const paused = `${rule}?.innerText.includes(${JSON.stringify(labels.paused)})`
  await evaluate(cdp, `(() => {
    const send = window.fetch.bind(window)
    window.recurringPauseRequests = 0
    window.fetch = (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input, location.href).pathname
      if (path !== '/api/postline/recurring-posts' || typeof init?.body !== 'string' || JSON.parse(init.body).action !== 'pause')
        return send(input, init)
      window.recurringPauseRequests++
      const response = send(input, init)
      if (window.recurringPauseRequests > 1) return response
      return new Promise(resolve => { window.finishRecurringPause = () => resolve(response) })
    }
    ${pause}.focus()
  })()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Pause stays focused and announces the pending request', () => evaluate<boolean>(cdp, `
    window.recurringPauseRequests === 1 && document.activeElement === ${pause} && ${pause}?.getAttribute('aria-disabled') === 'true'`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  if (await evaluate<number>(cdp, 'window.recurringPauseRequests') !== 1)
    fail('queue', 'recurring posts', 'activating Pause again while pending submitted another request')
  await evaluate(cdp, 'window.finishRecurringPause()')
  await waitUntil('The repeat can be paused', () => evaluate<boolean>(cdp, `
    ${paused} && ${resume}?.getAttribute('aria-disabled') === 'false'`), 5_000)
  if (!await evaluate<boolean>(cdp, `Boolean(${resume} && document.activeElement === ${resume})`))
    fail('queue', 'recurring posts', 'pausing the repeat dropped focus from the Resume button')
  await evaluate(cdp, `${resume}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The repeat can be resumed', () => evaluate<boolean>(cdp, `
    !(${paused}) && ${pause}?.getAttribute('aria-disabled') === 'false'`), 5_000)
  if (!await evaluate<boolean>(cdp, `Boolean(${pause} && document.activeElement === ${pause})`))
    fail('queue', 'recurring posts', 'resuming the repeat dropped focus from the Pause button')
  await evaluate(cdp, `${namedButton(rule, labels.edit)}.click()`)
  await waitUntil('Editing shows the existing local time and cadence', () => evaluate<boolean>(cdp, `
    ${dialog}.open && ${dialog}.querySelector('[name=startAt]').value === ${JSON.stringify(startAt)}
      && ${dialog}.querySelector('[name=interval]').value === 'monthly'`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escape closes the repeat dialog', () => evaluate<boolean>(cdp, `!${dialog}.open`), 5_000)
}

async function checkDraftFeeds(cdp: Cdp): Promise<void> {
  await auditPage(`${site}/queue`, { cdp })
  const panel = "document.querySelector('[data-draft-feeds]')"
  const form = `${panel}.querySelector('[data-draft-feed-form]')`
  await evaluate(cdp, `${panel}.querySelector('summary').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Draft feeds open from the keyboard', () => evaluate<boolean>(cdp, `
    ${panel}?.open && [...${panel}.querySelectorAll('p')].some(p => p.innerText === 'No draft feeds yet.')
      && !${form}.querySelector('button[type=submit]').disabled`), 5_000)
  await checkAccessibleControls(cdp, 'queue draft feeds')
  await evaluate(cdp, `
    ${form}.elements.name.value = 'Private fixture'
    ${form}.elements.url.value = 'http://localhost/feed.xml'
    ${form}.requestSubmit()
  `)
  await waitUntil('A private feed is refused without creating a subscription', () => evaluate<boolean>(cdp, `
    ${panel}.querySelector('[role=alert]')?.innerText.includes('public HTTP or HTTPS feed')
      && !${panel}.querySelector('[data-draft-feed]')`), 5_000)
}

async function checkTrackedLinks(cdp: Cdp): Promise<void> {
  const links = "document.querySelector('[data-tracked-links]')"
  const form = "document.querySelector('[data-tracked-link-form]')"
  await auditPage(`${site}/analytics`, { cdp })
  await evaluate(cdp, `${links}.scrollIntoView()`)
  const result = "document.querySelector('[data-tracked-link-result]')"
  await waitUntil('Tracking can build a tagged URL on a local install', () => evaluate<boolean>(cdp, `
    ${form}?.textContent.includes('Short links need a public HTTPS Postline server.')
      && !${form}.querySelector('button[type=button]').getClientRects().length
      && !${form}.querySelector('button[type=submit]').disabled`), 5_000)
  await evaluate(cdp, `
    ${form}.elements.destination.value = 'https://example.org/story?edition=1#more'
    ${form}.elements.source.value = 'Mastodon'
    ${form}.elements.campaign.value = 'Product news'
    ${form}.querySelector('button[type=submit]').focus()
  `)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The builder preserves the destination query and fragment', () => evaluate<boolean>(cdp, `
    ${result}?.value === 'https://example.org/story?edition=1&utm_source=Mastodon&utm_campaign=Product+news#more'`), 5_000)

  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const send = window.fetch.bind(window)
    const tracked = { reads: 0, creates: [], disables: [] }
    window.testTrackedLinks = tracked
    const response = data => Response.json({ ok: true, data })
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (url.pathname === '/api/postline/analytics/links') {
        if (options?.method !== 'POST') {
          tracked.reads++
          return response({ enabled: true, links: [] })
        }
        const fields = JSON.parse(options.body)
        tracked.creates.push(fields)
        await new Promise(resolve => { tracked.finishCreate = resolve })
        return response({ name: fields.name, destination: fields.destination, code: 'fixture',
          visits: 0, disabled: false, shortUrl: 'https://postline.example/s/fixture' })
      }
      if (url.pathname === '/api/postline/analytics/links/disable') {
        tracked.disables.push(JSON.parse(options.body))
        await new Promise(resolve => { tracked.finishDisable = resolve })
        return response({})
      }
      return send(input, options)
    }
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async address => { tracked.copied = address },
    } })
  ` })
  const destination = `${form}.elements.destination`
  const shorten = `${form}.querySelector('button[type=button]')`
  const disable = `document.querySelector('button[aria-label="Disable Test link"]')`
  const copy = `document.querySelector('button[aria-label="Copy short link for Test link"]')`
  try {
    if (production)
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 96, deviceScaleFactor: 1, mobile: false })
    await auditPage(`${site}/analytics`, { cdp })
    if (production) {
      if (!await evaluate<boolean>(cdp, `
        ${links}?.getBoundingClientRect().top > innerHeight + 160 && !${form} && window.testTrackedLinks.reads === 0
      `)) throw new Error('Analytics loaded tracked-link controls or data before the panel came into view.')
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    }
    await evaluate(cdp, `${links}.scrollIntoView()`)
    await waitUntil('The short-link action is available on a public workspace', () => evaluate<boolean>(cdp, `
      Boolean(${shorten}?.getClientRects().length && !${shorten}.disabled && window.testTrackedLinks.reads === 1)
    `), 5_000)
    await evaluate(cdp, `${shorten}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    if (!await evaluate<boolean>(cdp, `document.activeElement === ${destination} && window.testTrackedLinks.creates.length === 0`))
      throw new Error('Shortening an empty destination did not use the form’s validation.')

    await evaluate(cdp, `
      ${destination}.value = 'https://example.org/story'
      ${form}.elements.name.value = 'Test link'
      ${destination}.focus()
    `)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Enter in a field still builds a tagged URL without creating a short link', () => evaluate<boolean>(cdp, `
      ${result}.value === 'https://example.org/story' && window.testTrackedLinks.creates.length === 0
    `), 5_000)
    await evaluate(cdp, `${shorten}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Shortening announces progress and keeps the submitted fields stable', () => evaluate<boolean>(cdp, `
      Boolean(window.testTrackedLinks.finishCreate) && ${shorten}.disabled
        && ${shorten}.getAttribute('aria-busy') === 'true' && ${destination}.matches(':disabled')
        && window.testTrackedLinks.creates[0].destination === 'https://example.org/story'
    `), 5_000)
    await evaluate(cdp, 'window.testTrackedLinks.finishCreate()')
    await waitUntil('The saved short link and its named actions are available', () => evaluate<boolean>(cdp, `
      ${result}.value === 'https://postline.example/s/fixture' && !${destination}.matches(':disabled')
        && ${shorten}.getAttribute('aria-busy') === 'false'
        && Boolean(${copy}?.getClientRects().length && ${disable}?.getClientRects().length)
    `), 5_000)
    await evaluate(cdp, `${copy}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Copy uses the short link from its own row', () => evaluate<boolean>(cdp, `
      window.testTrackedLinks.copied === 'https://postline.example/s/fixture'
    `), 5_000)
    await evaluate(cdp, `${disable}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const confirm = "[...document.querySelectorAll('[role=alertdialog] button')].find(button => button.textContent.trim() === 'Disable link')"
    await waitUntil('Link disabling asks for confirmation by name', () => evaluate<boolean>(cdp, `
      ${confirm}?.closest('[role=alertdialog]')?.innerText.includes('Disable Test link?')
        && window.testTrackedLinks.disables.length === 0
    `), 5_000)
    await evaluate(cdp, `${confirm}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The disable action announces progress for the chosen link', () => evaluate<boolean>(cdp, `
      Boolean(window.testTrackedLinks.finishDisable) && ${disable}.getAttribute('aria-busy') === 'true'
        && window.testTrackedLinks.disables[0].code === 'fixture'
    `), 5_000)
    await evaluate(cdp, 'window.testTrackedLinks.finishDisable()')
    await waitUntil('A disabled short link is removed from the share controls', () => evaluate<boolean>(cdp, `
      !${copy}?.getClientRects().length && !${disable}?.getClientRects().length
        && ${result}.value === '' && window.testTrackedLinks.disables.length === 1
    `), 5_000)
  }
  finally {
    if (production) await cdp.send('Emulation.clearDeviceMetricsOverride')
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
    await auditPage(`${site}/analytics`, { cdp })
  }
}

async function checkSelectedXPostMetrics(cdp: Cdp): Promise<void> {
  const endpoint = '/api/postline/twitter/browser-session'
  const buttonLabel = spanishWorkspace ? 'Leer interacción en X de Tracked example' : 'Read X engagement for Tracked example'
  const statusLabel = spanishWorkspace ? 'Interacciones actualizadas.' : 'Engagement refreshed.'
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const send = window.fetch.bind(window)
    const profile = 'postline-x-metrics-fixture'
    const primarySession = { profile: 'postline-x-primary-fixture', handle: 'primary_test', needsCheck: false, isPrimary: true }
    const selectedSession = { profile, handle: 'postline_test', needsCheck: false, needsLayoutCheck: false }
    window.xPostMeasures = []
    window.craft = { app: { nativePlatformControls: false }, capabilities: { nativePlatformControls: false }, window: {
      async openExternal(options) {
        window.xPostWindow = options
        return { name: profile }
      },
      async _call(action, input, name) {
        if (name !== profile) throw new Error('Unexpected profile')
        if (action === 'loadURL') window.xPostUrl = input.url
        else if (action === 'executeJavaScript' && input.code.includes('"post-metrics", "246811"')) {
          await new Promise(resolve => { window.releaseXPostMetrics = resolve })
          return JSON.stringify({ state: 'connected', handle: 'postline_test', measurements: [
            { id: 'other', counts: { likes: 99 } }, { id: '246811', counts: { likes: 3 } },
          ] })
        }
        else throw new Error('Unexpected X browser operation')
      },
    } }
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (url.pathname === '${endpoint}')
        return Promise.resolve(Response.json({ ok: true, data: { ...primarySession, sessions: [primarySession, selectedSession] } }))
      if (url.pathname === '${endpoint}/metrics') {
        window.xPostMeasures.push(JSON.parse(options.body))
        return Promise.resolve(Response.json({ ok: true, data: { synced: 1 } }))
      }
      if (url.pathname !== '/api/postline/analytics' || !url.searchParams.has('page')) return send(input, options)
      return Promise.resolve(Response.json({ ok: true, data: {
        totalPosts: 1, stats: { minSample: 3 }, series: [], channelMix: [], windows: [], page: 1, pageCount: 1,
        posts: [{ id: 1, title: 'Tracked example', publishedAt: '2026-11-25 10:00:00', targets: [{
          id: 1, provider: 'twitter', handle: 'postline_test', counts: window.xPostMeasures.length ? { likes: 3 } : {},
          browserPost: { id: '246811', handle: 'postline_test' },
        }] }],
      } }))
    }
  ` })
  const button = `document.querySelector('button[aria-label="${buttonLabel}"]')`
  const moduleLoaded = "performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname.startsWith('/assets/scripts/x-browser-review.'))"
  try {
    await auditPage(`${site}/analytics`, { cdp })
    await waitUntil('Analytics offers the tracked X post’s browser action', () => evaluate<boolean>(cdp, `
      Boolean(${button}?.getClientRects().length)`), 5_000)
    if (production && await evaluate<boolean>(cdp, moduleLoaded))
      throw new Error('Analytics loads the X review module before the owner selects a post.')
    await evaluate(cdp, `${button}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The selected post opens in the existing profile and the action stays focused while reading', () => evaluate<boolean>(cdp, `
      window.releaseXPostMetrics && window.xPostWindow.name === 'postline-x-metrics-fixture'
        && window.xPostWindow.dataStore === window.xPostWindow.name
        && window.xPostUrl === 'https://x.com/postline_test/status/246811'
        && ${button}?.getAttribute('aria-busy') === 'true' && document.activeElement === ${button}`), 5_000)
    await evaluate(cdp, 'window.releaseXPostMetrics()')
    await waitUntil('Analytics saves the selected counts and displays the completion feedback', () => evaluate<boolean>(cdp, `
      ${button}?.getAttribute('aria-busy') === 'false'
        && JSON.stringify(window.xPostMeasures) === JSON.stringify([{ handle: 'postline_test', profile: 'postline-x-metrics-fixture', measurements: [{ id: '246811', counts: { likes: 3 } }] }])
        && [...document.querySelectorAll('[data-postline-page=analytics] [role=status]')].some(node => node.textContent === ${JSON.stringify(statusLabel)})`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkAnalytics(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const actualFetch = window.fetch.bind(window)
    window.analyticsReads = 0
    window.xMetricsEnabled = false
    window.xMetricsRefreshes = 0
    window.fetch = (input, options) => {
      const fragment = new Headers(options?.headers).get('X-STX-Deferred-Fragment')
      if (${production} && fragment === 'analytics-results' && window.analyticsReads === 5)
        return new Promise(resolve => { window.finishAnalyticsResults = () => resolve(actualFetch(input, options)) })
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      if (url.pathname === '/api/postline/metrics/sync') {
        if (options?.method !== 'POST' || JSON.parse(options.body).include_x !== true)
          return Promise.resolve(Response.json({ ok: false, error: 'Missing explicit paid refresh' }, { status: 422 }))
        window.xMetricsRefreshes++
        return Promise.resolve(Response.json({ ok: true, data: { synced: 1, errors: [] } }))
      }
      if (url.pathname !== '/api/postline/analytics' || !url.searchParams.has('page')) return actualFetch(input, options)
      const days = Number(url.searchParams.get('days'))
      const page = Number(url.searchParams.get('page'))
      window.analyticsReads++
      const singleDay = days === 7 || window.analyticsReads === 1
      const counts = { likes: 1 + window.xMetricsRefreshes, replies: 0, views: 12 }
      const provider = window.xMetricsEnabled ? 'twitter' : 'instagram'
      return Promise.resolve(Response.json({ ok: true, data: {
        totalPosts: singleDay ? 1 : 26,
        stats: {
          minSample: 3,
          engagement: { likes: counts.likes, replies: 0, reposts: 0, countsByProvider: [{ provider, ...counts }] },
        },
        series: [{ label: 'Monday', value: singleDay ? 0 : 25 }, { label: 'Tuesday', value: 1 }],
        channelMix: [{ provider, published: singleDay ? 1 : 26, share: 100 }],
        posts: [{ id: page, title: page === 1 ? 'First example' : 'Next example', publishedAt: '2026-11-25 10:00:00', targets: [{ id: page, provider, handle: null, counts }] }],
        page,
        pageCount: singleDay ? 1 : 2,
        xMetricsEnabled: window.xMetricsEnabled,
      } }))
    }
  ` })
  try {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await auditPage(`${site}/analytics`, { cdp })
    await waitUntil('Analytics shows measured zero and omits unavailable reposts in both tables', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-analytics-engagement]')?.textContent === '1'
        && document.querySelector('[data-analytics-engagement-trend]')?.textContent === '1 like or reaction · 0 replies'
        && document.querySelector('[data-analytics-network-engagement] li')?.textContent.includes('1 like · 0 replies · 12 views')
        && document.querySelector('[aria-labelledby=published-posts-title] tbody').textContent.includes('First example')
        && document.querySelector('[aria-labelledby=published-posts-title] tbody').textContent.includes('1 like · 0 replies · 12 views')`), 10_000)
    const chartRequested = `performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname.startsWith('/assets/scripts/analytics-chart.'))`
    if (await evaluate<boolean>(cdp, chartRequested))
      fail('analytics', 'chart loading', 'downloaded the chart with only one publishing day')
    await evaluate(cdp, `(() => {
      const range = document.querySelector('[data-postline-page=analytics] select')
      range.value = '90'
      range.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    const chartDrawn = `(() => {
      const canvas = document.querySelector('[data-analytics-chart]')
      if (!(${chartRequested}) || !document.documentElement.classList.contains('dark') || !canvas?.clientWidth || !canvas?.clientHeight) return false
      const [r, g, b] = getComputedStyle(canvas).getPropertyValue('--info').trim().slice(1).match(/../g).map(part => parseInt(part, 16))
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === r && pixels[i + 1] === g && pixels[i + 2] === b && pixels[i + 3] === 255) return true
      }
      return false
    })()`
    await waitUntil('The chart is drawn with the dark theme series colour', () => evaluate<boolean>(cdp, chartDrawn), 5_000)
    const nextPage = `[...document.querySelectorAll('[aria-label="Published posts pages"] button')].find(button => button.innerText.trim() === 'Next')`
    await evaluate(cdp, `${nextPage}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The next page shows its posts and restores keyboard focus', () => evaluate<boolean>(cdp, `
      document.querySelector('[aria-labelledby=published-posts-title] tbody').textContent.includes('Next example')
        && document.activeElement.id === 'published-posts-title'`), 5_000)
    await evaluate(cdp, `
      const range = document.querySelector('[data-postline-page=analytics] select')
      range.value = '7'; range.dispatchEvent(new Event('change', { bubbles: true }))`)
    await waitUntil('A short range updates the totals, restarts paging and explains the missing trend', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-analytics-total]')?.textContent === '1'
        && document.querySelector('[aria-labelledby=published-posts-title] tbody').textContent.includes('First example')
        && !document.querySelector('[data-analytics-chart]').getClientRects().length`), 5_000)
    await evaluate(cdp, `document.querySelector('aside a[href="/queue"]').click()`)
    await waitUntil('Leaving Analytics for Queue', () => evaluate<boolean>(cdp, "location.pathname === '/queue'"), 5_000)
    await evaluate(cdp, `document.querySelector('aside a[href="/analytics"]').click()`)
    if (production) {
      await waitUntil('Analytics results can load after the data on revisit', () => evaluate<boolean>(cdp, `
        location.pathname === '/analytics' && window.analyticsReads === 5
          && typeof window.finishAnalyticsResults === 'function' && !document.querySelector('[data-analytics-chart]')
      `), 5_000)
      await evaluate(cdp, 'window.finishAnalyticsResults()')
    }
    await waitUntil('Analytics reloads and draws its chart on revisit', () => evaluate<boolean>(cdp, `
      location.pathname === '/analytics' && window.analyticsReads === 5
        && document.querySelector('[data-analytics-total]')?.textContent === '26' && (${chartDrawn})`), 5_000)
    await evaluate(cdp, `${nextPage}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Pagination after a revisit still focuses the published posts heading', () => evaluate<boolean>(cdp, `
      document.querySelector('[aria-labelledby=published-posts-title] tbody')?.textContent.includes('Next example')
        && document.activeElement.id === 'published-posts-title'`), 5_000)
    const refresh = `document.querySelector('button[aria-describedby="analytics-refresh-cost"]')`
    if (await evaluate<boolean>(cdp, `Boolean(${refresh}?.getClientRects().length)`))
      fail('analytics', 'X engagement', 'the paid refresh was visible before opt-in')
    await evaluate(cdp, `
      window.xMetricsEnabled = true
      const paidRange = document.querySelector('[data-postline-page=analytics] select')
      paidRange.value = '90'; paidRange.dispatchEvent(new Event('change', { bubbles: true }))`)
    await waitUntil('The paid refresh appears with its cost description', () => evaluate<boolean>(cdp, `
      Boolean(${refresh}?.getClientRects().length && document.getElementById('analytics-refresh-cost')?.textContent.includes('daily read budget'))`), 5_000)
    await evaluate(cdp, `${refresh}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The paid refresh reports updated counts and retains focus', () => evaluate<boolean>(cdp, `
      window.xMetricsRefreshes === 1
        && document.querySelector('[data-analytics-engagement]')?.textContent === '2'
        && document.activeElement === ${refresh}
        && document.querySelector('[aria-labelledby=network-engagement-title] [role=status]')?.textContent === 'Engagement refreshed.'`), 5_000)
  }
  finally {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function openCampaignDay(cdp: Cdp, trigger: string, title: string, labelPrefix: string) {
  const describedBy = `document.getElementById(${trigger}?.getAttribute('aria-describedby') || '')`
  await waitUntil('The calendar day has a dated action name', () => evaluate<boolean>(cdp, `
    Boolean(${trigger}?.getClientRects().length && ${trigger}.getAttribute('aria-label')?.startsWith(${JSON.stringify(labelPrefix)}))
  `), 5_000)
  await evaluate(cdp, `${trigger}.focus()`)
  await waitUntil('The date in the action name is the date in the visible tooltip', () => evaluate<boolean>(cdp, `
    Boolean(${describedBy}?.getClientRects().length)
      && ${describedBy}.textContent.trim() === ${trigger}.getAttribute('aria-label')
  `), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escape closes the day tooltip and preserves focus', () => evaluate<boolean>(cdp, `
    !${describedBy}?.getClientRects().length && document.activeElement === ${trigger}
  `), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Opening the dated post focuses the editor title', () => evaluate<boolean>(cdp, `
    Boolean(${title}?.getClientRects().length) && document.activeElement === ${title}
  `), 5_000)
}

async function checkCampaignScheduling(cdp: Cdp): Promise<void> {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  const fixture = await evaluate<{ campaignId: number, postId: number, addDay: string, moveDay: string }>(cdp, `(async () => {
    const write = async (path, body) => {
      const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error('Could not create the campaign schedule fixture: ' + await response.text())
      return (await response.json()).data
    }
    const now = Date.now()
    const day = new Date(now).toISOString().slice(0, 10)
    const end = new Date(now + 10 * 86_400_000).toISOString().slice(0, 10)
    const { campaign } = await write('/api/postline/campaigns', {
      name: 'Scheduling fixture campaign', timezone: 'America/New_York', start_date: day, end_date: end,
    })
    const { post } = await write('/api/postline/campaigns/post', {
      campaign_id: campaign.id, title: 'Plan the scheduling fixture', body: 'Keep the campaign clock time.',
      providers: ['blog'], scheduled_at: day + ' 09:00:00',
    })
    const addDay = new Date(now + 86_400_000).toISOString().slice(0, 10)
    const moveDay = new Date(now + 3 * 86_400_000).toISOString().slice(0, 10)
    return { campaignId: campaign.id, postId: post.id, addDay, moveDay }
  })()`)
  const recommendation = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const send = window.fetch.bind(window)
    window.fetch = (input, options) => {
      if (new URL(input instanceof Request ? input.url : input, location.href).pathname === '/api/postline/analytics')
        return Promise.resolve(Response.json({ ok: true, data: { timezone: 'America/New_York', stats: { bestHour: { hour: 13 } } } }))
      return send(input, options)
    }
  ` })
  try {
    const post = `[...document.querySelectorAll('button[data-campaign-post]')].find(item => item.textContent.includes('Plan the scheduling fixture') && item.getClientRects().length > 0)`
    for (const mode of [MODES[1], MODES[2], MODES[0]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: mode.width, height: mode.height, deviceScaleFactor: 1, mobile: mode.mobile })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode.scheme }] })
      const report = await auditPage(`${site}/campaigns`, { cdp })
      for (const error of report.errors) fail('campaigns', mode.name, `console: ${error}`)
      await waitUntil('The selected campaign shows its plan and assistant', () => evaluate<boolean>(cdp, `
        Boolean(${post} && document.querySelector('[data-campaign-assistant-panel]')?.getClientRects().length
          && document.querySelector('#campaign-picker')?.getClientRects().length)
      `), 5_000)
      if (production && !await evaluate<boolean>(cdp, `['campaign-brief-form', 'campaign-post-form'].every(name =>
        document.querySelector('[data-stx-fragment="request:' + name + '"]')?.childNodes.length === 0)`))
        fail('campaigns', mode.name, 'the document included markup for an unopened editor')
      const layout = await evaluate<{ overflow: number, stacked: boolean, accentMatches: boolean }>(cdp, `(() => {
        const board = document.querySelector('[aria-label="Campaign plan"]').getBoundingClientRect()
        const panel = document.querySelector('[aria-label="Campaign tools"]').getBoundingClientRect()
        const create = [...document.querySelectorAll('[data-postline-page=campaigns] button')].find(button => button.textContent.trim() === 'New campaign')
        const accent = document.createElement('span').style
        accent.backgroundColor = getComputedStyle(document.documentElement).getPropertyValue('--accent')
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          stacked: panel.bottom <= board.top,
          accentMatches: getComputedStyle(create).backgroundColor === accent.backgroundColor,
        }
      })()`)
      if (layout.overflow > 1 || layout.stacked !== mode.mobile)
        fail('campaigns', mode.name, 'the populated workspace does not fit its layout')
      if (!layout.accentMatches) fail('campaigns', mode.name, 'the primary button does not use the workspace accent')
      const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(out, `campaigns-planned-${mode.name}.png`), Buffer.from(shot.data, 'base64'))
    }
    const previous = `document.querySelector('button[aria-label="Previous six weeks"]')`
    const calendarTitle = `document.querySelector('[aria-label="Campaign plan"] header strong').textContent`
    const startWindow = await evaluate<string>(cdp, calendarTitle)
    const firstDate = "document.querySelector('[data-campaign-day]')"
    const firstDateKey = await evaluate<string>(cdp, `${firstDate}.dataset.campaignDay`)
    await evaluate(cdp, `${previous}.focus()`)
    const tooltip = `document.getElementById(${previous}.getAttribute('aria-describedby'))`
    await waitUntil('The calendar arrow shows its tooltip on focus', () => evaluate<boolean>(cdp, `
      Boolean(${tooltip}?.getClientRects().length) && ${tooltip}.textContent.includes('Previous six weeks')`), 5_000)
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Escape hides the arrow tooltip and keeps focus', () => evaluate<boolean>(cdp, `
      !${tooltip}?.getClientRects().length && document.activeElement === ${previous}`), 5_000)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The keyboard shifts the campaign calendar', () => evaluate<boolean>(cdp, `
      ${calendarTitle} !== ${JSON.stringify(startWindow)}`), 5_000)
    await waitUntil('The shifted dates have matching accessible names', () => evaluate<boolean>(cdp, `(() => {
      const cell = ${firstDate}
      if (!cell || cell.dataset.campaignDay === ${JSON.stringify(firstDateKey)}) return false
      const date = new Date(cell.dataset.campaignDay + 'T12:00:00Z')
      const label = new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(date)
      return cell.querySelector('header button')?.getAttribute('aria-label') === 'Add post on ' + label
    })()`), 5_000)
    await evaluate(cdp, `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Campaign start').click()`)
    await waitUntil('Campaign start restores the calendar window', () => evaluate<boolean>(cdp, `
      ${calendarTitle} === ${JSON.stringify(startWindow)}`), 5_000)
    const dayButton = `document.querySelector('[data-campaign-day="${fixture.addDay}"] header button')`
    const titleInput = `document.querySelector('input[placeholder="The first signal"]')`
    const picker = `document.querySelector('[data-postline-schedule-picker] [data-date-time-trigger]')`
    await openCampaignDay(cdp, dayButton, titleInput, 'Add post on ')
    await waitUntil('The blank post starts on the chosen date', () => evaluate<boolean>(cdp, `
      ${titleInput}.value === '' && ${picker}?.textContent.includes(
        new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(${JSON.stringify(fixture.addDay + 'T12:00:00Z')})))
    `), 5_000)
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Closing the blank post returns focus to its day', () => evaluate<boolean>(cdp, `
      !${titleInput}?.getClientRects().length && document.activeElement === ${dayButton}
    `), 5_000)
    const { nodes: calendarControls } = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
    if (!calendarControls.some(node => !node.ignored && node.role?.value === 'button'
      && node.name?.value?.startsWith('Plan the scheduling fixture, ')
      && node.name.value.includes('9:00')
      && !node.name.value.includes('Keep the campaign clock time.')))
      fail('campaigns', 'accessibility', 'the calendar post name did not include its title and time without the body')
    if (!await evaluate<boolean>(cdp, `${post}.draggable`))
      fail('campaigns', 'calendar', 'the planned post cannot be dragged')
    await evaluate(cdp, `${post}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The campaign editor opens with the saved post fields', () => evaluate<boolean>(cdp, `
      Boolean(${picker}?.getClientRects().length)
        && document.querySelector('input[placeholder=\"The first signal\"]')?.value === 'Plan the scheduling fixture'
        && document.querySelector('textarea[placeholder=\"Write the post…\"]')?.value === 'Keep the campaign clock time.'`), 5_000)
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Closing the editor returns focus to the campaign post', () => evaluate<boolean>(cdp, `
      !${titleInput}?.getClientRects().length && document.activeElement === ${post}`), 5_000)
    await pressKey(cdp, ' ', 32)
    await waitUntil('Space reopens the campaign editor', () => evaluate<boolean>(cdp, `
      document.activeElement === ${titleInput} && Boolean(${picker}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${picker}.click()`)
    const suggested = `document.querySelector('[data-date-time-preset=suggested]')`
    await waitUntil('The next best time in the campaign zone', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-date-time-clock]')?.value === '09:00'
        && document.querySelector('[data-date-time-panel]')?.textContent.includes('America/New_York')
        && Boolean(${suggested}?.getClientRects().length) && !${suggested}.disabled`), 5_000)
    await evaluate(cdp, `${suggested}.click()`)
    await evaluate(cdp, `[...document.querySelectorAll('button[type=submit]')].find(button => button.textContent.trim() === 'Save post' && button.getClientRects().length > 0).click()`)
    await waitUntil('The chosen campaign time is saved', () => evaluate<boolean>(cdp, `(async () => {
      const response = await fetch('/api/postline/campaigns?id=${fixture.campaignId}')
      const posts = (await response.json()).data.selected.posts
      return posts.find(post => post.id === ${fixture.postId})?.scheduledAt.endsWith('13:00:00')
    })()`), 5_000)
    const dropDay = `document.querySelector('[data-campaign-day="${fixture.moveDay}"]')`
    await waitUntil('The saved campaign card is ready to drag', () => evaluate<boolean>(cdp, `
      Boolean(${post}?.draggable && ${dropDay} && !${dropDay}.contains(${post}))`), 5_000)
    const canDrop = await evaluate<boolean>(cdp, `(() => {
      const button = ${post}
      const dataTransfer = new DataTransfer()
      const options = { dataTransfer, bubbles: true, cancelable: true }
      button.dispatchEvent(new DragEvent('dragstart', options))
      const target = ${dropDay}
      const accepted = !target.dispatchEvent(new DragEvent('dragover', options))
      target.dispatchEvent(new DragEvent('drop', options))
      return accepted
    })()`)
    if (!canDrop) fail('campaigns', 'calendar', 'the calendar refused to move the drafted post')
    await waitUntil('Dragging a campaign button saves the new date and keeps the time', () => evaluate<boolean>(cdp, `(async () => {
      const response = await fetch('/api/postline/campaigns?id=${fixture.campaignId}')
      const posts = (await response.json()).data.selected.posts
      return ${dropDay}?.contains(${post})
        && posts.find(post => post.id === ${fixture.postId})?.scheduledAt === '${fixture.moveDay} 13:00:00'
    })()`), 5_000)
    const views = `document.querySelector('[data-stx-segmented-control][aria-label="Campaign view"]')`
    await evaluate(cdp, `${views}.querySelector('[aria-label=List]').focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Campaign List is selected and shows the same post', () => evaluate<boolean>(cdp, `
      ${views}.querySelector('[aria-label=List]').getAttribute('aria-pressed') === 'true'
        && ${views}.querySelector('[aria-label=Calendar]').getAttribute('aria-pressed') === 'false'
        && [...document.querySelectorAll('[data-campaign-list-row]')].some(row => row.getClientRects().length && row.textContent.includes('Plan the scheduling fixture'))`), 5_000)
    await evaluate(cdp, `${post}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const remove = `[...document.querySelectorAll('button')].find(button => button.getClientRects().length && button.textContent.trim() === 'Delete')`
    await waitUntil('The saved campaign post can be deleted', () => evaluate<boolean>(cdp, `Boolean(${remove})`), 5_000)
    await evaluate(cdp, `${remove}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const dialog = `document.activeElement?.closest('[role=alertdialog]')`
    await waitUntil('The delete dialog focuses Cancel first', () => evaluate<boolean>(cdp, `
      document.activeElement?.textContent === 'Cancel' && ${dialog}?.textContent.includes('Delete this planned post?')`), 5_000)
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Cancel keeps the planned post in the editor', () => evaluate<boolean>(cdp, `
      document.activeElement === ${remove}
        && document.querySelector('input[placeholder="The first signal"]')?.value === 'Plan the scheduling fixture'`), 5_000)
    await pressKey(cdp, 'Enter', 13)
    await pressKey(cdp, 'Tab', 9)
    if (!await evaluate<boolean>(cdp, `${dialog} && document.activeElement.textContent === 'Delete post'`))
      fail('campaigns', 'keyboard', 'Tab did not reach the delete confirmation')
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Confirming delete removes the planned post', () => evaluate<boolean>(cdp, `
      !${post} && document.querySelector('#stx-toast-container')?.textContent.includes('Post removed')`), 5_000)

    const queuedTitle = 'Queued campaign keyboard fixture'
    await evaluate(cdp, `(async () => {
      const write = async (path, body) => {
        const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        const result = await response.json()
        if (!response.ok) throw new Error('Could not queue the campaign fixture: ' + JSON.stringify(result))
        return result.data
      }
      await write('/api/postline/campaigns/post', {
        campaign_id: ${fixture.campaignId}, title: ${JSON.stringify(queuedTitle)}, body: 'An already queued campaign post.',
        providers: ['blog'], status: 'ready', scheduled_at: '${fixture.addDay} 09:00:00',
      })
      const result = await write('/api/postline/campaigns/activate', { campaign_id: ${fixture.campaignId} })
      if (result.queued !== 1) throw new Error('Could not queue the campaign fixture: ' + JSON.stringify(result))
    })()`)
    await auditPage(`${site}/campaigns`, { cdp })
    const queuedRow = `[...document.querySelectorAll('[data-campaign-list-row]')].find(row => row.getClientRects().length && row.textContent.includes(${JSON.stringify(queuedTitle)}))`
    await waitUntil('The queued campaign post is available in List view', () => evaluate<boolean>(cdp, `Boolean(${queuedRow})`), 5_000)
    await evaluate(cdp, `${queuedRow}.focus()`)
    await pressKey(cdp, ' ', 32)
    await waitUntil('Opening a queued campaign post focuses Edit in Composer', () => evaluate<boolean>(cdp, `
      document.activeElement?.getAttribute('href')?.startsWith('/composer?edit=')
        && document.activeElement.textContent.trim() === 'Edit in Composer'`
    ), 5_000)
    const { nodes } = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
    if (!nodes.some(node => !node.ignored && node.role?.value === 'link' && node.name?.value === 'Edit in Composer'
      && node.description?.value === 'This post is already in Queue.'))
      fail('campaigns', 'accessibility', 'Edit in Composer did not describe why the planned post is read-only')
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Closing the queued campaign post returns focus to its row', () => evaluate<boolean>(cdp, `
      document.activeElement === ${queuedRow} && !document.querySelector('a[href^="/composer?edit="]')
    `), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: recommendation.identifier })
  }
}

async function checkCampaignLocalDates(cdp: Cdp): Promise<void> {
  const setZone = (timezone: string) => evaluate<boolean>(cdp, `(async () => {
    const result = await fetch('/api/postline/settings/workspace', { method: 'POST', body: new URLSearchParams({ timezone: ${JSON.stringify(timezone)} }) })
    return result.ok
  })()`)
  const original = await evaluate<string>(cdp, `(async () => (await (await fetch('/api/postline/settings/workspace')).json()).data.timezone)()`)
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const fixed = new Date('2026-11-27T07:00:00Z').getTime()
    window.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [fixed])) }
      static now() { return fixed }
    }
  ` })
  try {
    if (!await setZone('America/Los_Angeles')) throw new Error('Could not set the campaign workspace time zone.')
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' })
    await auditPage(`${site}/campaigns`, { cdp })
    const create = `[...document.querySelectorAll('[data-postline-page=campaigns] button')].find(button => button.getClientRects().length && ['New campaign', 'Create a campaign'].includes(button.textContent.trim()))`
    await waitUntil('A new campaign can be opened', () => evaluate<boolean>(cdp, `Boolean(${create})`), 5_000)
    await evaluate(cdp, `${create}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const name = `document.querySelector('input[placeholder="Autumn product launch"]')`
    const start = `${name}.closest('form').querySelector('input[type=date]')`
    await waitUntil('At 11 pm Pacific the campaign starts on the workspace calendar day', () => evaluate<boolean>(cdp, `
      ${name}?.getClientRects().length > 0 && ${start}.value === '2026-11-26'`), 5_000)
    await waitUntil('Opening the campaign brief focuses its name', () => evaluate<boolean>(cdp, `document.activeElement === ${name}`), 5_000)
    await checkAccessibleControls(cdp, 'campaign brief')
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Closing the campaign brief restores focus to its opener', () => evaluate<boolean>(cdp, `
      !${name}?.getClientRects().length && document.activeElement === ${create}`), 5_000)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Reopening the campaign brief focuses its name again', () => evaluate<boolean>(cdp, `document.activeElement === ${name}`), 5_000)
    await cdp.send('Input.insertText', { text: 'Pacific kickoff' })
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Closing an edited campaign asks before discarding', () => evaluate<boolean>(cdp, `
      document.activeElement?.textContent === 'Cancel'
        && document.activeElement.closest('[role=alertdialog]')?.textContent.includes('Discard changes?')`), 5_000)
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Cancel restores focus and preserves the campaign edit', () => evaluate<boolean>(cdp, `
      document.activeElement === ${name} && ${name}.value === 'Pacific kickoff'`), 5_000)
    await evaluate(cdp, `${name}.closest('form').querySelector('textarea').focus()`)
    await cdp.send('Input.insertText', { text: 'Verify the local campaign date.' })
    await evaluate(cdp, `${name}.closest('form').querySelector('button[type=submit]').click()`)
    await waitUntil('The saved campaign keeps its Pacific start date', () => evaluate<boolean>(cdp, `(async () => {
      const response = await fetch('/api/postline/campaigns')
      const { data } = await response.json()
      return data.selected?.campaign.name === 'Pacific kickoff'
        && data.selected.campaign.startDate === '2026-11-26'
        && data.selected.campaign.timezone === 'America/Los_Angeles'
    })()`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: '' })
    if (!await setZone(original)) throw new Error('Could not restore the workspace time zone after the campaign test.')
  }
}

async function watchPageSecurity(cdp: Cdp): Promise<void> {
  const responses = await Promise.all([fetch(`${site}/login`), fetch(`${site}/login`)])
  const nonces = await Promise.all(responses.map(async (response) => {
    const policy = response.headers.get('content-security-policy') || ''
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1]
    if (!nonce || policy.includes('unsafe-eval') || !policy.includes("frame-ancestors 'self'") || !policy.includes("form-action 'self'"))
      throw new Error('The page response needs an enforcing CSP with a script nonce and same-origin frame and form directives.')
    if (response.headers.get('cross-origin-opener-policy') !== 'same-origin-allow-popups'
      || !response.headers.get('permissions-policy') || response.headers.get('x-content-type-options') !== 'nosniff')
      throw new Error('The page response is missing its opener, permissions, or content-type header.')
    const html = await response.text()
    if (!html.includes('data-stx-csp-script') || !html.includes(`nonce="${nonce}"`))
      throw new Error('The sign-in page did not receive nonce-authorized STX bindings.')
    return nonce
  }))
  if (nonces[0] === nonces[1]) throw new Error('The web server reused a CSP nonce.')

  await cdp.send('Runtime.addBinding', { name: 'reportPostlineCspViolation' })
  cdp.on('Runtime.bindingCalled', ({ name, payload }) => {
    if (name === 'reportPostlineCspViolation') failures.push(`CSP violation: ${payload}`)
  })
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    document.addEventListener('securitypolicyviolation', event => {
      reportPostlineCspViolation(location.pathname + ' ' + event.violatedDirective + ' ' + event.blockedURI)
    })
    const warn = console.warn
    console.warn = (...args) => {
      const lines = args.map(String)
      if (lines.some(line => line.includes('[stx:csp]'))) reportPostlineCspViolation(location.pathname + ' ' + lines.join(' '))
      warn.apply(console, args)
    }
  ` })
}

async function checkFirstRun(cdp: Cdp): Promise<void> {
  const language = JSON.stringify(spanishWorkspace ? 'es' : 'en')
  const copy = spanishWorkspace
    ? {
        login: 'Inicia sesión en Postline', setup: 'Configurar un espacio de trabajo nuevo',
        account: 'Crea la cuenta del propietario', mismatch: 'Las contraseñas no coinciden.',
        invalidName: "El nombre solo puede contener letras, números, espacios y los signos . , ' - ( )",
        workspace: 'Ponle un nombre a tu espacio de trabajo', channels: 'Elige un canal para publicar',
        complete: 'Tu primera publicación está lista',
        signingIn: 'Iniciando sesión…', rejected: 'El correo electrónico o la contraseña son incorrectos.',
        verifying: 'Verificando…', badCode: 'El código no es correcto.', otherAccount: 'Usar otra cuenta',
        creatingAccount: 'Creando la cuenta…', savingWorkspace: 'Guardando el espacio de trabajo…',
      }
    : {
        login: 'Sign in to Postline', setup: 'Set up a new workspace',
        account: 'Create the owner account', mismatch: 'Passwords do not match.',
        invalidName: "Name can only contain letters, numbers, spaces, and the punctuation . , ' - ( )",
        workspace: 'Name your workspace', channels: 'Choose a publishing channel', complete: 'Your first post is ready',
        signingIn: 'Signing in…', rejected: 'Incorrect email or password.',
        verifying: 'Verifying…', badCode: 'That code is not right.', otherAccount: 'Use a different account',
        creatingAccount: 'Creating account…', savingWorkspace: 'Saving workspace…',
      }
  const setup = `document.querySelector('[data-testid="setup-page"]')`
  const input = (name: string): string => `${setup}.querySelector(` + JSON.stringify(`input[name=${name}]`) + ')'
  const type = async (selector: string, value: string): Promise<void> => {
    await waitUntil('The setup input', () => evaluate<boolean>(cdp, `Boolean(${selector}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${selector}.focus(); ${selector}.select()`)
    await cdp.send('Input.insertText', { text: value })
  }
  const click = (selector: string): Promise<void> => evaluate(cdp, `${selector}.click()`)
  const submitFromKeyboard = async (selector: string) => {
    await evaluate(cdp, `${selector}.focus()`)
    await pressKey(cdp, 'Enter', 13)
  }
  const holdPost = (path: string) => evaluate(cdp, `(() => {
    const previous = window.fetch.bind(window)
    window.releaseFirstRunRequest = undefined
    window.fetch = (target, options) => {
      const response = previous(target, options)
      if (new URL(target instanceof Request ? target.url : target, location.href).pathname !== ${JSON.stringify(path)}
        || options?.method !== 'POST') return response
      window.fetch = previous
      return new Promise(resolve => { window.releaseFirstRunRequest = () => resolve(response) })
    }
  })()`)
  const waitForPendingForm = (button: string, field: string, label: string) => waitUntil(
    label,
    () => evaluate<boolean>(cdp, `
      Boolean(window.releaseFirstRunRequest) && ${button}.disabled && ${button}.getAttribute('aria-busy') === 'true'
        && ${button}.innerText.trim() === ${JSON.stringify(label)} && ${field}.readOnly
    `),
    5_000,
  )
  const heading = (title: string): Promise<void> => waitUntil(title, () => evaluate<boolean>(cdp, `${setup}?.querySelector('h1').textContent === ${JSON.stringify(title)}`), 20_000)

  await auditPage(`${site}/login`, { cdp })
  const login = `document.querySelector('[data-testid="login-page"]')`
  const setupLink = `document.querySelector('a[href="/setup"]')`
  const recoveryGuide = `https://github.com/stacksjs/postline/blob/main/docs/${spanishWorkspace ? 'es/' : ''}account-recovery.md`
  const recoveryLabel = spanishWorkspace ? 'Recuperar mi cuenta' : 'Recover your account'
  await waitUntil('Sign-in opens the owner recovery guide in the workspace language', () => evaluate<boolean>(cdp, `
    ${login}?.querySelector(${JSON.stringify(`a[href="${recoveryGuide}"]`)})?.textContent.trim() === ${JSON.stringify(recoveryLabel)}
  `), 5_000)
  await waitUntil('Sign-in offers setup in the workspace language', () => evaluate<boolean>(cdp, `
    document.documentElement.lang === ${language} && ${login}?.lang === ${language}
      && ${login}.querySelector('h1')?.textContent === ${JSON.stringify(copy.login)}
      && Boolean(${setupLink}?.getClientRects().length)
      && ${setupLink}.textContent.trim() === ${JSON.stringify(copy.setup)}
  `), 10_000)
  if (production && !await evaluate<boolean>(cdp, `!document.querySelector('script[data-stx-router]')`))
    throw new Error('Sign-in loaded a workspace router script.')
  const loginEmail = `${login}.querySelector('input[name=email]')`
  const loginPassword = `${login}.querySelector('input[name=password]')`
  const loginSubmit = `${login}.querySelector('button[type=submit]')`
  if (!marketingScreenshots) {
    await type(loginEmail, 'check@postline.test')
    await type(loginPassword, 'browser-check-password')
    await holdPost('/api/login')
    await submitFromKeyboard(loginSubmit)
    await waitForPendingForm(loginSubmit, loginPassword, copy.signingIn)
    await evaluate(cdp, 'window.releaseFirstRunRequest()')
    await waitUntil('Rejected credentials announce the localized error and unlock the form', () => evaluate<boolean>(cdp, `
      ${login}.querySelector('[role=alert]')?.textContent === ${JSON.stringify(copy.rejected)}
        && !${loginSubmit}.disabled && !${loginPassword}.readOnly
    `), 5_000)

    await evaluate(cdp, `(() => {
      const send = window.fetch.bind(window)
      window.restoreChallengeFixture = () => { window.fetch = send }
      window.fetch = (target, options) => {
        const path = new URL(target instanceof Request ? target.url : target, location.href).pathname
        if (path === '/api/login' && options?.method === 'POST')
          return Promise.resolve(Response.json({ requires_two_factor: true, challenge_token: 'fixture-challenge' }))
        if (path === '/api/auth/two-factor/verify' && options?.method === 'POST')
          return new Promise(resolve => {
            window.releaseAuthenticatorForm = () => resolve(Response.json({ error: ${JSON.stringify(copy.badCode)} }, { status: 422 }))
          })
        return send(target, options)
      }
    })()`)
    await submitFromKeyboard(loginSubmit)
    const loginCode = `${login}.querySelector('[data-two-factor-code]')`
    const switchAccount = `[...${login}.querySelectorAll('button[type=button]')].find(button => button.innerText.trim() === ${JSON.stringify(copy.otherAccount)})`
    await waitUntil('The authenticator step focuses the code field', () => evaluate<boolean>(cdp, `
      document.activeElement === ${loginCode} && Boolean(${switchAccount}?.getClientRects().length)
    `), 5_000)
    await type(loginCode, '123456')
    await submitFromKeyboard(loginSubmit)
    await waitUntil('The pending authenticator check keeps the active sign-in stable', () => evaluate<boolean>(cdp, `
      Boolean(window.releaseAuthenticatorForm) && ${loginSubmit}.getAttribute('aria-busy') === 'true'
        && ${loginSubmit}.innerText.trim() === ${JSON.stringify(copy.verifying)}
        && ${loginCode}.readOnly && ${switchAccount}.disabled
    `), 5_000)
    await evaluate(cdp, 'window.releaseAuthenticatorForm()')
    await waitUntil('A rejected code returns control to the sign-in form', () => evaluate<boolean>(cdp, `
      ${login}.querySelector('[role=alert]')?.textContent === ${JSON.stringify(copy.badCode)}
        && !${loginCode}.readOnly && !${switchAccount}.disabled
    `), 5_000)
    await submitFromKeyboard(switchAccount)
    await waitUntil('Choosing another account returns focus to email and clears the password', () => evaluate<boolean>(cdp, `
      document.activeElement === ${loginEmail} && ${loginPassword}.value === ''
        && ${login}.querySelector('[role=alert]')?.textContent === ''
    `), 5_000)
    await evaluate(cdp, 'window.restoreChallengeFixture()')
  }
  await click(setupLink)
  await heading(copy.account)
  await waitUntil('Setup declares the workspace language', () => evaluate<boolean>(cdp, `
    document.documentElement.lang === ${language} && ${setup}?.lang === ${language}`), 5_000)
  if (production && !await evaluate<boolean>(cdp, `
    !document.querySelector('script[data-stx-router]')
      && new URL(performance.getEntriesByType('navigation')[0].name).pathname === '/setup'
  `)) throw new Error('Sign-in should open Setup as a document without loading the workspace router.')
  const workspaceName = marketingScreenshots ? 'Northstar Studio' : 'Browser Workspace'
  await type(input('name'), marketingScreenshots ? 'Alex Rivera' : 'Browser Check')
  await type(input('email'), marketingScreenshots ? 'alex@northstar.example' : 'check@postline.test')
  await type(input('password'), 'browser-check-password')
  await type(input('password_confirmation'), 'wrong-confirmation')
  await click(`${setup}.querySelector('button[type=submit]')`)
  await waitUntil('Registration confirms the password before creating an account', () => evaluate<boolean>(cdp, `${setup}.querySelector('[role=alert]').textContent === ${JSON.stringify(copy.mismatch)}`), 5_000)
  const setupSubmit = `${setup}.querySelector('button[type=submit]')`
  await type(input('password_confirmation'), 'browser-check-password')
  if (!marketingScreenshots) {
    await type(input('name'), '<Browser Check>')
    await submitFromKeyboard(setupSubmit)
    await waitUntil('Registration announces the localized server validation for a name', () => evaluate<boolean>(cdp, `
      ${setup}.querySelector('[role=alert]').textContent === ${JSON.stringify(copy.invalidName)}
        && !${setupSubmit}.disabled && !${input('name')}.readOnly
    `), 5_000)
    await type(input('name'), 'Browser Check')
  }
  await holdPost('/api/register')
  await submitFromKeyboard(setupSubmit)
  await waitForPendingForm(setupSubmit, input('name'), copy.creatingAccount)
  await evaluate(cdp, 'window.releaseFirstRunRequest()')
  await heading(copy.workspace)
  await type(input('workspaceName'), workspaceName)
  await type(input('timezone'), 'America/New_York')
  await holdPost('/api/postline/settings/workspace')
  await submitFromKeyboard(setupSubmit)
  await waitForPendingForm(setupSubmit, input('workspaceName'), copy.savingWorkspace)
  await evaluate(cdp, 'window.releaseFirstRunRequest()')
  await heading(copy.channels)
  const profileSaved = await evaluate<boolean>(cdp, `(async () => {
    const { data } = await (await fetch('/api/postline/settings/workspace')).json()
    return data.workspaceName === ${JSON.stringify(workspaceName)} && data.timezone === 'America/New_York'
  })()`)
  if (!profileSaved) throw new Error('Setup did not save the workspace name and time zone.')

  await evaluate(cdp, "localStorage.setItem('stx:settings:postline', 'appearance')")
  await clickControl(cdp, `[data-testid="setup-page"] a[href="${CHANNELS_PATH}&setup=1"]`)
  const resumeSelector = 'a[href="/setup?step=channels"]'
  const resume = `document.querySelector(${JSON.stringify(resumeSelector)})`
  const resumeLabel = spanishWorkspace ? 'Continuar la configuración' : 'Continue setup'
  let handoff: { path: string, activePane?: string, resumeVisible: boolean, resumeText?: string } | undefined
  try {
    await waitUntil('Setup opens Channels and offers a way back', async () => {
      handoff = await evaluate<NonNullable<typeof handoff>>(cdp, `(() => {
        const pane = document.querySelector('[data-settings-pane="channels"]')
        const query = new URLSearchParams(location.search)
        return {
          path: location.pathname,
          requestedPane: query.get('pane'),
          setup: query.get('setup') === '1',
          settingsReady: document.querySelector('[data-stx-settings]')?.hasAttribute('data-settings-ready'),
          activePane: document.querySelector('[data-settings-item][aria-selected="true"]')?.dataset.settingsItem,
          deferredChannels: pane?.getAttribute('data-stx-fragment'),
          channelsStatus: pane?.querySelector(':scope > [role="status"]')?.textContent,
          channelsMounted: Boolean(pane?.querySelector('[data-workspace-channels]')),
          resumeVisible: Boolean(${resume}?.getClientRects().length),
          resumeText: ${resume}?.textContent.trim(),
        }
      })()`)
      return handoff.path === '/settings' && handoff.activePane === 'channels' && handoff.resumeVisible && handoff.resumeText === resumeLabel
    }, 15_000)
  }
  catch (error) {
    throw new Error(`${String(error)}. Last browser state: ${JSON.stringify(handoff ?? null)}`)
  }
  await clickControl(cdp, resumeSelector)
  await heading(copy.channels)
  await waitUntil('The built-in Blog is the first available channel', () => evaluate<boolean>(cdp, `${setup}.querySelector('[data-setup-channel]')?.value === 'blog'`), 5_000)
  const composerLink = `${setup}.querySelector('a[href="/composer?setup=1&target=blog"]')`
  await click(composerLink)
  await waitUntil('Composer preselects the chosen setup channel', () => evaluate<boolean>(cdp, `location.pathname === '/composer'
    && !!document.querySelector('[data-setup-composer]')
    && document.querySelector('[data-provider-toggle=blog]')?.getAttribute('aria-pressed') === 'true'`), 15_000)
  const title = 'Postline first-run browser check'
  await type("document.querySelector('[data-compose-title]')", title)
  const richEditor = "document.querySelector('[data-richtext-host] [contenteditable=true]')"
  const body = 'My first post is ready to publish.'
  try {
    await waitUntil('The Blog editor is ready', () => evaluate<boolean>(cdp, `Boolean(${richEditor}?.getClientRects().length)`), 10_000)
    await waitUntil('The empty Blog editor shows its prompt', () => evaluate<boolean>(cdp, `(() => {
      const prompt = getComputedStyle(${richEditor}, '::before')
      return ${richEditor}.classList.contains('is-empty')
        && Boolean(${richEditor}.dataset.placeholder) && !['none', 'normal'].includes(prompt.content)
        && prompt.color !== getComputedStyle(${richEditor}).color
    })()`), 5_000)
    await evaluate(cdp, `(() => {
      const editor = ${richEditor}
      editor.focus()
      const range = new Range()
      range.selectNodeContents(editor)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })()`)
    await cdp.send('Input.insertText', { text: body })
    await waitUntil('The Blog body is ready to publish', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-bluesky-text]')?.value.includes(${JSON.stringify(body)})
        && !document.querySelector('[data-bluesky-publish]')?.disabled`), 5_000)
    await click("document.querySelector('[data-bluesky-publish]')")
    await heading(copy.complete)
    if (!await evaluate<boolean>(cdp, `Number(new URLSearchParams(location.search).get('post')) > 0`))
      throw new Error('Setup did not persist the post ID returned by publishing.')
  }
  catch (error) {
    const state = await evaluate(cdp, `(async () => ({
      page: location.pathname + location.search,
      heading: document.querySelector('h1')?.textContent,
      message: document.querySelector('[role=alert]')?.textContent,
      toast: document.querySelector('#stx-toast-container')?.textContent,
      title: document.querySelector('[data-compose-title]')?.value,
      body: document.querySelector('[data-bluesky-text]')?.value,
      rich: ${richEditor}?.innerHTML,
      active: document.activeElement?.outerHTML.slice(0, 250),
      disabled: document.querySelector('[data-bluesky-publish]')?.disabled,
      items: (await (await fetch('/api/postline/queue')).json()).data?.items,
    }))()`)
    throw new Error(`${String(error)}. Browser state: ${JSON.stringify(state)}`)
  }
  const queueLink = `${setup}.querySelector('a[href="/queue"]')`
  await waitUntil('The setup link to Queue is available', () => evaluate<boolean>(cdp, `Boolean(${queueLink}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${queueLink}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  try {
    await waitUntil('The Queue opens after setup', () => evaluate<boolean>(cdp, `
      location.pathname === '/queue'
        && Boolean(document.getElementById('queue-tab-published')?.getClientRects().length)
        && document.getElementById('queue-tab-scheduled')?.getAttribute('aria-selected') === 'true'`), 15_000)
  }
  catch (error) {
    const state = await evaluate(cdp, `({
      path: location.pathname,
      heading: document.querySelector('h1')?.textContent,
      queue: Boolean(document.querySelector('[data-postline-page=queue]')),
      tabs: document.querySelectorAll('[data-queue-tab]').length,
    })`)
    throw new Error(`${String(error)}. Browser state: ${JSON.stringify(state)}`)
  }
  await click("document.getElementById('queue-tab-published')")
  await waitUntil('The first Blog post is published in the queue', () => evaluate<boolean>(cdp, `
    [...document.querySelectorAll('#queue-results article')].some(row =>
      row.innerText.includes(${JSON.stringify(body)}) && row.querySelector('[data-target-chip][data-state="sent"]')?.textContent.includes('Blog'))
      && document.querySelector('#queue-tab-published [data-queue-tab-count]')?.textContent === '1'`), 5_000)
  const servedTabs = await evaluate<string[]>(cdp, `(async () => {
    const response = await fetch('/queue', { cache: 'no-store' })
    if (!response.ok) throw new Error('Queue document returned ' + response.status)
    const page = new DOMParser().parseFromString(await response.text(), 'text/html')
    return Array.from(page.querySelectorAll('[role="tablist"] [role="tab"][data-queue-tab]'), tab => tab.id)
  })()`)
  if (servedTabs.join(',') !== 'queue-tab-scheduled,queue-tab-drafts,queue-tab-published,queue-tab-attention')
    throw new Error(`Queue should render all four tabs in the document. Tabs received: ${servedTabs.join(', ') || 'none'}`)
  await click("document.getElementById('queue-tab-scheduled')")
}

async function checkRejectedPublishInputs(cdp: Cdp): Promise<void> {
  const text = 'Publish validation fixture fallback'
  const lead = 'Publish validation fixture lead'
  const reply = 'Publish validation fixture reply'
  const variant = 'Publish validation fixture variant'
  const threadError = spanishWorkspace ? 'No se pudo leer el hilo.' : 'Could not read the thread.'
  const variantError = spanishWorkspace
    ? 'El texto por canal está disponible para publicaciones individuales.'
    : 'Per-network text is available for single posts.'
  const cases = [
    { thread: '[', error: threadError },
    { thread: JSON.stringify([lead, ' ']), error: threadError },
    { thread: JSON.stringify([lead, reply]), variants: JSON.stringify({ blog: variant }), error: variantError },
  ]
  for (const { error, ...fields } of cases) {
    const result = await evaluate<{ status: number, error: string }>(cdp, `(async () => {
      const body = new URLSearchParams(${JSON.stringify({ text, providers: 'blog', ...fields })})
      const response = await fetch('/api/postline/publish', { method: 'POST', body })
      return { status: response.status, error: (await response.json()).error }
    })()`)
    if (result.status !== 422 || result.error !== error)
      throw new Error(`Publishing invalid thread input should return 422 with “${error}”. Got ${JSON.stringify(result)}.`)
  }

  using fixture = new Database(database)
  if (fixture.query('SELECT id FROM posts WHERE body IN (?, ?, ?, ?)').get(text, lead, reply, variant))
    throw new Error('The rejected publishing request wrote a post.')

  const disconnected = fixture.query<{ id: number }, [string]>(`INSERT INTO social_identities (uuid, provider, handle, auth_status)
    VALUES (?, 'mastodon', 'disconnected.example', 'revoked') RETURNING id`).get(crypto.randomUUID())!
  try {
    const result = await evaluate<{ status: number, error: string }>(cdp, `(async () => {
      const body = new URLSearchParams({ text: 'Disconnected destination fixture', providers: 'mastodon:${disconnected.id}' })
      const response = await fetch('/api/postline/queue', { method: 'POST', body })
      return { status: response.status, error: (await response.json()).error }
    })()`)
    const expected = spanishWorkspace
      ? 'La cuenta @disconnected.example de Mastodon está desconectada. Vuelve a conectarla en Configuración > Canales.'
      : 'Mastodon account @disconnected.example was disconnected. Reconnect it under Settings, Channels.'
    if (result.status !== 422 || result.error !== expected)
      throw new Error(`Queueing to a disconnected account should return 422 with “${expected}”. Got ${JSON.stringify(result)}.`)
    if (fixture.query("SELECT id FROM posts WHERE body = 'Disconnected destination fixture'").get())
      throw new Error('Queueing to a disconnected account wrote a post.')
  }
  finally {
    fixture.query('DELETE FROM social_identities WHERE id = ?').run(disconnected.id)
  }
}

async function checkSetupProviderRetry(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const actualFetch = window.fetch.bind(window)
    window.resumeProviderBootstrap = false
    window.fetch = (input, options) => {
      const request = new Request(input, options)
      if (new URL(request.url).pathname !== '/api/postline/bootstrap') return actualFetch(input, options)
      if (!window.resumeProviderBootstrap) {
        return Promise.resolve(Response.json({ ok: false, error: 'Temporarily unavailable' }, { status: 503 }))
      }
      return actualFetch(input, options).then(async response => {
        const payload = await response.json()
        const providers = payload.data.providers.map(provider => provider.provider !== 'bluesky' ? provider : {
          ...provider, connected: true, canPublish: true,
          accounts: [{ id: 101, provider: 'bluesky', handle: 'second-channel.example', connected: true, canPublish: true, isDefault: true }],
        })
        return Response.json({ ...payload, data: { ...payload.data, providers } })
      })
    }
  ` })
  try {
    await auditPage(`${site}/composer?setup=1&target=blog`, { cdp })
    const retry = "[...document.querySelectorAll('button')].find(button => button.textContent.includes('Try again') && button.getClientRects().length)"
    await waitUntil('The first registration provider read presents Retry', () => evaluate<boolean>(cdp, `Boolean(${retry})`), 5_000)
    await evaluate(cdp, `window.resumeProviderBootstrap = true; ${retry}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Retry preserves the chosen Blog and leaves Bluesky unselected', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-provider-toggle=blog]')?.getAttribute('aria-pressed') === 'true'
        && document.querySelector('[data-provider-toggle="bluesky:101"]')?.getAttribute('aria-pressed') === 'false'`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkListStates(cdp: Cdp): Promise<void> {
  const views = [
    {
      route: 'queue', path: '/api/postline/queue', fragments: ['queue-list-results'],
      stateFragment: 'queue-list-state',
      title: spanishWorkspace ? 'No hay publicaciones programadas' : 'No scheduled posts',
      loading: spanishWorkspace ? 'Cargando publicaciones' : 'Loading posts',
      data: { items: [], nextCursor: null },
    },
    {
      route: CHANNELS_PATH.slice(1), path: '/api/postline/bootstrap',
      title: spanishWorkspace ? 'No hay canales de publicación disponibles' : 'No publishing channels available',
      loading: spanishWorkspace ? 'Cargando canales de publicación' : 'Loading publishing channels',
      data: { providers: [], accounts: [], networkApps: [], unread: { inbox: 0, listening: 0 } },
    },
    {
      route: 'campaigns', path: '/api/postline/campaigns', fragments: ['campaign-controls', 'campaign-plan', 'campaign-assistant'],
      stateFragment: 'campaign-list-state',
      title: spanishWorkspace ? 'Planifica tu primera campaña' : 'Plan your first campaign',
      loading: spanishWorkspace ? 'Cargando campañas' : 'Loading campaigns',
      data: { campaigns: [], selected: null },
    },
    {
      route: 'analytics', path: '/api/postline/analytics', fragments: ['analytics-results'],
      stateFragment: 'analytics-state',
      title: spanishWorkspace ? 'Sin actividad de publicación en los últimos 30 días' : 'No publishing activity in the last 30 days',
      loading: spanishWorkspace ? 'Cargando estadísticas' : 'Loading analytics',
      data: { stats: { minSample: 3 }, totalPosts: 0, series: [], channelMix: [], windows: [], posts: [], page: 1, pageCount: 0 },
    },
    {
      route: 'writing', page: 'blog', path: '/api/postline/blog', fragments: ['writing-posts'],
      stateFragment: 'writing-post-state',
      title: spanishWorkspace ? 'Aún no hay publicaciones en el blog' : 'No blog posts yet',
      loading: spanishWorkspace ? 'Cargando publicaciones del blog' : 'Loading blog posts',
      data: { items: [] },
    },
    {
      route: 'activity', path: '/api/postline/activity', fragments: ['activity-send-results', 'activity-job-rows'],
      stateFragment: 'activity-send-state',
      title: spanishWorkspace ? 'Aún no se ha enviado nada' : 'Nothing has been sent yet',
      loading: spanishWorkspace ? 'Cargando actividad' : 'Loading activity',
      data: { events: [], jobs: [], nextCursor: null, scheduler: { state: 'ok', lastRunAt: null } },
    },
    {
      route: 'timeline', path: '/api/postline/bluesky/timeline', fragments: ['timeline-posts'],
      stateFragment: 'timeline-state',
      title: spanishWorkspace ? 'Aún no hay publicaciones en tu cronología' : 'No posts in your feed yet',
      loading: spanishWorkspace ? 'Cargando cronología' : 'Loading timeline',
      data: { connected: true, items: [] },
    },
    {
      route: 'inbox', path: '/api/postline/inbox', fragments: ['inbox-list-results', 'inbox-unavailable', 'inbox-conversation'],
      stateFragment: 'inbox-list-state',
      title: spanishWorkspace ? 'Conecta una red para leer mensajes' : 'Connect a network to read messages',
      loading: spanishWorkspace ? 'Cargando conversaciones' : 'Loading conversations',
      data: { conversations: [] },
    },
    {
      route: 'listening', path: '/api/postline/listening',
      fragments: ['listening-watches', 'listening-mentions', 'listening-clear-watch', 'listening-delete-watch', 'listening-scan', 'listening-inbox-controls'],
      stateFragment: 'listening-inbox-state',
      title: spanishWorkspace ? 'Crea tu primera regla de escucha' : 'Create your first listening rule',
      loading: spanishWorkspace ? 'Cargando menciones' : 'Loading mentions',
      data: { monitors: [], mentions: [], nextOffset: null },
    },
  ]
  const retryLabel = spanishWorkspace ? 'Volver a intentar' : 'Try again'
  const busyLabel = spanishWorkspace ? 'Reintentando…' : 'Trying again…'
  const queueViewLabel = spanishWorkspace ? 'Vista de la cola' : 'Queue view'
  const queueListLabel = spanishWorkspace ? 'Lista' : 'List'
  for (const view of views) {
    const queue = view.route === 'queue'
    const activity = view.route === 'activity'
    const timeline = view.route === 'timeline'
    const fragments = view.fragments ?? []
    const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
      const actualFetch = window.fetch.bind(window)
      const failedRead = new Promise(resolve => { window.failListLoad = resolve })
      const heldRetry = new Promise(resolve => { window.releaseListRetry = resolve })
      let reads = 0
      let interceptReads = true
      window.listRetryStarted = false
      window.resultFragmentReads = 0
      window.restoreListFetch = () => {
        interceptReads = false
        delete window.restoreListFetch
      }
      window.fetch = async (input, options) => {
        if (!interceptReads) return actualFetch(input, options)
        const fragment = new Headers(options?.headers).get('X-STX-Deferred-Fragment')
        if (${JSON.stringify(fragments)}.includes(fragment)) window.resultFragmentReads++
        const url = new URL(input instanceof Request ? input.url : input, location.href)
        const method = options?.method ?? (input instanceof Request ? input.method : 'GET')
        if (method !== 'GET' || url.pathname !== ${JSON.stringify(view.path)} || url.searchParams.has('calendar_from'))
          return actualFetch(input, options)
        if (++reads === 1) {
          await failedRead
          return Response.json({ ok: false, error: 'Temporary list failure' }, { status: 503 })
        }
        if (${queue}) {
          window.listRetryStarted = true
          await heldRetry
        }
        if (${activity} && url.searchParams.get('kind') === 'failed') {
          const older = url.searchParams.has('before')
          return Response.json({ ok: true, data: {
            events: [{ id: older ? 2 : 3, kind: 'failed', provider: 'bluesky', excerpt: older ? 'Older send' : 'Latest send' }],
            jobs: [{ job: 'PublishScheduledPosts', lastStatus: 'ok', lastStartedAt: null, lastDurationMs: 12 }],
            scheduler: { state: 'ok', lastRunAt: null },
            nextCursor: older ? null : 3,
          } })
        }
        if (${timeline} && reads > 2)
          return Response.json({ ok: true, data: { connected: false, items: [] } })
        return Response.json({ ok: true, data: ${JSON.stringify(view.data)} })
      }
    ` })
    try {
      await auditPage(`${site}/${view.route}`, { cdp })
      if (queue)
        await evaluate(cdp, `
          [...document.querySelectorAll('[aria-label="${queueViewLabel}"] button')]
            .find(button => button.textContent.trim() === ${JSON.stringify(queueListLabel)}).click()
          document.getElementById('queue-tab-scheduled').click()
        `)
      const channels = view.route === CHANNELS_PATH.slice(1)
      const container = queue ? '#queue-results' : channels ? '[data-workspace-channels]' : `[data-postline-page="${view.page ?? view.route}"]`
      const loadingSelector = channels ? '[data-channels-loading] [role=status]' : '[data-workspace-list-skeleton]'
      const skeleton = `document.querySelector('${container} ${loadingSelector}')`
      const errorState = `document.querySelector('${container} [data-stx-error-state]')`
      const retry = `${errorState}?.querySelector('button')`
      const empty = `document.querySelector('${container} [data-stx-empty-state]')`
      const scheduler = "document.querySelector('[data-activity-scheduler]')"
      const noJobs = "document.querySelector('[data-activity-no-jobs]')"
      await waitUntil(`${view.route} shows a named loading status`, () => evaluate<boolean>(cdp, `
        ${skeleton}?.getAttribute('role') === 'status' && ${skeleton}.textContent.trim() === ${JSON.stringify(view.loading)} && ${skeleton}.getClientRects().length > 0`), 5_000)
      const placeholder = channels ? `${skeleton}.parentElement.querySelector('[aria-hidden="true"]')` : `${skeleton}.querySelector('[aria-hidden="true"]')`
      if (!await evaluate<boolean>(cdp, `(() => {
        const shape = ${placeholder}
        if (!shape || shape.querySelector('[aria-live], [aria-busy], [role=status]')) return false
        if (${JSON.stringify(channels)}) {
          const bars = [...shape.children]
          const expectedHeights = [40, 16, 16]
          return bars.length === 3
            && bars.every((bar, index) => bar.getBoundingClientRect().height === expectedHeights[index]
              && getComputedStyle(bar).backgroundColor !== 'rgba(0, 0, 0, 0)')
        }
        const blocks = [...shape.querySelectorAll('.ws-skel')]
        return blocks.length >= 2
          && blocks.every(block => block.getBoundingClientRect().height >= 10
            && getComputedStyle(block).backgroundColor !== 'rgba(0, 0, 0, 0)')
      })()`)) fail(view.route, 'loading', 'the named loading status lost its decorative placeholder shape')
      if (production && view.stateFragment && !await evaluate<boolean>(cdp, `
        document.querySelector('[data-stx-fragment="request:${view.stateFragment}"]')?.childNodes.length === 0
      `)) fail(view.route, 'loading', 'the empty or error panel was present before the list request finished')
      if (activity && !await evaluate<boolean>(cdp, `
        ${scheduler}?.textContent.trim() === ${JSON.stringify(spanishWorkspace ? 'Cargando…' : 'Loading…')}
          && !${noJobs}?.getClientRects().length
      `)) throw new Error('Activity reported a scheduler result before the first response.')
      await evaluate(cdp, 'window.failListLoad()')
      await waitUntil(`${view.route} announces the load failure`, () => evaluate<boolean>(cdp, `
        ${errorState}?.getAttribute('role') === 'alert' && ${errorState}.getClientRects().length > 0
          && ${errorState}.textContent.includes('Temporary list failure') && !${empty}?.getClientRects().length`), 5_000)
      if (activity && !await evaluate<boolean>(cdp, `
        ${scheduler}?.textContent.trim() === ${JSON.stringify(spanishWorkspace ? 'El estado del programador no está disponible.' : 'Scheduler status is unavailable.')}
          && !${noJobs}?.getClientRects().length
      `)) throw new Error('Activity reported a scheduler result after the first response failed.')
      const label = await evaluate<string>(cdp, `${retry}?.textContent.trim()`)
      if (label !== retryLabel)
        throw new Error(`${view.route} retry uses ${JSON.stringify(label)} instead of ${JSON.stringify(retryLabel)}.`)
      await evaluate(cdp, `${retry}.focus()`)
      await pressKey(cdp, 'Enter', 13)
      if (queue) {
        await waitUntil('Queue announces the pending retry in the workspace language', () => evaluate<boolean>(cdp, `
          window.listRetryStarted && ${retry}?.disabled && ${retry}.getAttribute('aria-busy') === 'true'
            && ${retry}.textContent.trim() === ${JSON.stringify(busyLabel)}`), 5_000)
        await evaluate(cdp, 'window.releaseListRetry()')
      }
      await waitUntil(`${view.route} displays the empty result after retry`, () => evaluate<boolean>(cdp, `
        ${empty}?.getClientRects().length > 0 && ${empty}.textContent.includes(${JSON.stringify(view.title)})
          && !${errorState}.getClientRects().length && !${skeleton}.getClientRects().length`), 5_000)
      const focus = await evaluate<{ local: boolean, tag: string }>(cdp, `({
        local: Boolean(document.activeElement?.closest('${container}')) && document.activeElement.tabIndex === -1,
        tag: document.activeElement?.tagName,
      })`)
      if (!focus.local)
        throw new Error(`${view.route} retry left focus on ${focus.tag} outside the recovery target.`)
      if (production && fragments.length && !await evaluate<boolean>(cdp, `
        window.resultFragmentReads === 0 && ${JSON.stringify(fragments)}.every(name =>
          document.querySelector('[data-stx-fragment="request:' + name + '"]')?.childNodes.length === 0)
      `)) fail(view.route, 'empty', 'the empty view requested its result panels')
      if (activity) {
        if (!await evaluate<boolean>(cdp, `Boolean(${noJobs}?.getClientRects().length)`))
          throw new Error('Activity did not show that the successful response had no jobs.')
        const failed = spanishWorkspace ? 'Fallido' : 'Failed'
        const older = spanishWorkspace ? 'Cargar actividad anterior' : 'Load older activity'
        const button = (label: string) => `[...document.querySelectorAll('${container} button')].find(button => button.textContent.trim() === ${JSON.stringify(label)})`
        await evaluate(cdp, `${button(failed)}.click()`)
        await waitUntil('Activity mounts failed sends when the filter finds results', () => evaluate<boolean>(cdp, `
          Boolean(${button(older)}?.getClientRects().length)
            && document.querySelector('[data-activity-row]')?.textContent.includes('Latest send')`), 5_000)
        await evaluate(cdp, `${button(older)}.click()`)
        await waitUntil('Activity appends older sends to the same panel', () => evaluate<boolean>(cdp, `
          Array.from(document.querySelectorAll('[data-activity-row]')).map(row => row.textContent.includes('Older send')).join() === 'false,true'
            && !${button(older)}?.getClientRects().length`), 5_000)
        await waitUntil('Activity mounts the returned job rows', () => evaluate<boolean>(cdp, `
          Boolean(document.querySelector('[data-activity-job]')?.getClientRects().length)
            && !${noJobs}?.getClientRects().length`), 5_000)
        if (production && !await evaluate<boolean>(cdp, 'window.resultFragmentReads === 2'))
          throw new Error('Activity did not request each populated panel exactly once.')
      }
      if (timeline) {
        const connect = spanishWorkspace ? 'Conecta Bluesky para ver tu cronología' : 'Connect Bluesky to see your timeline'
        await evaluate(cdp, `document.querySelector('[data-timeline-refresh]').click()`)
        await waitUntil('Timeline shows the connection link when there is no account', () => evaluate<boolean>(cdp, `
          Array.from(document.querySelectorAll('${container} [data-stx-empty-state]')).some(panel =>
            panel.getClientRects().length && panel.textContent.includes(${JSON.stringify(connect)})
              && panel.querySelector('a')?.getAttribute('href') === '/settings?pane=channels')`), 5_000)
      }
    }
    finally {
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
      await evaluate(cdp, 'window.restoreListFetch?.()')
    }
  }
}

async function captureMarketingScreenshots(cdp: Cdp): Promise<void> {
  const draft = 'Our spring field guide is out. We spent a weekend walking the coastline to find the trails worth taking slowly.\n\nhttps://northstar.example/field-notes'
  const posts = [
    'The spring field guide is live. A weekend on the coast, mapped one trail at a time.',
    'Three things we packed for the coast, and one we would leave at home.',
    'The next field guide follows the river inland. Here’s a look at the route.',
  ]
  const seeded = await evaluate<boolean>(cdp, `(async () => {
    for (const [index, text] of ${JSON.stringify(posts)}.entries()) {
      const response = await fetch('/api/postline/queue', { method: 'POST', body: new URLSearchParams({
        text, providers: 'bluesky,linkedin', scheduled_at: '2099-04-' + (12 + index) + ' 13:00:00',
      }) })
      if (!response.ok) return false
    }
    return true
  })()`)
  if (!seeded) throw new Error('Could not seed the photographed Queue.')

  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const actualFetch = window.fetch.bind(window)
    const channels = {
      bluesky: { id: 101, handle: 'northstar.example' },
      linkedin: { id: 102, handle: 'Northstar Studio' },
    }
    window.fetch = (input, options) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href)
      if (url.pathname === '/api/postline/bluesky/link-preview') return Promise.resolve(Response.json({
        ok: true, data: { title: 'Northstar Field Notes', description: 'Trail notes and maps from the coast.', url: 'https://northstar.example/field-notes' },
      }))
      if (url.pathname === '/api/postline/system') return actualFetch(input, options).then(async response => {
        if (!response.ok) return response
        const payload = await response.json()
        return Response.json({ ...payload, data: { ...payload.data, scheduler: { state: 'ok', lastRunAt: new Date().toISOString() } } })
      })
      if (url.pathname !== '/api/postline/bootstrap') return actualFetch(input, options)
      return actualFetch(input, options).then(async response => {
        if (!response.ok) return response
        const payload = await response.json()
        const providers = payload.data.providers.map(provider => {
          const channel = channels[provider.provider]
          if (!channel) return provider
          const account = { ...channel, provider: provider.provider, connected: true, canPublish: true, isDefault: true }
          return { ...provider, ...account, accounts: [account] }
        })
        return Response.json({ ...payload, data: { ...payload.data, providers } })
      })
    }
  ` })
  const captures: Array<{ name: string, bytes: Buffer }> = []
  async function capture(name: string, clip: { x: number, y: number, width: number, height: number }) {
    await evaluate(cdp, 'document.fonts.ready')
    const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', {
      format: 'webp', quality: 88, clip: { ...clip, scale: 1 }, captureBeyondViewport: false,
    })
    captures.push({ name, bytes: Buffer.from(shot.data, 'base64') })
  }
  try {
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' })
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    for (const scheme of ['light', 'dark']) {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }],
      })
      const composer = await auditPage(`${site}/composer`, { cdp })
      for (const error of [...composer.errors, ...composer.failed]) fail('composer', scheme, error)
      await waitUntil('Sample Composer channels', () => evaluate<boolean>(cdp, `
        document.querySelector('[data-provider-toggle="bluesky:101"]')?.getAttribute('aria-pressed') === 'true'
          && document.querySelector('[data-provider-toggle="linkedin:102"]')?.getAttribute('aria-pressed') === 'true'`), 10_000)
      await evaluate(cdp, `(() => {
        const blog = document.querySelector('[data-provider-toggle=blog]')
        if (blog?.getAttribute('aria-pressed') === 'true') blog.click()
        const field = document.querySelector('[data-bluesky-text]')
        field.value = ${JSON.stringify(draft)}
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await waitUntil('Rendered Composer draft and link preview', () => evaluate<boolean>(cdp, `
        document.querySelector('[data-network-preview=bluesky] [data-link-preview]')?.textContent.includes('Northstar Field Notes')
          && document.querySelector('[data-network-preview=linkedin] [data-preview-copy]')?.textContent.includes('spring field guide')
          && document.documentElement.classList.contains('dark') === ${scheme === 'dark'}`), 10_000)
      await capture(`composer-${scheme}.webp`, { x: 0, y: 0, width: 1280, height: 685 })

      const queue = await auditPage(`${site}/queue`, { cdp })
      for (const error of [...queue.errors, ...queue.failed]) fail('queue', scheme, error)
      await waitUntil('The photographed Queue has its three scheduled posts', () => evaluate<boolean>(cdp, `
        [...document.querySelectorAll('#queue-results article')].filter(row => row.getClientRects().length).length === 3
          && document.querySelector('#queue-results').textContent.includes('spring field guide')
          && !document.querySelector('[data-scheduler-warning]').getClientRects().length`), 10_000)
      const origin = await evaluate<{ x: number, y: number }>(cdp, `(() => {
        const screen = document.querySelector('[data-testid=queue-page]').getBoundingClientRect()
        return { x: Math.floor(screen.x) - 12, y: Math.floor(screen.y) - 10 }
      })()`)
      await capture(`queue-${scheme}.webp`, { ...origin, width: 985, height: 680 })
    }
    if (failures.length) return
    mkdirSync(productImages, { recursive: true })
    for (const { name, bytes } of captures) writeFileSync(join(productImages, name), bytes)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
}

async function checkSpanishRejectedPosts(cdp: Cdp, cases: Array<{ path: string, fields: Record<string, string>, message: string }>): Promise<void> {
  const responses = await evaluate<Array<{ status: number, message: string }>>(cdp, `Promise.all(
    ${JSON.stringify(cases)}.map(async ({ path, fields }) => {
      const response = await fetch('/api/postline' + path, { method: 'POST', body: new URLSearchParams(fields) })
      return { status: response.status, message: (await response.json()).error }
    }),
  )`)
  const mismatch = cases.findIndex(({ message }, index) => responses[index]?.status !== 422 || responses[index]?.message !== message)
  if (mismatch >= 0)
    throw new Error(`Spanish error case ${mismatch + 1} for ${cases[mismatch]!.path} did not return the expected HTTP 422 message.`)
}

async function checkSpanishInbox(cdp: Cdp): Promise<void> {
  const fixture = new Database(database)
  try {
    const identity = fixture.query(`INSERT INTO social_identities (uuid, provider, handle, auth_status)
      VALUES (?, 'bluesky', 'bandeja.example', 'missing') RETURNING id`).get(crypto.randomUUID()) as { id: number }
    const conversation = fixture.query(`INSERT INTO dm_conversations (uuid, social_identity_id, provider, remote_id, participant_handle, last_message_at, last_message_preview, unread_count)
      VALUES (?, ?, 'bluesky', 'inbox-es-dm', 'autora.example', datetime('now', '-3 minutes'), 'Hola desde Bluesky', 1) RETURNING id`)
      .get(crypto.randomUUID(), identity.id) as { id: number }
    fixture.query(`INSERT INTO dm_messages (uuid, dm_conversation_id, provider, remote_id, direction, author_handle, body, sent_at)
      VALUES (?, ?, 'bluesky', 'inbox-es-message', 'incoming', 'autora.example', 'Hola desde Bluesky', datetime('now', '-3 minutes'))`)
      .run(crypto.randomUUID(), conversation.id)
    fixture.query(`INSERT INTO inbox_mentions (uuid, social_identity_id, remote_id, kind, author, body, url, posted_at)
      VALUES (?, ?, 'inbox-es-mention', 'mention', 'autora.example', 'Una mención pública', ?, datetime('now', '-3 minutes'))`)
      .run(crypto.randomUUID(), identity.id, 'https://bsky.app/profile/autora.example/post/abc')
  }
  finally {
    fixture.close()
  }

  const report = await auditPage(`${site}/inbox`, { cdp })
  for (const error of report.errors) fail('inbox', 'Spanish', error)
  for (const request of report.failed) fail('inbox', 'Spanish', request)
  const inbox = "document.querySelector('[data-testid=inbox-page][lang=es]')"
  const conversation = `[...${inbox}?.querySelectorAll('aside button') || []].find(button => button.innerText.includes('autora.example'))`
  await waitUntil('Spanish Inbox loads the unread conversation and date', () => evaluate<boolean>(cdp, `
    document.title === 'Postline - Bandeja de entrada'
      && ${inbox}?.querySelector('h1')?.textContent === 'Bandeja de entrada'
      && ${inbox}?.querySelector('select[aria-label="Red"] option')?.textContent === 'Todas las redes'
      && ${inbox}?.querySelector('[data-stx-fragment="request:inbox-conversation"]')
      && !${inbox}?.querySelector('[data-inbox-thread]')
      && ${inbox}?.innerText.includes('1 conversación · 1 sin leer')
      && ${conversation}?.querySelector('time')?.textContent.startsWith('hace ')
  `), 5_000)
  await evaluate(cdp, `${conversation}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Inbox opens and marks the conversation read', () => evaluate<boolean>(cdp, `
    ${inbox}?.innerText.includes('1 conversación · 0 sin leer')
      && ${conversation}?.getAttribute('aria-current') === 'true'
      && ${inbox}?.querySelector('[data-inbox-thread] article p')?.textContent === 'Hola desde Bluesky'
      && ${inbox}?.querySelector('textarea[aria-label="Responder"]')?.placeholder === 'Escribe una respuesta…'
  `), 5_000)

  const errors = await evaluate<Array<{ status: number, message: string }>>(cdp, `(async () => {
    const list = (await fetch('/api/postline/inbox').then(response => response.json())).data.conversations
    const id = list.find(row => row.participantHandle === 'autora.example').id
    const reply = body => fetch('/api/postline/inbox/reply', {
      method: 'POST', body: new URLSearchParams({ conversation_id: String(id), body }),
    })
    const responses = await Promise.all([
      fetch('/api/postline/inbox/thread?conversation_id=0'),
      reply(''),
      reply('a'.repeat(1001)),
      fetch('/api/postline/inbox/sync', {
        method: 'POST', body: new URLSearchParams({ twitter_identity_id: '0' }),
      }),
    ])
    return await Promise.all(responses.map(async response => ({ status: response.status, message: (await response.json()).error })))
  })()`)
  const expected = [
    'Esa conversación no está en tu bandeja de entrada.',
    'Escribe un mensaje antes de enviarlo.',
    'Los mensajes de Bluesky pueden tener hasta 1000 caracteres.',
    'Elige una cuenta de X en la Bandeja de entrada.',
  ]
  if (errors.length !== expected.length || errors.some(({ status, message }, index) => status !== 422 || message !== expected[index]))
    throw new Error('The Inbox API did not explain its rejected requests in Spanish.')

  const sections = `${inbox}.querySelector('[role=group][aria-label="Secciones de la bandeja de entrada"]')`
  const publicInbox = "document.querySelector('[data-testid=public-inbox]')"
  await checkDeferredPublicInbox(cdp)
  await evaluate(cdp, `${sections}.querySelectorAll('button')[1].focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Inbox loads the public mention', () => evaluate<boolean>(cdp, `
    ${publicInbox}?.querySelector('h2')?.textContent === 'Respuestas y menciones'
      && ${sections}.querySelector('button[aria-controls="inbox-public-activity"]')?.getAttribute('aria-pressed') === 'true'
      && ${publicInbox}?.querySelector('article')?.innerText.includes('Mención')
      && ${publicInbox}?.querySelector('article p')?.textContent === 'Una mención pública'
  `), 5_000)
  await evaluate(cdp, `${publicInbox}.querySelector('button[aria-label="Responder a autora.example"]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The public reply dialog has Spanish labels', () => evaluate<boolean>(cdp, `
    ${publicInbox}?.querySelector('dialog[open] h2')?.textContent === 'Respuesta pública'
      && ${publicInbox}?.querySelector('dialog[open] label')?.innerText.trim() === 'Texto de la respuesta'
  `), 5_000)
  const publicReply = `${publicInbox}.querySelector('dialog[open]')`
  await evaluate(cdp, `${publicReply}.querySelector('textarea').focus()`)
  await cdp.send('Input.insertText', { text: 'Una respuesta de prueba' })
  await evaluate(cdp, `${publicReply}.querySelector('button[type=submit]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish public reply explains its invalid Bluesky reference', () => evaluate<boolean>(cdp, `
    ${publicReply}?.querySelector('[role=alert]')?.textContent === 'No se pudo identificar la publicación original de Bluesky.'
  `), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escape closes the public reply dialog', () => evaluate<boolean>(cdp, `!${publicInbox}?.querySelector('dialog[open]')`), 5_000)
  await checkSpanishRejectedPosts(cdp, [
    { path: '/inbox/mentions/reply', fields: { id: '0', text: 'Prueba' }, message: 'Primero elige una respuesta o mención.' },
    { path: '/inbox/mentions/reply', fields: { id: '1', text: ' ' }, message: 'Escribe una respuesta de entre 1 y 4000 caracteres.' },
    { path: '/inbox/mentions/reply', fields: { id: '9007199254740991', text: 'Prueba' }, message: 'Esa respuesta o mención ya no está en la Bandeja de entrada.' },
    { path: '/inbox/mentions/read', fields: { id: '0' }, message: 'Elige una respuesta o mención para marcarla como leída.' },
  ])
}

async function checkSpanishListening(cdp: Cdp): Promise<void> {
  let monitorId: number
  {
    using fixture = new Database(database)
    const monitor = fixture.query(`INSERT INTO keyword_monitors (uuid, name, keywords, providers, last_checked_at)
      VALUES (?, 'Marca de prueba', '["Postline"]', '["bluesky"]', datetime('now', '-3 minutes')) RETURNING id`)
      .get(crypto.randomUUID()) as { id: number }
    monitorId = monitor.id
  }

  const listening = "document.querySelector('[data-testid=listening-page][lang=es]')"
  const mentions = `${listening}?.querySelector('[aria-label="Menciones de palabras clave"]')`
  const watch = `[...${listening}.querySelectorAll('aside button')].find(button => button.innerText.includes('Marca de prueba'))`
  const withoutMentions = await auditPage(`${site}/listening`, { cdp })
  for (const error of withoutMentions.errors) fail('listening', 'Spanish empty mentions', error)
  for (const request of withoutMentions.failed) fail('listening', 'Spanish empty mentions', request)
  await waitUntil('Listening shows a saved watch while its mentions are empty', () => evaluate<boolean>(cdp, `
    Boolean(${watch}?.getClientRects().length && ${mentions}?.querySelector('[data-stx-empty-state]')?.getClientRects().length)
      && Boolean(${mentions}?.querySelector('select[aria-label="Regla"]')?.getClientRects().length)
  `), 5_000)
  if (production && !await evaluate<boolean>(cdp, `
    document.querySelector('[data-stx-fragment="request:listening-mentions"]')?.childNodes.length === 0
  `)) fail('listening', 'Spanish empty mentions', 'the saved watch fetched the empty mention list')

  {
    using fixture = new Database(database)
    fixture.query(`INSERT INTO keyword_mentions (uuid, keyword_monitor_id, provider, remote_uri, url, author_handle, body, matched_keywords, posted_at)
      VALUES (?, ?, 'bluesky', 'at://did:plc:fixture/app.bsky.feed.post/es-mention', ?, 'autora.example', 'Una mención de Postline', '["Postline"]', datetime('now', '-3 minutes'))`)
      .run(crypto.randomUUID(), monitorId, 'https://bsky.app/profile/autora.example/post/es-mention')
  }

  const report = await auditPage(`${site}/listening`, { cdp })
  for (const error of report.errors) fail('listening', 'Spanish', error)
  for (const request of report.failed) fail('listening', 'Spanish', request)
  await waitUntil('Spanish Listening shows the mention, watch count, and last check', () => evaluate<boolean>(cdp, `
    document.title === 'Postline - Escucha'
      && ${listening}?.querySelector('h1')?.textContent === 'Escucha social'
      && ${listening}?.innerText.includes('1 regla activa · 1 sin leer · Última búsqueda: hace ')
      && ${mentions}?.innerText.includes('1 mención, 1 sin leer')
      && ${mentions}?.querySelector('select[aria-label="Regla"] option')?.textContent === 'Todas las reglas'
      && ${mentions}?.querySelector('article a[aria-label="Abrir mención"]')?.getClientRects().length > 0
  `), 5_000)
  await evaluate(cdp, `${watch}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Spanish watch opens in the editor from the keyboard', () => evaluate<boolean>(cdp, `
    ${listening}?.querySelector('aside h2')?.textContent === 'Editar regla de escucha'
      && ${listening}?.querySelector('input[placeholder="Menciones de la marca"]')?.value === 'Marca de prueba'
      && ${watch}?.getAttribute('aria-current') === 'true'
      && ${mentions}?.querySelector('select[aria-label="Regla"]')?.selectedOptions[0]?.textContent === 'Marca de prueba'
      && [...${listening}.querySelectorAll('aside button')].some(button => button.innerText === 'Eliminar' && button.getClientRects().length)
  `), 5_000)
  const network = `[...${listening}.querySelectorAll('fieldset button')].find(button => button.textContent.trim() === 'X')`
  await waitUntil('The X watch choice has its initial unpressed state', () => evaluate<boolean>(cdp, `${network}?.getAttribute('aria-pressed') === 'false'`), 5_000)
  await evaluate(cdp, `${network}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Listening selects the X network from the keyboard', () => evaluate<boolean>(cdp, `${network}.getAttribute('aria-pressed') === 'true'`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Listening deselects the X network from the keyboard', () => evaluate<boolean>(cdp, `${network}.getAttribute('aria-pressed') === 'false'`), 5_000)
  const clear = `${listening}.querySelector('button[aria-label="Limpiar formulario"]')`
  const tooltip = `document.getElementById(${clear}.getAttribute('aria-describedby'))`
  await waitUntil('The clear action is visible after the watch is selected', () => evaluate<boolean>(cdp, `
    Boolean(${clear}?.getClientRects().length && ${clear}.getAttribute('aria-describedby'))
  `), 5_000)
  await evaluate(cdp, `${clear}.focus()`)
  await waitUntil('Listening shows the localized clear tooltip on keyboard focus', () => evaluate<boolean>(cdp, `
    Boolean(${tooltip}?.getClientRects().length) && ${tooltip}.textContent.includes('Limpiar formulario')`), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Escape hides the clear tooltip and keeps focus', () => evaluate<boolean>(cdp, `
    !${tooltip}?.getClientRects().length && document.activeElement === ${clear}`), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Clearing the watch editor returns focus to its empty name field', () => evaluate<boolean>(cdp, `(() => {
    const name = ${listening}.querySelector('input[placeholder="Menciones de la marca"]')
    return name?.value === '' && document.activeElement === name && !${clear}?.getClientRects().length
      && ${watch}?.getAttribute('aria-current') !== 'true'
      && ${mentions}?.querySelector('select[aria-label="Regla"]')?.selectedOptions[0]?.textContent === 'Marca de prueba'
  })()`), 5_000)
  const markRead = `[...${mentions}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Marcar todo como leído')`
  await evaluate(cdp, `${markRead}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Listening records the mention as read', () => evaluate<boolean>(cdp, `(async () => {
    const payload = await fetch('/api/postline/listening').then(response => response.json())
    return ${mentions}?.innerText.includes('1 mención, 0 sin leer')
      && payload.data?.mentions?.some(mention => mention.body === 'Una mención de Postline' && mention.status === 'read')
  })()`), 5_000)

  await evaluate(cdp, `${watch}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const remove = `[...${listening}.querySelectorAll('aside button')].find(button => button.textContent.trim() === 'Eliminar')`
  await waitUntil('The saved watch can be removed', () => evaluate<boolean>(cdp, `Boolean(${remove}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${remove}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const confirm = `[...document.querySelectorAll('[role=alertdialog] button')].find(button => button.textContent.trim() === 'Eliminar regla')`
  await waitUntil('The watch removal opens a confirmation dialog', () => evaluate<boolean>(cdp, `Boolean(${confirm}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${confirm}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Removing the selected watch restores focus to the empty editor', () => evaluate<boolean>(cdp, `(() => {
    const name = ${listening}?.querySelector('input[placeholder="Menciones de la marca"]')
    return name?.value === '' && document.activeElement === name && !${watch}
      && ${mentions}?.querySelector('select[aria-label="Regla"]')?.value === '0'
      && !${mentions}?.querySelector('select[aria-label="Regla"]')?.getClientRects().length
  })()`), 5_000)
  await checkSpanishRejectedPosts(cdp, [
    { path: '/listening', fields: { name: 'a' }, message: 'Dale un nombre a la regla de escucha.' },
    { path: '/listening', fields: { name: 'Regla sin términos', keywords: 'a' }, message: 'Añade al menos una palabra clave de dos caracteres o más.' },
    { path: '/listening', fields: { name: 'Regla sin redes', keywords: 'Postline' }, message: 'Elige al menos una red para la regla.' },
    { path: '/listening/delete', fields: { id: '999999' }, message: 'No se encontró esa regla de escucha.' },
  ])

  {
    using fixture = new Database(database)
    const saved = await evaluate<boolean>(cdp, `(async () => {
      const body = JSON.stringify({ name: 'Regla sin conectar', keywords: ['Postline'], providers: ['mastodon'] })
      const response = await fetch('/api/postline/listening', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
      return response.ok && (await response.json()).ok === true
    })()`)
    const disconnected = fixture.query<{ id: number }, []>("SELECT id FROM keyword_monitors WHERE name = 'Regla sin conectar' AND account_id IS NOT NULL").get()?.id
    if (!saved || disconnected === undefined) throw new Error('Could not save the disconnected Mastodon watch in this workspace.')
    try {
      await auditPage(`${site}/listening`, { cdp })
      const scan = `[...${listening}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Buscar ahora' && button.getClientRects().length && !button.disabled)`
      await waitUntil('Listening can scan a saved watch', () => evaluate<boolean>(cdp, `Boolean(${scan})`), 5_000)
      await evaluate(cdp, `(() => {
        const send = window.fetch.bind(window)
        let intercepted = false
        const held = new Promise(resolve => { window.releaseOldListeningRead = resolve })
        window.fetch = async (input, options) => {
          const request = new Request(input, options)
          const path = new URL(request.url).pathname
          if (path === '/api/postline/listening/scan' && request.method === 'POST') {
            const response = await send(input, options)
            window.listeningScanResult = await response.clone().json()
            return response
          }
          if (intercepted || request.method !== 'GET' || path !== '/api/postline/listening') return send(input, options)
          intercepted = true
          const response = await send(input, options)
          window.oldListeningReadReady = true
          await held
          window.oldListeningReadReleased = true
          return response
        }
        window.dispatchEvent(new Event('postline:x-listening'))
      })()`)
      await waitUntil('Listening has a background response from before the scan', () => evaluate<boolean>(cdp, 'window.oldListeningReadReady === true'), 5_000)
      await evaluate(cdp, `(${scan}).focus()`)
      await pressKey(cdp, 'Enter', 13)
      const savedError = `(() => {
        const button = [...${listening}.querySelectorAll('aside button')].find(button => button.innerText.includes('Regla sin conectar'))
        const error = document.getElementById(button?.getAttribute('aria-describedby'))
        return Boolean(error?.getClientRects().length)
          && error.textContent === 'Conecta Mastodon en Canales para buscar publicaciones públicas.'
      })()`
      try {
        await waitUntil('A failed search explains how to connect Mastodon while an older read is pending', () => evaluate<boolean>(cdp, savedError), 5_000)
      }
      catch (error) {
        const status = fixture.query<{ last_error: string | null }, [number]>('SELECT last_error FROM keyword_monitors WHERE id = ?').get(disconnected)
        const result = await evaluate(cdp, 'window.listeningScanResult ?? null').catch(() => null)
        throw new Error(`${String(error)}. Saved watch ${disconnected}: ${JSON.stringify(status)}. Scan result: ${JSON.stringify(result)}`)
      }
      finally {
        await evaluate(cdp, 'window.releaseOldListeningRead()')
      }
      await waitUntil('The older Listening response has been released', () => evaluate<boolean>(cdp, 'window.oldListeningReadReleased === true'), 5_000)
      const keptError = await evaluate<boolean>(cdp, `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(${savedError}))))`)
      if (!keptError) fail('listening', 'Spanish scan after stale response', 'the older response replaced the watch error')
      const reloaded = await auditPage(`${site}/listening`, { cdp })
      for (const error of reloaded.errors) fail('listening', 'Spanish scan after reload', error)
      for (const request of reloaded.failed) fail('listening', 'Spanish scan after reload', request)
      await waitUntil('The watch keeps its last search failure after reload', () => evaluate<boolean>(cdp, savedError), 5_000)
    }
    finally {
      fixture.query('DELETE FROM keyword_monitors WHERE id = ?').run(disconnected)
    }
  }
}

async function checkSpanishListeningPagination(cdp: Cdp): Promise<void> {
  using databaseFixture = new Database(database)
  const seedWatch = databaseFixture.query<{ id: number }, [string, string]>(`INSERT INTO keyword_monitors (uuid, name, keywords, providers)
    VALUES (?, ?, '["Postline"]', '["bluesky"]') RETURNING id`)
  const seedMention = databaseFixture.query(`INSERT INTO keyword_mentions (uuid, keyword_monitor_id, provider, remote_uri, url, author_handle, body, matched_keywords, posted_at)
    VALUES (?, ?, 'bluesky', ?, ?, 'autora.example', ?, '["Postline"]', ?)`)
  const watches = databaseFixture.transaction(() => {
    const newWatch = seedWatch.get(crypto.randomUUID(), 'Menciones recientes')!.id
    const oldWatch = seedWatch.get(crypto.randomUUID(), 'Mención antigua')!.id
    const pagedWatch = seedWatch.get(crypto.randomUUID(), 'Menciones archivadas')!.id
    const add = (watchId: number, label: string, postedAt: string) => {
      const key = crypto.randomUUID()
      seedMention.run(key, watchId, `at://did:plc:fixture/app.bsky.feed.post/${key}`, `https://bsky.app/profile/autora.example/post/${key}`, label, postedAt)
    }
    for (let index = 0; index < 50; index++) add(newWatch, `Reciente ${index}`, '2026-11-25 12:00:00')
    add(oldWatch, 'Una mención antigua', '2026-11-24 12:00:00')
    add(pagedWatch, 'Última mención archivada', '2026-11-22 12:00:00')
    for (let index = 0; index < 50; index++) add(pagedWatch, `Archivada ${index}`, '2026-11-23 12:00:00')
    return { newWatch, oldWatch, pagedWatch }
  })()
  const intercept = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const listeningFetch = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      const hold = window.holdListeningResponse
      if (!hold || url.pathname !== '/api/postline/listening'
        || Number(url.searchParams.get('monitor_id')) !== hold.monitorId
        || Number(url.searchParams.get('offset')) !== hold.offset) return listeningFetch(input, options)
      window.holdListeningResponse = undefined
      const response = await listeningFetch(input, options)
      const payload = await response.json()
      return new Promise(resolve => {
        window.releaseListeningResponse = () => {
          const buffered = Response.json(payload, { status: response.status })
          buffered.json = async () => {
            window.listeningResponseRead = true
            return payload
          }
          window.releaseListeningResponse = undefined
          resolve(buffered)
        }
      })
    }
  ` })
  try {
    await auditPage(`${site}/listening`, { cdp })
    const results = "document.querySelector('[data-listening-results]')"
    const filter = `${results}.querySelector('select[aria-label="Regla"]')`
    const rows = `${results}.querySelectorAll('[data-listening-mention]')`
    const more = `[...${results}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cargar más menciones')`
    const select = (id: number) => evaluate(cdp, `(() => {
      const filter = ${filter}
      filter.value = '${id}'
      filter.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    const visibleRows = (count: number, text: string) => evaluate<boolean>(cdp, `
      ${rows}.length === ${count} && [...${rows}].some(row => row.getClientRects().length && row.textContent.includes(${JSON.stringify(text)}))
    `)
    const hold = (monitorId: number, offset = 0) => evaluate(cdp, `
      window.listeningResponseRead = false
      window.holdListeningResponse = { monitorId: ${monitorId}, offset: ${offset} }
    `)
    const waitForHeld = () => waitUntil('A real Listening response is buffered', () => evaluate<boolean>(cdp, 'Boolean(window.releaseListeningResponse)'), 5_000)
    const release = async () => {
      await evaluate(cdp, 'window.releaseListeningResponse()')
      await waitUntil('The buffered Listening response was read', () => evaluate<boolean>(cdp, 'window.listeningResponseRead === true'), 5_000)
    }
    const loadMore = async () => {
      await evaluate(cdp, `${more}.focus()`)
      await pressKey(cdp, 'Enter', 13)
    }

    await waitUntil('All watches opens on its first 50 mentions', () => visibleRows(50, 'Reciente'), 5_000)
    await hold(watches.pagedWatch)
    await select(watches.pagedWatch)
    await waitForHeld()
    await select(watches.oldWatch)
    await waitUntil('Selecting a watch finds its only mention beyond the first combined page', () => visibleRows(1, 'Una mención antigua'), 5_000)
    await release()
    if (!await visibleRows(1, 'Una mención antigua'))
      throw new Error('An earlier Listening filter response replaced the selected watch.')

    await select(watches.pagedWatch)
    await waitUntil('The archived watch has a first page and a Load more button', async () =>
      await visibleRows(50, 'Archivada') && await evaluate<boolean>(cdp, `Boolean(${more}?.getClientRects().length)`), 5_000)
    await hold(watches.pagedWatch, 50)
    await loadMore()
    await waitForHeld()
    await select(watches.oldWatch)
    await waitUntil('The selected watch stays navigable while a different page is pending', () => visibleRows(1, 'Una mención antigua'), 5_000)
    await release()
    if (!await visibleRows(1, 'Una mención antigua'))
      throw new Error('An earlier Listening page was appended to the selected watch.')

    await select(watches.pagedWatch)
    await waitUntil('Returning to the archived watch resets its page', () => visibleRows(50, 'Archivada'), 5_000)
    await loadMore()
    const last = `[...${rows}].find(row => row.textContent.includes('Última mención archivada'))`
    await waitUntil('Loading the final scoped page focuses the newly added mention', () => evaluate<boolean>(cdp, `
      ${rows}.length === 51 && document.activeElement === ${last} && !${more}?.getClientRects().length
    `), 5_000)

    await select(0)
    await waitUntil('Returning to All watches restores all recent mentions', () => visibleRows(50, 'Reciente'), 5_000)
    await hold(0, 50)
    await loadMore()
    await waitForHeld()
    await evaluate(cdp, `${filter}.focus()`)
    await release()
    await waitUntil('Loading another page respects a deliberate focus change', () => evaluate<boolean>(cdp, `
      ${rows}.length === 100 && document.activeElement === ${filter}
    `), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: intercept.identifier })
    databaseFixture.query('DELETE FROM keyword_mentions WHERE keyword_monitor_id IN (?, ?, ?)').run(watches.newWatch, watches.oldWatch, watches.pagedWatch)
    databaseFixture.query('DELETE FROM keyword_monitors WHERE id IN (?, ?, ?)').run(watches.newWatch, watches.oldWatch, watches.pagedWatch)
  }
}

async function checkSpanishAnalytics(cdp: Cdp): Promise<void> {
  const report = await auditPage(`${site}/analytics`, { cdp })
  for (const error of report.errors) fail('analytics', 'Spanish', error)
  for (const request of report.failed) fail('analytics', 'Spanish', request)
  const localizedResponse = await evaluate<boolean>(cdp, `(async () => {
    const [invalid, valid] = await Promise.all([
      fetch('/api/postline/analytics?days=8&page=1'),
      fetch('/api/postline/analytics?days=7&page=1'),
    ])
    const rejection = await invalid.json()
    const { data } = await valid.json()
    const day = data?.series[0]
    return invalid.status === 422 && rejection.error === 'Elige un intervalo de 7, 30 o 90 días y una página válida.'
      && valid.ok && day?.label === new Intl.DateTimeFormat('es', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day.date))
  })()`)
  if (!localizedResponse) throw new Error('The Analytics endpoint did not localize its date label and range validation.')
  const analytics = "document.querySelector('[data-testid=analytics-page][lang=es]')"
  const range = `${analytics}?.querySelector('select')`
  const dates = `${analytics}?.querySelector('details tbody')`
  await waitUntil('Spanish Analytics displays the Blog post, date options, and data table', () => evaluate<boolean>(cdp, `
    document.title === 'Postline - Estadísticas'
      && ${analytics}?.querySelector('h1')?.textContent === 'Estadísticas de publicación'
      && ${range}?.selectedOptions[0]?.textContent === 'Últimos 30 días'
      && ${analytics}?.querySelector('[data-analytics-total]')?.textContent === '1'
      && ${analytics}?.querySelector('[data-analytics-engagement]')?.textContent === 'No disponible'
      && ${dates}?.querySelector('tr:last-child td')?.textContent === new Intl.DateTimeFormat('es', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date())
  `), 5_000)
  const fixture = new Database(database)
  try {
    fixture.query(`INSERT INTO post_targets (uuid, post_id, provider, status, created_at, metrics)
      SELECT ?, id, 'bluesky', 'published', published_at, '{"likes":1,"replies":2}' FROM posts WHERE status='published'`)
      .run(crypto.randomUUID())
  }
  finally {
    fixture.close()
  }
  await evaluate(cdp, `
    const select = ${range}
    select.value = '7'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  `)
  try {
    await waitUntil('Spanish Analytics narrows the range and shows measured interactions', () => evaluate<boolean>(cdp, `
      ${range}?.selectedOptions[0]?.textContent === 'Últimos 7 días'
        && ${dates}?.querySelectorAll('tr').length === 7
        && ${analytics}?.querySelector('[data-analytics-engagement]')?.textContent === '3'
        && ${analytics}?.querySelector('[data-analytics-engagement-trend]')?.textContent === '1 Me gusta o reacción · 2 respuestas'
    `), 5_000)
  }
  catch (error) {
    const state = await evaluate<unknown>(cdp, `({
      range: ${range}?.value, rows: ${dates}?.querySelectorAll('tr').length,
      count: ${analytics}?.querySelector('[data-analytics-engagement]')?.textContent,
      metrics: ${analytics}?.querySelector('[data-analytics-engagement-trend]')?.textContent,
    })`)
    throw new Error(`${String(error)} (${JSON.stringify(state)})`)
  }

  const links = `${analytics}.querySelector('[data-tracked-links]')`
  await evaluate(cdp, `${links}.scrollIntoView()`)
  await waitUntil('The Spanish tracked-link form loads in view', () => evaluate<boolean>(cdp, `
    Boolean(${links}.querySelector('input[name=destination]')?.getClientRects().length)
  `), 5_000)
  await evaluate(cdp, `${links}.querySelector('input[name=destination]').focus()`)
  await cdp.send('Input.insertText', { text: 'ftp://example.org/articulo' })
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Analytics explains a rejected tagged URL', () => evaluate<boolean>(cdp, `
    ${links}.querySelector('[role=alert]')?.innerText === 'Introduce una dirección HTTP o HTTPS sin nombre de usuario ni contraseña.'
  `), 5_000)
  await evaluate(cdp, `${links}.querySelector('input[name=destination]').select()`)
  await cdp.send('Input.insertText', { text: 'https://example.org/articulo' })
  await evaluate(cdp, `${links}.querySelector('input[name=source]').focus()`)
  await cdp.send('Input.insertText', { text: 'boletin' })
  await evaluate(cdp, `${links}.querySelector('button[type=submit]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish tracked links builds the tagged URL', () => evaluate<boolean>(cdp, `
    ${links}.querySelector('h2')?.textContent === 'Enlaces con seguimiento'
      && ${links}.querySelector('[data-tracked-link-result]')?.value === 'https://example.org/articulo?utm_source=boletin'
      && ${links}.querySelector('[role=status]')?.innerText === 'El enlace está listo para copiar.'
  `), 5_000)
  await checkSpanishRejectedPosts(cdp, [
    { path: '/analytics/links/disable', fields: { code: 'invalid' }, message: 'Elige un enlace corto.' },
    { path: '/posting-slots', fields: { provider: 'invalid', weekday: '0', minute: '0' }, message: 'Elige una red, un día y una hora válidos para el horario de publicación.' },
    { path: '/draft-feeds', fields: { name: 'Fuente de prueba', url: 'ftp://example.org/feed' }, message: 'Introduce la dirección completa de una fuente pública HTTP o HTTPS.' },
    { path: '/recurring-posts', fields: { action: 'create', id: '0' }, message: 'Elige una publicación para repetir.' },
  ])
}

async function checkSpanishChannels(cdp: Cdp): Promise<void> {
  const report = await auditPage(`${site}${CHANNELS_PATH}&twitter=tested`, { cdp })
  for (const error of report.errors) fail('accounts', 'Spanish', error)
  for (const request of report.failed) fail('accounts', 'Spanish', request)
  await waitUntil('Spanish publishing channels, connection feedback, and Blog card', () => evaluate<boolean>(cdp, `
    document.title === 'Postline - Configuración'
      && document.querySelector('[data-settings-item=channels]')?.getAttribute('aria-selected') === 'true'
      && document.getElementById('publishing-channels-title')?.innerText === 'Canales de publicación'
      && document.querySelector('[data-channel="blog"]')?.innerText.includes('Incluido en Postline')
      && [...document.querySelectorAll('[data-workspace-channels] [role=status]')]
        .some(status => status.getClientRects().length && status.innerText.includes('Se verificó el inicio de sesión en X.'))
  `), 5_000)

  const browserSessionError = await evaluate<{ status: number, message: string }>(cdp, `(async () => {
    const response = await fetch('/api/postline/twitter/browser-session')
    const result = await response.json()
    return { status: response.status, message: result.error }
  })()`)
  if (browserSessionError.status !== 404
    || browserSessionError.message !== 'Las sesiones de X en el navegador están disponibles en la app de Postline para Mac.')
    throw new Error('The X browser session API did not return its Spanish desktop-only message.')

  await evaluate(cdp, `document.querySelector('[data-network-app=twitter] summary').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish X developer app form reveals its localized labels', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-network-app=twitter]')?.open
      && document.querySelector('[data-network-app=twitter] [data-app-client-id]')?.closest('label')?.innerText === 'ID de cliente'
      && document.querySelector('[data-network-app=twitter] [data-app-client-secret]')?.placeholder === 'Pega el secreto de cliente'
      && document.querySelector('[data-network-app=twitter] [data-app-direct-messages]')?.closest('label')?.innerText.includes('mensajes directos de pago')

  `), 5_000)

  const xApp = "document.querySelector('[data-network-app=twitter]')"
  await evaluate(cdp, `${xApp}.querySelector('[data-app-client-id]').focus(); ${xApp}.querySelector('[data-app-client-id]').select()`)
  await cdp.send('Input.insertText', { text: 'invalid client id' })
  await evaluate(cdp, `${xApp}.querySelector('button[type=submit]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Channels form displays its Spanish client ID error', () => evaluate<boolean>(cdp, `
    ${xApp}.querySelector('[data-network-app-feedback][role=alert]')?.innerText.includes(
      'Pega el ID de cliente que aparece en la consola de desarrolladores de la red. No contiene espacios.')
  `), 5_000)
  await checkSpanishRejectedPosts(cdp, [
    { path: '/network-apps/clear', fields: { provider: 'bluesky' }, message: 'Esa red no usa una aplicación propia.' },
    {
      path: '/network-apps', fields: { provider: 'twitter', client_id: 'fixture-client', public_client: '1', client_secret: 'fixture-secret' },
      message: 'Si la aplicación es pública, deja en blanco el secreto de cliente.',
    },
    {
      path: '/network-apps', fields: { provider: 'twitter', client_id: 'fixture-client', redirect_url: 'ftp://localhost' },
      message: 'La dirección de redirección debe empezar por http:// o https://.',
    },
  ])

  const guides = [
    { provider: 'twitter', slug: 'x', firstStep: 'Abre developer.x.com' },
    { provider: 'linkedin', slug: 'linkedin', firstStep: 'Abre linkedin.com/developers/apps' },
    { provider: 'instagram', slug: 'instagram', firstStep: 'En Instagram, cambia a una cuenta profesional' },
    { provider: 'threads', slug: 'threads', firstStep: 'Abre developers.facebook.com/apps' },
    { provider: 'reddit', slug: 'reddit', firstStep: 'Solicita acceso a la API' },
    { provider: 'bluesky', slug: 'bluesky', firstStep: 'En Bluesky, abre Settings' },
    { provider: 'mastodon', slug: 'mastodon', firstStep: 'En tu instancia, abre Preferences' },
    { provider: 'opentimes', slug: 'opentimes', firstStep: 'Inicia sesión en tu publicación de The Open Times' },
  ]
  for (const { provider, slug, firstStep } of guides) {
    const details = ['bluesky', 'mastodon', 'opentimes'].includes(provider)
      ? `document.querySelector('[data-channel=${provider}] details')`
      : `document.querySelector('[data-network-app=${provider}]')`
    if (provider !== 'twitter') {
      await evaluate(cdp, `${details}.querySelector('summary').focus()`)
      await pressKey(cdp, 'Enter', 13)
    }
    await waitUntil(`Spanish setup guide for ${provider}`, () => evaluate<boolean>(cdp, `
      ${details}?.open
        && ${details}.querySelector('ol')?.closest('[lang]')?.lang === 'es'
        && ${details}.querySelector('ol li')?.textContent.startsWith(${JSON.stringify(firstStep)})
        && ${details}.querySelector('a[href*="/docs/es/networks/"]')?.href.endsWith('/docs/es/networks/${slug}.md')
    `), 5_000)
  }

  await auditPage(`${site}${CLEANUP_PATH}`, { cdp })
  await waitUntil('The Spanish Cleanup pane opens', () => evaluate<boolean>(cdp, `
    Boolean(document.querySelector('[data-purge-card] summary')?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `document.querySelector('[data-purge-card] summary').focus()`)
  await pressKey(cdp, 'Enter', 13)
  const previewButton = "document.querySelector('[data-purge-preview-actions] button')"
  await waitUntil('Spanish cleanup controls are ready', () => evaluate<boolean>(cdp, `
    Boolean(${previewButton}?.getClientRects().length) && !${previewButton}.disabled`), 5_000)
  await evaluate(cdp, `${previewButton}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  try {
    await waitUntil('Spanish cleanup preview uses the workspace result and keeps deletion locked', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-purge-summary]')?.innerText === 'Se encontraron 0 publicaciones.'
        && document.querySelector('[data-purge-phrase]')?.innerText === 'DELETE 0 POSTS'
        && document.querySelector('[data-purge-confirmation-actions] button')?.disabled === true
        && document.querySelector('[data-purge-hint]')?.innerText === 'La vista previa no encontró publicaciones para eliminar.'
    `), 5_000)
  }
  catch (error) {
    const state = await evaluate(cdp, `({
      summary: document.querySelector('[data-purge-summary]')?.innerText,
      phrase: document.querySelector('[data-purge-phrase]')?.innerText,
      hint: document.querySelector('[data-purge-hint]')?.innerText,
      feedback: Array.from(document.querySelectorAll('[data-purge-feedback]'), node => node.innerText).filter(Boolean),
      deleteDisabled: document.querySelector('[data-purge-confirmation-actions] button')?.disabled,
    })`)
    throw new Error(`Spanish Cleanup did not show the empty preview. State: ${JSON.stringify(state)}`, { cause: error })
  }
  const rejection = await evaluate<{ status: number, error: string }>(cdp, `(async () => {
    const preview = await fetch('/api/postline/purge/preview?scope=tracked&providers=blog').then(response => response.json())
    if (preview.data?.matched !== 0 || preview.data?.confirmation !== 'DELETE 0 POSTS'
      || preview.data?.providers[0]?.skippedReason !== 'Gestiona las entradas desde el Blog.')
      throw new Error('Expected the empty Blog preview and Spanish skip reason.')
    const body = new URLSearchParams({ scope: 'tracked', providers: 'blog', preview_token: preview.data.previewToken, confirmation: 'incorrect' })
    const response = await fetch('/api/postline/purge', { method: 'POST', body })
    return { status: response.status, error: (await response.json()).error }
  })()`)
  if (rejection.status !== 422 || rejection.error !== 'Escribe «DELETE 0 POSTS» para confirmar. No se eliminó ninguna publicación.')
    throw new Error('Cleanup confirmation did not return the Spanish message with the exact phrase.')
}

async function checkSpanishCampaigns(cdp: Cdp): Promise<void> {
  const report = await auditPage(`${site}/campaigns`, { cdp })
  for (const error of report.errors) fail('campaigns', 'Spanish', error)
  for (const request of report.failed) fail('campaigns', 'Spanish', request)
  const page = `document.querySelector('[data-testid="campaigns-page"][lang="es"]')`
  const create = `[...${page}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Crear una campaña')`
  await waitUntil('The Spanish Campaigns empty state offers creation', () => evaluate<boolean>(cdp, `
    document.title === 'Postline - Campañas'
      && ${page}?.querySelector('h1')?.textContent === 'Campañas'
      && Boolean((${create})?.getClientRects().length)
  `), 5_000)
  await evaluate(cdp, `(${create}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  const input = (placeholder: string) => `${page}.querySelector('[placeholder=' + ${JSON.stringify(JSON.stringify(placeholder))} + ']')`
  const name = input('Lanzamiento de otoño')
  const goal = input('¿Qué quieres lograr con esta campaña?')
  await waitUntil('Opening the Spanish campaign brief focuses its name', () => evaluate<boolean>(cdp, `document.activeElement === ${name}`), 5_000)
  await checkAccessibleControls(cdp, 'Spanish campaign brief')
  await cdp.send('Input.insertText', { text: 'Campaña de prueba' })
  await evaluate(cdp, `${goal}.focus()`)
  await cdp.send('Input.insertText', { text: 'Explicar el lanzamiento' })
  await evaluate(cdp, `${name}.form.querySelector('button[type=submit]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  const plan = `${page}.querySelector('[aria-label="Plan de campaña"]')`
  const add = `${plan}.querySelector('[aria-current=date]')?.parentElement.querySelector('button')`
  await waitUntil('The saved campaign shows the Spanish calendar and action names', () => evaluate<boolean>(cdp, `
    ${page}.querySelector('#campaign-picker option:checked')?.textContent === 'Campaña de prueba'
      && [...${page}.querySelectorAll('dt')].some(label => label.innerText === 'Periodo')
      && ${plan}?.querySelector('button[aria-label="Seis semanas anteriores"]')?.getClientRects().length > 0
      && ${add}?.getAttribute('aria-label')?.startsWith('Añadir una publicación el ')
      && ${page}.querySelector('[aria-label="Herramientas de campaña"]')?.innerText.includes('Asistente de campaña')
  `), 5_000)
  const postTitle = input('Primer anuncio')
  await openCampaignDay(cdp, add, postTitle, 'Añadir una publicación el ')
  const postBody = input('Escribe la publicación…')
  await waitUntil('The Spanish planned post editor opens from the calendar', () => evaluate<boolean>(cdp, `
    Boolean(${postTitle}?.getClientRects().length)
      && ${page}.querySelector('option[value="follow-up"]')?.textContent.trim() === 'Seguimiento'
  `), 5_000)
  const channel = `[...${postTitle}.form.querySelectorAll('button[aria-pressed]')].find(button => button.textContent.trim().endsWith('Blog'))`
  await waitUntil('The planned post can select the Blog channel', () => evaluate<boolean>(cdp, `Boolean(${channel}?.getClientRects().length)`), 5_000)
  const pressed = await evaluate<string>(cdp, `${channel}.getAttribute('aria-pressed')`)
  await evaluate(cdp, `${channel}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Campaigns changes a planned post channel from the keyboard', () => evaluate<boolean>(cdp, `
    ${channel}?.getAttribute('aria-pressed') === '${pressed === 'true' ? 'false' : 'true'}'
  `), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Campaigns restores the original planned post channel choice', () => evaluate<boolean>(cdp, `
    ${channel}?.getAttribute('aria-pressed') === '${pressed}'
  `), 5_000)
  await evaluate(cdp, `${postTitle}.focus()`)
  await cdp.send('Input.insertText', { text: 'Anuncio de prueba' })
  await evaluate(cdp, `${postBody}.focus()`)
  await cdp.send('Input.insertText', { text: 'Una publicación para el plan.' })
  await evaluate(cdp, `${postTitle}.form.querySelector('button[type=submit]').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Spanish calendar shows the saved planned post', () => evaluate<boolean>(cdp, `
    [...${plan}.querySelectorAll('button[data-campaign-post]')].some(item => item.innerText.includes('Anuncio de prueba')
      && item.innerText.includes('Historia') && item.innerText.includes('idea'))
  `), 5_000)

  const campaignId = await evaluate<string>(cdp, `${page}.querySelector('#campaign-picker').value`)
  await checkSpanishRejectedPosts(cdp, [
    { path: '/campaigns', fields: { name: 'Campaña sin fecha' }, message: 'El inicio de la campaña debe ser una fecha válida.' },
    { path: '/campaigns/post', fields: { campaign_id: campaignId }, message: 'Escribe el título y el texto de la publicación.' },
    { path: '/campaigns/post', fields: { campaign_id: campaignId, title: 'Prueba', body: 'Texto', providers: 'blog', scheduled_at: '2099-02-30 09:00' }, message: 'Esa fecha u hora no existe. Comprueba el día y la hora.' },
  ])
  const schedule = `[...${page}.querySelectorAll('button')].find(button => button.innerText.trim() === 'Programar 1 publicación')`
  await waitUntil('The saved campaign offers scheduling', () => evaluate<boolean>(cdp, `Boolean(${schedule}?.getClientRects().length)`), 5_000)
  await evaluate(cdp, `${schedule}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Campaigns explains why the idea was not queued', () => evaluate<boolean>(cdp, `
    document.querySelector('#stx-toast-container')?.textContent.includes('No se programaron publicaciones')
      && document.querySelector('#stx-toast-container')?.textContent.includes('Anuncio de prueba: sigue siendo una idea. Márcala como lista para programarla')
  `), 5_000)
  const tools = `${page}.querySelector('[aria-label="Herramientas de campaña"]')`
  const generate = `[...${tools}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Pedir otra secuencia')`
  await waitUntil('The campaign can generate a local plan', () => evaluate<boolean>(cdp, `
    Boolean((${generate})?.getClientRects().length) && !(${generate}).disabled
  `), 5_000)
  await evaluate(cdp, `(${generate}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The local planner returns Spanish feedback and drafts', () => evaluate<boolean>(cdp, `
    ${tools}.querySelector('[data-role="assistant"]')?.innerText.includes('Preparé un plan local equilibrado.')
      && [...${plan}.querySelectorAll('button[data-campaign-post]')].some(item => item.innerText.includes('El primer adelanto'))
  `), 10_000)
}

async function checkSpanishSettings(cdp: Cdp): Promise<void> {
  const report = await auditPage(`${site}/settings`, { cdp })
  for (const error of report.errors) fail('settings', 'Spanish', error)
  for (const request of report.failed) fail('settings', 'Spanish', request)
  const settings = `document.querySelector('[data-testid="settings-page"][lang="es"]')`
  const general = `${settings}.querySelector('[data-settings-pane=general]')`
  const workspaceName = `${general}.querySelector('[data-setting=workspace-name] input')`
  const tab = (pane: string) => `${settings}.querySelector('[data-settings-item=${pane}]')`
  await waitUntil('Spanish Settings shows its navigation', () => evaluate<boolean>(cdp, `
    Boolean(${tab('deletion')}?.getClientRects().length)
  `), 5_000)
  await evaluate(cdp, `${tab('deletion')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Settings selects Cleanup before reload', () => evaluate<boolean>(cdp, `
    ${tab('deletion')}?.getAttribute('aria-selected') === 'true'
  `), 5_000)
  const restored = await auditPage(`${site}/settings`, { cdp })
  for (const error of restored.errors) fail('settings', 'Spanish reload', error)
  for (const request of restored.failed) fail('settings', 'Spanish reload', request)
  await waitUntil('Spanish Settings restores the last visited pane', () => evaluate<boolean>(cdp, `
    ${tab('deletion')}?.getAttribute('aria-selected') === 'true'
      && Boolean(${tab('general')}?.getClientRects().length)
  `), 5_000)
  await evaluate(cdp, `${tab('general')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Settings opens General with the localized search and controls', () => evaluate<boolean>(cdp, `
    document.title === 'Postline - Configuración'
      && ${tab('general')}?.getAttribute('aria-selected') === 'true'
      && ${settings}.querySelector('[data-settings-search-input]')?.placeholder === 'Buscar en la configuración'
      && ${settings}.querySelector('[data-settings-return]')?.innerText.trim() === 'Volver a Postline'
      && ${general}?.innerText.includes('Zona horaria')
      && Boolean(${workspaceName}?.value)
  `), 5_000)

  const save = `[...${general}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Guardar')`
  await evaluate(cdp, `${workspaceName}.focus(); ${workspaceName}.select()`)
  await cdp.send('Input.insertText', { text: 'Taller de publicaciones' })
  await waitUntil('The Spanish workspace preferences can be saved', () => evaluate<boolean>(cdp, `(${save})?.disabled === false`), 5_000)
  await evaluate(cdp, `(${save}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Saving the workspace displays the Spanish status and persists the name', () => evaluate<boolean>(cdp, `(async () => {
    const response = await fetch('/api/postline/settings/workspace').then(value => value.json())
    return response.data?.workspaceName === 'Taller de publicaciones'
      && ${general}.querySelector('[data-workspace-message]')?.innerText === 'Cambios guardados.'
  })()`), 5_000)
  await checkSpanishRejectedPosts(cdp, [
    { path: '/settings/workspace', fields: { name: 'A' }, message: 'Tu nombre debe tener entre 2 y 120 caracteres.' },
    { path: '/settings/workspace', fields: { workspaceName: 'A' }, message: 'El nombre del espacio de trabajo debe tener entre 2 y 120 caracteres.' },
    {
      path: '/settings/workspace', fields: { workspaceName: 'Cambios rechazados', timezone: 'Invalid/Zone' },
      message: 'Postline no reconoce la zona horaria «Invalid/Zone». Elige una de la lista, como Europe/Berlin.',
    },
    { path: '/settings/ai', fields: { provider: 'invalid' }, message: 'Elige Anthropic, OpenAI u Ollama.' },
    { path: '/settings/ai', fields: { model: 'a'.repeat(121) }, message: 'El nombre del modelo es demasiado largo.' },
    { path: '/settings/retention', fields: { days: '0' }, message: 'Conserva las publicaciones entre 1 y 3650 días.' },
    { path: '/purge', fields: { scope: 'tracked' }, message: 'Genera una vista previa primero. No se eliminó ninguna publicación.' },
    { path: '/accounts/default', fields: {}, message: 'Se necesita el identificador de la cuenta.' },
    { path: '/accounts/disconnect', fields: {}, message: 'Se necesita el identificador de la cuenta.' },
    { path: '/accounts/default', fields: { id: '9007199254740991' }, message: 'Esa cuenta no está conectada.' },
    { path: '/accounts/disconnect', fields: { id: '9007199254740991' }, message: 'Esa cuenta no está conectada.' },
  ])
  const serverLog = await evaluate<boolean>(cdp, `(async () => {
    const response = await fetch('/api/postline/desktop/reveal-log', { method: 'POST' })
    return response.status === 404 && (await response.json()).error === 'Solo la app para Mac tiene un registro que mostrar.'
  })()`)
  if (!serverLog) throw new Error('The hosted workspace did not return the localized Mac log message.')
  const persistedName = await evaluate<string>(cdp, `fetch('/api/postline/settings/workspace').then(response => response.json()).then(payload => payload.data?.workspaceName)`)
  if (persistedName !== 'Taller de publicaciones')
    throw new Error('A rejected workspace update changed the persisted name.')

  await evaluate(cdp, `${tab('appearance')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The appearance radio group has Spanish captions', () => evaluate<boolean>(cdp, `
    ${settings}.querySelector('[data-settings-pane=appearance] [role=radiogroup]')?.innerText.includes('Automática')
      && ${tab('appearance')}.getAttribute('aria-selected') === 'true'
  `), 5_000)

  await evaluate(cdp, `${tab('ai')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Spanish AI settings show the provider and planner status', () => evaluate<boolean>(cdp, `
    ${tab('ai')}.getAttribute('aria-selected') === 'true'
      && ${settings}.querySelector('[data-setting=ai-provider]')?.innerText.includes('Proveedor')
      && ${settings}.querySelector('[data-setting=ai-active]')?.innerText.includes('Planificador activo')
      && ${settings}.querySelector('[data-ai-active]')?.textContent.trim() !== '—'
  `), 5_000)

  await evaluate(cdp, `${tab('composer')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const autosave = `${settings}.querySelector('[data-setting=auto-save] button[role=switch]')`
  await waitUntil('Spanish Composer preferences expose the autosave switch', () => evaluate<boolean>(cdp, `
    Boolean(${autosave}?.getClientRects().length)
      && ${settings}.querySelector('[data-setting=auto-save]')?.innerText.includes('Guardar borradores automáticamente')
  `), 5_000)
  const before = await evaluate<string>(cdp, `${autosave}.getAttribute('aria-checked')`)
  await evaluate(cdp, `${autosave}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The autosave switch changes from the keyboard', () => evaluate<boolean>(cdp, `
    ${autosave}.getAttribute('aria-checked') !== ${JSON.stringify(before)}
  `), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The autosave switch restores the original choice', () => evaluate<boolean>(cdp, `
    ${autosave}.getAttribute('aria-checked') === ${JSON.stringify(before)}
  `), 5_000)

  await evaluate(cdp, `${tab('deletion')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const preview = `[...${settings}.querySelectorAll('[data-settings-pane=deletion] button')].find(button =>
    !button.closest('[data-purge-card]') && button.textContent.trim() === 'Ver qué publicaciones se eliminarían')`
  await waitUntil('Spanish retention preview is ready', () => evaluate<boolean>(cdp, `(${preview})?.disabled === false`), 5_000)
  await evaluate(cdp, `(${preview}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish retention preview reports zero matches and keeps deletion disabled', () => evaluate<boolean>(cdp, `(async () => {
    const response = await fetch('/api/postline/settings/retention').then(value => value.json())
    return response.data?.settings.enabled === false
      && ${settings}.querySelector('[data-retention-message]')?.textContent.trim()
        === 'Hay 0 publicaciones con más de 7 días. No se eliminó nada.'
  })()`), 5_000)

  await evaluate(cdp, `${tab('about')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish About shows the Postline version in the browser', () => evaluate<boolean>(cdp, `
    ${tab('about')}.getAttribute('aria-selected') === 'true'
      && ${settings}.querySelector('[data-setting=desktop-version]')?.innerText.includes('Versión de Postline')
      && ${settings}.querySelector('[data-setting=desktop-version]')?.innerText.match(/[0-9]+[.][0-9]+[.][0-9]+/)
  `), 5_000)

  await evaluate(cdp, `${tab('account')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const enable = `[...${settings}.querySelectorAll('[data-setting=two-factor] button')].find(button => button.textContent.trim() === 'Activar…')`
  await waitUntil('Spanish Account shows passkeys and two-factor controls', () => evaluate<boolean>(cdp, `
    ${tab('account')}.getAttribute('aria-selected') === 'true'
      && ${settings}.querySelector('[data-passkey-list]')?.innerText.includes('Aún no hay llaves de acceso.')
      && (${enable})?.disabled === false
  `), 5_000)
  await evaluate(cdp, `(${enable}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  const securitySetup = `${settings}.querySelector('[data-two-factor-setup]')`
  await waitUntil('The local authenticator setup shows Spanish instructions and a named QR code', () => evaluate<boolean>(cdp, `
    Boolean(${securitySetup}?.getClientRects().length)
      && ${securitySetup}.querySelector('img')?.alt === 'Código QR para tu aplicación de autenticación'
      && ${securitySetup}.innerText.includes('Escanea el código con tu aplicación de autenticación')
  `), 5_000)
  const codeName = 'Código de autenticación'
  const { nodes } = await cdp.send<{ nodes: AccessibleControl[] }>('Accessibility.getFullAXTree')
  if (!nodes.some(node => !node.ignored && node.role?.value === 'textbox' && node.name?.value === codeName))
    throw new Error('The authenticator code field has no Spanish name in the accessibility tree.')
  const recoveryLabel = await evaluate<string>(cdp, `
    ${settings}.querySelector('[data-security-confirm] input[autocomplete=one-time-code]')?.labels?.[0]?.textContent.trim()
  `)
  if (recoveryLabel !== 'Código de autenticación o recuperación')
    throw new Error('The recovery-code confirmation field has no Spanish label.')
  await evaluate(cdp, `[...${securitySetup}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cancelar').focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Cancelling the Spanish authenticator setup leaves two-factor off', () => evaluate<boolean>(cdp, `(async () => {
    const result = await fetch('/api/auth/two-factor').then(response => response.json())
    return !${securitySetup}?.getClientRects().length && result.data?.twoFactor === false
  })()`), 5_000)
  const badRecoveryCode = await evaluate<boolean>(cdp, `(async () => {
    const response = await fetch('/api/auth/two-factor/recovery-codes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '000000' }),
    })
    const result = await response.json()
    return response.status === 422 && result.code === 'invalid_code'
      && result.error === 'El código no es correcto. Comprueba tu aplicación de autenticación y vuelve a intentarlo.'
  })()`)
  if (!badRecoveryCode) throw new Error('The server did not return the localized recovery-code validation with status 422.')

  await evaluate(cdp, `${tab('data')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const data = `${settings}.querySelector('[data-settings-pane=data]')`
  const phrase = `${data}.querySelector('[data-delete-phrase] input')`
  const deleteButton = `[...${data}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Borrar todos los datos')`
  await waitUntil('Spanish Data shows the export and locks deletion behind the confirmation phrase', () => evaluate<boolean>(cdp, `
    ${data}.querySelector('a[download]')?.textContent.trim() === 'Exportar…'
      && ${data}.innerText.includes('Elegir un archivo…')
      && ${data}.innerText.includes('Escribe BORRAR TODO')
      && ${phrase}?.placeholder === 'BORRAR TODO'
      && (${deleteButton})?.disabled === true
  `), 5_000)
  await checkFilePickerFocus(cdp, `${data}.querySelector('input[type=file]')`, 'Elegir un archivo…')
  const archiveMessage = `${data}.querySelector('[data-workspace-data-message]')`
  for (const [content, message] of [
    ['{', 'Ese archivo no es una exportación de Postline.'],
    [JSON.stringify({ format: 'postline-workspace', version: 1000 }), 'Esa exportación se creó con una versión más reciente de Postline. Actualiza esta instalación antes de importarla.'],
    [JSON.stringify({ format: 'postline-workspace', version: 5, composerPresets: [], trackedLinks: [{}] }), 'Esa exportación contiene un enlace corto que no es válido.'],
  ]) {
    await evaluate(cdp, `(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([${JSON.stringify(content)}], 'invalid-postline-fixture.json', { type: 'application/json' }))
      const input = ${data}.querySelector('input[type=file]')
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await waitUntil('Invalid workspace archives explain the issue in Spanish', () => evaluate<boolean>(cdp, `
      ${archiveMessage}?.getAttribute('data-tone') === 'error'
        && ${archiveMessage}?.textContent.trim() === ${JSON.stringify(message)}`), 5_000)
  }
  await evaluate(cdp, `(async () => {
    const archive = await fetch(${data}.querySelector('a[download]').href)
    if (!archive.ok) throw new Error('Could not export the browser fixture')
    const transfer = new DataTransfer()
    transfer.items.add(new File([await archive.blob()], 'postline-fixture.json', { type: 'application/json' }))
    const input = ${data}.querySelector('input[type=file]')
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await waitUntil('The real archive reimport displays a result', () => evaluate<boolean>(cdp, `
    ${archiveMessage}?.getAttribute('data-tone') === 'success' && Boolean(${archiveMessage}?.textContent.trim())`), 10_000)
  const importSummary = await evaluate<string>(cdp, `${archiveMessage}.textContent.trim()`)
  if (!importSummary.includes('Se importaron 0 publicaciones') || !/Se conserv(?:ó|aron) [1-9][0-9]* elementos? existentes?/.test(importSummary))
    throw new Error(`Expected the Spanish archive summary for existing records. Received: ${importSummary}`)
  await evaluate(cdp, `${phrase}.focus()`)
  await cdp.send('Input.insertText', { text: 'borrar todo' })
  await waitUntil('Spanish confirmation is case-sensitive', () => evaluate<boolean>(cdp, `
    ${phrase}.value === 'borrar todo' && (${deleteButton})?.disabled === true
  `), 5_000)
  await evaluate(cdp, `${phrase}.select()`)
  await cdp.send('Input.insertText', { text: 'BORRAR TODO' })
  await waitUntil('The confirmation phrase makes the Spanish delete button available', () => evaluate<boolean>(cdp, `(${deleteButton})?.disabled === false`), 5_000)
  await evaluate(cdp, `(${deleteButton}).focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Spanish deletion dialog initially focuses Cancel', () => evaluate<boolean>(cdp, `
    document.activeElement?.textContent === 'Cancelar'
      && document.activeElement.closest('[role=alertdialog]')?.textContent.includes('Esta acción es irreversible.')
  `), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Cancel returns to the workspace data controls', () => evaluate<boolean>(cdp, `!document.querySelector('[role=alertdialog]')`), 5_000)

  await evaluate(cdp, `${tab('notifications')}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  const activity = `${settings}.querySelector('[data-setting=activity-alerts] button')`
  await waitUntil('Notifications shows the Spanish instructions and live mail status', () => evaluate<boolean>(cdp, `
    ${tab('notifications')}.getAttribute('aria-selected') === 'true'
      && ${activity}?.innerText.trim() === 'Abrir Actividad'
      && document.getElementById('settings-row-mail-status-description')?.innerText.includes('El correo queda en el registro')
  `), 5_000)
  await evaluate(cdp, `${activity}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Spanish Settings opens the Spanish Activity workspace', () => evaluate<boolean>(cdp, `
    location.pathname === '/activity' && Boolean(document.querySelector('[data-postline-page=activity][lang=es]'))
  `), 5_000)
}

async function checkSpanishComposerAttachments(cdp: Cdp): Promise<void> {
  await auditPage(`${site}/composer`, { cdp })
  await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
  const warnings = "document.querySelector('[data-image-warnings]')"
  const rows = "document.querySelectorAll('[data-attached-image]')"
  const deferred = `document.querySelector('[data-attached-images] [data-stx-fragment="request:composer-attachments"]')`
  if (production && !await evaluate<boolean>(cdp, `Boolean(${deferred}) && ${rows}.length === 0`))
    throw new Error('The empty Composer shipped its attachment rows.')
  const blog = "document.querySelector('[data-provider-toggle=blog]')"
  const video = "document.querySelector('[data-attached-video]')"
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/dL8AAAAASUVORK5CYII='
  const clip = readFileSync(join(root, 'tests/fixtures/postline-video.mp4')).toString('base64')
  const files = (names: string[], data: string, type: string) => evaluate(cdp, `(() => {
    const transfer = new DataTransfer()
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), character => character.charCodeAt(0))
    for (const name of ${JSON.stringify(names)}) transfer.items.add(new File([bytes], name, { type: ${JSON.stringify(type)} }))
    const input = document.querySelector('[data-attach-input]')
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)

  await waitUntil('Blog is ready for the Spanish attachment check', () => evaluate<boolean>(cdp, `Boolean(${blog})`), 5_000)
  await evaluate(cdp, `if (${blog}.getAttribute('aria-pressed') !== 'true') ${blog}.click()`)
  await files(['nota.txt'], 'YQ==', 'text/plain')
  await waitUntil('The file picker reports a Spanish validation error', () => evaluate<boolean>(cdp, `
    ${warnings}.innerText.trim() === 'No se pudo adjuntar nota.txt. Elige una imagen JPEG, PNG, WebP o GIF.'
      && ${rows}.length === 0 && (${!production} || Boolean(${deferred}))
  `), 5_000)
  await files(['primera.png', 'segunda.png'], png, 'image/png')
  const move = "document.querySelector('button[aria-label=\"Subir segunda.png\"]')"
  await waitUntil('Spanish image controls are named by file and position', () => evaluate<boolean>(cdp, `
    !${warnings}.innerText.trim() && ${rows}.length === 2 && !${deferred}
      && Boolean(${move}?.getClientRects().length)
      && Boolean(${rows}[1].querySelector('[aria-label="Texto alternativo de la imagen 2"]'))
  `), 5_000)
  await evaluate(cdp, `${move}.focus()`)
  const tooltip = `document.getElementById(${move}.getAttribute('aria-describedby'))`
  await waitUntil('The focused attachment button shows its localized tooltip', () => evaluate<boolean>(cdp, `
    Boolean(${tooltip}?.getClientRects().length) && ${tooltip}.textContent.trim() === 'Subir segunda.png'
  `), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Dismissing the tooltip keeps focus on the attachment button', () => evaluate<boolean>(cdp, `
    !${tooltip}?.getClientRects().length && document.activeElement === ${move}
  `), 5_000)
  await pressKey(cdp, 'Enter', 13)
  const moveBack = `document.querySelector('button[aria-label="Bajar segunda.png"]')`
  await waitUntil('The Spanish Move up control reorders images and updates their position controls', () => evaluate<boolean>(cdp, `
    ${rows}[0]?.querySelector('[data-image-name]')?.textContent === 'segunda.png'
      && ${move}?.disabled === true && ${moveBack}?.disabled === false
      && document.activeElement === ${rows}[0]?.querySelector('[data-image-alt]')
  `), 5_000)
  await evaluate(cdp, `${moveBack}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Spanish Move down control restores the image order', () => evaluate<boolean>(cdp, `
    ${rows}[0]?.querySelector('[data-image-name]')?.textContent === 'primera.png'
      && ${rows}[1]?.querySelector('[data-image-name]')?.textContent === 'segunda.png'
      && document.activeElement === ${rows}[1]?.querySelector('[data-image-alt]')
  `), 5_000)
  const remove = "document.querySelector('button[aria-label=\"Quitar segunda.png\"]')"
  await evaluate(cdp, `${remove}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Removing an image keeps keyboard focus on the remaining image', () => evaluate<boolean>(cdp, `
    ${rows}.length === 1 && ${rows}[0].querySelector('[data-image-name]')?.textContent === 'primera.png'
      && document.activeElement === ${rows}[0].querySelector('button[aria-label="Quitar primera.png"]')
  `), 5_000)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Removing the last image returns focus to Attach', () => evaluate<boolean>(cdp, `
    ${rows}.length === 0 && document.activeElement?.matches('button[data-attach-button], [data-attach-button] button')
  `), 5_000)

  await files(['prueba.mp4'], clip, 'video/mp4')
  await waitUntil('Spanish video preview names its controls and the unsupported channel', () => evaluate<boolean>(cdp, `
    ${video}?.videoWidth === 32 && ${video}.getAttribute('aria-label') === 'Vista previa del video'
      && Boolean(document.querySelector('[data-image-alt][aria-label="Texto alternativo del video"]'))
      && ${warnings}.innerText.includes('No se pueden publicar videos en Blog.')
      && document.querySelector('[data-bluesky-publish]').disabled
  `), 5_000)
  const invalid = await evaluate<{ status: number, error: string }>(cdp, `(async () => {
    const body = new FormData()
    body.set('providers', 'blog')
    body.set('text', 'Validación de archivo')
    body.set('video', new File(['uno'], 'prueba.mp4', { type: 'video/mp4' }))
    const response = await fetch('/api/postline/queue', { method: 'POST', body })
    return { status: response.status, error: (await response.json()).error }
  })()`)
  if (invalid.status !== 422 || invalid.error !== 'Adjunta un archivo MP4 que contenga una pista de video.')
    throw new Error('The Queue API did not return the Spanish video validation message.')
  await checkSpanishRejectedPosts(cdp, [{
    path: '/queue',
    fields: { providers: 'blog', text: 'Validación de dirección', image_url: 'http://localhost/' },
    message: 'Revisa la dirección de la imagen. Esa dirección no es accesible desde internet.',
  }])
  const preview = await evaluate<{ status: number, error: string }>(cdp, `(async () => {
    const query = new URLSearchParams({ url: 'dirección no válida' })
    const response = await fetch('/api/postline/bluesky/link-preview?' + query)
    return { status: response.status, error: (await response.json()).error }
  })()`)
  if (preview.status !== 422 || preview.error !== 'Esa dirección web no es válida.')
    throw new Error('Link preview validation did not return the Spanish invalid-address message.')
  await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
}

async function checkSpanishComposerEditing(cdp: Cdp): Promise<void> {
  const draftId = await evaluate<number>(cdp, `(async () => {
    const body = new URLSearchParams({ providers: 'blog', text: 'Borrador para revisar' })
    const response = await fetch('/api/postline/queue', { method: 'POST', body })
    if (!response.ok) throw new Error('Could not create the queued edit fixture')
    return (await response.json()).data.postId
  })()`)
  if (!Number.isSafeInteger(draftId)) throw new Error('The queued edit fixture did not return a post ID.')

  await auditPage(`${site}/composer?edit=99999999`, { cdp })
  await waitUntil('Composer reports the missing queued post in Spanish', () => evaluate<boolean>(cdp, `
    document.querySelector('#stx-toast-container')?.textContent.includes('No se encontró la publicación.')
  `), 5_000)

  await auditPage(`${site}/composer?edit=${draftId}`, { cdp })
  const editor = "document.querySelector('[data-richtext-host] [contenteditable=true]')"
  const count = "document.querySelector('[data-bluesky-count]')"
  await waitUntil('The Spanish Composer shows the queued post heading and count', () => evaluate<boolean>(cdp, `
    document.querySelector('[data-composer-heading]')?.textContent === 'Editando la publicación #${draftId}'
      && ${editor}?.textContent === 'Borrador para revisar'
      && Boolean(document.querySelector('[data-richtext-toolbar] [aria-label="Negrita"] [data-icon=bold]'))
      && ${count}?.textContent.includes('21 / 10000 caracteres')
      && ${count}.textContent.includes('1 publicación')
  `), 5_000)
  await evaluate(cdp, `${editor}.focus()`)
  await cdp.send('Input.insertText', { text: 'Cambio sin guardar. ' })
  await waitUntil('The queued post edit reaches the editor', () => evaluate<boolean>(cdp, `
    ${editor}?.textContent.includes('Cambio sin guardar.')
  `), 5_000)
  await evaluate(cdp, "document.querySelector('[data-postline-page=composer] a[href=\"/composer\"]').click()")
  const notice = "document.querySelector('[data-stx-toast-key=composer-unsaved]:not([data-stx-toast-exiting])')"
  const discard = `${notice}?.querySelector('[data-stx-toast-action]')`
  await waitUntil('Composer offers to discard the Spanish edit', () => evaluate<boolean>(cdp, `
    new URL(location.href).searchParams.get('edit') === '${draftId}'
      && ${notice}?.textContent.includes('Cambios sin guardar')
      && ${discard}?.textContent.trim() === 'Salir sin guardar'
  `), 5_000)
  await evaluate(cdp, `${discard}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('Discarding returns without changing the queued post', () => evaluate<boolean>(cdp, `(async () => {
    if (new URL(location.href).searchParams.has('edit')) return false
    const response = await fetch('/api/postline/queue/item?id=${draftId}')
    return (await response.json()).data?.text === 'Borrador para revisar'
  })()`), 5_000)
}

async function checkSpanishShell(cdp: Cdp): Promise<void> {
  await auditPage(`${site}/queue`, { cdp })
  const command = "document.querySelector('button[aria-controls=workspace-commands]')"
  const dialog = "document.getElementById('workspace-commands')"
  await waitUntil('The toolbar commands trigger has its Spanish name', () => evaluate<boolean>(cdp, `
    ${command}?.getAttribute('aria-label') === 'Abrir paleta de comandos'
      && ${command}.getAttribute('aria-expanded') === 'false'
  `), 5_000)
  await evaluate(cdp, `${command}.focus()`)
  await pressKey(cdp, 'Enter', 13)
  await waitUntil('The Spanish command palette opens and focuses the search', () => evaluate<boolean>(cdp, `
    ${dialog}.open && ${command}.getAttribute('aria-expanded') === 'true'
      && document.activeElement === ${dialog}.querySelector('input[type=search]')
  `), 5_000)
  await pressKey(cdp, 'Escape', 27)
  await waitUntil('Closing the Spanish command palette returns focus to the toolbar', () => evaluate<boolean>(cdp, `
    !${dialog}.open && ${command}.getAttribute('aria-expanded') === 'false' && document.activeElement === ${command}
  `), 5_000)

  const profileChannels = await openWorkspaceProfileWithKeyboard(cdp)
  if (!await evaluate<boolean>(cdp, `${profileChannels}.textContent.trim() === 'Canales'`))
    throw new Error('The Spanish account menu did not show the localized Channels link.')
  await pressKey(cdp, 'Escape', 27)

  await evaluate(cdp, "window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('offline'))")
  const offline = "document.querySelector('[data-stx-toast-key=postline-offline]')"
  await waitUntil('The workspace announces one Spanish offline notice', () => evaluate<boolean>(cdp, `
    document.documentElement.lang === 'es'
      && ${offline}?.getAttribute('role') === 'status'
      && document.querySelectorAll('[data-stx-toast-key=postline-offline]').length === 1
      && ${offline}.textContent.includes('Sin conexión')
      && ${offline}.textContent.includes('Las publicaciones programadas se enviarán a tiempo.')
  `), 5_000)
  await evaluate(cdp, "window.dispatchEvent(new Event('online'))")
  await waitUntil('The Spanish reconnect notice replaces the offline notice', () => evaluate<boolean>(cdp, `
    !${offline}
      && document.querySelector('[data-stx-toast-key=postline-online]')?.textContent.includes('Conexión restablecida')
  `), 5_000)

  await evaluate(cdp, `(() => {
    const calls = window.spanishShellCalls = { settings: null, menu: [], tooltip: '' }
    const fetchOriginal = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input, location.href).pathname
      if (path === '/api/postline/desktop/status')
        return Promise.resolve(Response.json({ ok: true, data: { paused: false, nextPostAt: '2026-12-18T11:30:00', unread: 2 } }))
      return fetchOriginal(input, init)
    }
    window.craft = {
      window: { open: async options => { calls.settings = options } },
      app: {},
      tray: {
        setTooltip: async value => { calls.tooltip = value },
        setMenu: async items => { calls.menu = items },
      },
    }
    window.dispatchEvent(new Event('craft:ready'))
  })()`)
  await waitUntil('The Mac status menu has Spanish actions, next-post time and unread count', () => evaluate<boolean>(cdp, `
    window.spanishShellCalls.tooltip === 'Postline: 2 avisos requieren atención'
      && window.spanishShellCalls.menu.some(item => item.label === 'Pausar publicaciones' && item.action === 'toggle-publishing')
      && window.spanishShellCalls.menu.some(item => item.label === '2 avisos requieren atención' && item.enabled === false)
      && window.spanishShellCalls.menu.some(item => item.label?.startsWith('Próxima publicación: ') && item.enabled === false)
  `), 5_000)
  await evaluate(cdp, "document.querySelector('[data-testid=postline-nav] a[href=\"/settings\"]').click()")
  await waitUntil('Native Settings opens with the Spanish window title', () => evaluate<boolean>(cdp, `
    window.spanishShellCalls.settings?.title === 'Configuración'
      && window.spanishShellCalls.settings.name === 'settings'
      && window.spanishShellCalls.settings.url === location.origin + '/settings'
  `), 5_000)
}

async function checkSpanishWorkspace(cdp: Cdp): Promise<void> {
  const fixture = await cdp.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: `
    const actualFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input, location.href).pathname
      if (path === '/api/postline/bluesky/timeline') {
        return Response.json({ ok: true, data: { connected: true, items: [{
          authorHandle: 'alice.example', authorName: 'Alice Example', body: 'Mi primera publicación.',
          postedAt: new Date(Date.now() - 10 * 60_000).toISOString(), postUrl: 'https://bsky.app/profile/alice.example/post/first',
        }] } })
      }
      const response = await actualFetch(input, init)
      if (path !== '/api/postline/bootstrap' || !response.ok) return response
      const payload = await response.json()
      return Response.json({ ...payload, data: { ...payload.data, unread: { inbox: 1, listening: 2 } } })
    }
  ` })
  try {
    const seeded = await evaluate<number>(cdp, `(async () => {
      const future = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 19).replace('T', ' ')
      const body = new URLSearchParams({ title: 'Publicación de prueba', text: 'Publicación de prueba', providers: 'blog', scheduled_at: future })
      return (await fetch('/api/postline/queue', { method: 'POST', body })).status
    })()`)
    if (seeded < 200 || seeded >= 300) throw new Error(`Could not schedule the Spanish date-picker fixture (HTTP ${seeded}).`)
    const report = await auditPage(`${site}/queue`, { cdp })
    for (const error of report.errors) fail('queue', 'Spanish', error)
    for (const request of report.failed) fail('queue', 'Spanish', request)
    await checkSpanishRejectedPosts(cdp, [
      { path: '/queue', fields: { providers: 'blog' }, message: 'Escribe el texto de la publicación.' },
      { path: '/queue', fields: { text: 'Publicación de prueba', providers: 'blog', next_slot: '1', scheduled_at: '2099-02-01 16:00:00' }, message: 'Elige un horario de publicación o una hora específica.' },
      { path: '/queue/undo-delete', fields: {}, message: 'Selecciona una retirada reciente para deshacerla.' },
      { path: '/queue/publish-now', fields: {}, message: 'Indica el identificador de la publicación.' },
    ])
    await waitUntil('Spanish navigation, headings, and unread labels', () => evaluate<boolean>(cdp, `
      document.querySelector('h1[lang="es"]')?.textContent === 'Publicaciones programadas'
        && document.querySelector('[data-testid=postline-nav] a[href="/queue"]')?.closest('[lang]')?.lang === 'es'
        && document.querySelector('[data-testid=postline-nav] a[href="/inbox"]')?.textContent.includes('1 mensaje sin leer')
        && document.querySelector('[data-testid=postline-nav] a[href="/listening"]')?.textContent.includes('2 menciones sin leer')
        && document.querySelector('[data-testid="queue-page"][lang="es"] input#queue-search')?.placeholder === 'Buscar en todas las publicaciones'
        && document.querySelector('[data-queue-tab][aria-selected="true"] span')?.textContent === 'Programadas'
    `), 5_000)

    await waitUntil('Spanish Queue panels', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-posting-slots] summary')?.textContent === 'Horarios de publicación'
        && document.querySelector('[data-draft-feeds] summary')?.textContent === 'Fuentes de borradores'
        && document.querySelector('[data-recurring-posts] summary')?.textContent === 'Publicaciones recurrentes'
    `), 5_000)
    await evaluate(cdp, "document.querySelector('[data-draft-feeds] summary').click()")
    await waitUntil('Spanish draft-feed form and empty state', () => evaluate<boolean>(cdp, `
      Boolean(document.querySelector('[data-draft-feed-form] button[type=submit]')?.textContent.trim() === 'Añadir fuente'
        && [...document.querySelectorAll('[data-draft-feeds] p')].some(node =>
          node.textContent === 'Aún no hay fuentes de borradores.' && node.getClientRects().length))
    `), 5_000)
    await evaluate(cdp, "document.querySelector('[data-draft-feeds] summary').click()")

    const select = `[...document.querySelectorAll('button[aria-pressed]')].find(button => button.textContent.trim() === 'Seleccionar publicaciones')`
    await waitUntil('Spanish scheduled post can be selected', () => evaluate<boolean>(cdp, `
      ${select} && !${select}.disabled && document.getElementById('queue-results')?.innerText.includes('Publicación de prueba')
    `), 5_000)
    await evaluate(cdp, `${select}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const picker = `document.querySelector('[data-schedule-day-details]')`
    const summary = `${picker}?.querySelector('summary')`
    await waitUntil('Spanish date picker is available', () => evaluate<boolean>(cdp, `Boolean(${summary}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${summary}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Spanish date picker exposes localized month buttons', () => evaluate<boolean>(cdp, `
      ${picker}?.open && Boolean(${picker}.querySelector('button[aria-label="Mes anterior"]')?.getClientRects().length
        && ${picker}.querySelector('button[aria-label="Mes siguiente"]')?.getClientRects().length)
    `), 5_000)
    await pressKey(cdp, 'Escape', 27)
    await waitUntil('Escape closes the date picker and restores focus', () => evaluate<boolean>(cdp, `
      !${picker}.open && document.activeElement === ${summary}
    `), 5_000)
    await evaluate(cdp, `${select}.focus()`)
    await pressKey(cdp, 'Enter', 13)

    await evaluate(cdp, "document.querySelector('[data-queue-tab][aria-selected=true]').focus()")
    await pressKey(cdp, 'ArrowRight', 39)
    await waitUntil('Spanish Queue tabs work with the keyboard', () => evaluate<boolean>(cdp, `
      document.activeElement?.getAttribute('aria-selected') === 'true'
        && document.activeElement?.querySelector('span')?.textContent === 'Borradores'
    `), 5_000)

    const calendar = "document.querySelector('[role=group][aria-label=\"Vista de la cola\"] button:nth-of-type(2)')"
    await evaluate(cdp, `${calendar}?.click()`)
    await waitUntil('Spanish calendar controls and abbreviations', () => evaluate<boolean>(cdp, `
      Boolean(document.querySelector('[aria-label="Calendario de la cola"]')?.getClientRects().length
        && document.querySelector('[aria-label="Mes anterior"]')
        && document.querySelector('[aria-label="Mes siguiente"]')
        && document.querySelector('[aria-label="Calendario de la cola"]').textContent.includes('lun.'))
    `), 5_000)

    await pressKey(cdp, 'k', 75, 2)
    await waitUntil('Spanish command palette opens with the keyboard', () => evaluate<boolean>(cdp, `
      document.querySelector('#workspace-commands[open] h2')?.textContent === 'Paleta de comandos'
        && document.activeElement?.getAttribute('aria-label') === 'Buscar comandos'
    `), 5_000)
    await cdp.send('Input.insertText', { text: 'cola' })
    await waitUntil('Spanish navigation result', () => evaluate<boolean>(cdp, `
      document.querySelector('#workspace-commands [role=option][lang=es]')?.textContent.includes('Ir a la vista')
    `), 5_000)
    await pressKey(cdp, 'Escape', 27)

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
    const mobile = await auditPage(`${site}/queue`, { cdp })
    for (const error of mobile.errors) fail('queue', 'Spanish mobile', error)
    for (const request of mobile.failed) fail('queue', 'Spanish mobile', request)
    const more = "document.querySelector('[data-postline-mobile-nav] button')"
    await waitUntil('Spanish mobile navigation', () => evaluate<boolean>(cdp, `
      ${more}?.innerText === 'Más' && ${more}.getAttribute('aria-expanded') === 'false'
        && document.documentElement.scrollWidth === window.innerWidth
    `), 5_000)
    await evaluate(cdp, `${more}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Spanish mobile menu', () => evaluate<boolean>(cdp, `
      document.querySelector('#workspace-more[open] h2')?.textContent === 'Más vistas'
        && document.querySelector('#workspace-more[open] [data-mobile-more-links] a[href="/analytics"]')?.textContent.trim() === 'Estadísticas'
    `), 5_000)

    await cdp.send('Emulation.clearDeviceMetricsOverride')
    const activity = await auditPage(`${site}/activity`, { cdp })
    for (const error of activity.errors) fail('activity', 'Spanish', error)
    for (const request of activity.failed) fail('activity', 'Spanish', request)
    await waitUntil('Spanish Activity heading and Blog send', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-testid="activity-page"][lang="es"] h1')?.textContent === 'Actividad'
        && document.title === 'Postline - Actividad'
        && document.querySelector('[aria-labelledby=activity-sends-heading] [data-activity-row]')?.innerText.includes('Enviado')
        && document.querySelector('[aria-labelledby=activity-sends-heading] [data-activity-row]')?.innerText.includes('Blog')
    `), 5_000)
    await waitUntil('Spanish Activity scheduler status', () => evaluate<boolean>(cdp, `
      document.querySelector('[aria-label="Tareas en segundo plano"]')?.innerText.includes('Aún no se ha ejecutado ninguna tarea.')
        && document.querySelector('[data-scheduler-warning]')?.innerText.includes('Inícialo con ./buddy schedule:run.')
    `), 5_000)
    await evaluate(cdp, `
      [...document.querySelectorAll('[role="group"][aria-label="Estado del envío"] button')].find(button =>
        button.innerText.trim() === 'Fallido').focus()
    `)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Spanish Activity failed-sends keyboard filter', () => evaluate<boolean>(cdp, `
      document.activeElement?.getAttribute('aria-pressed') === 'true'
        && document.querySelector('[aria-labelledby=activity-sends-heading]')?.innerText.includes('No hay envíos fallidos')
    `), 5_000)
    await checkActivityAlertFocus(cdp)

    const timeline = await auditPage(`${site}/timeline`, { cdp })
    for (const error of timeline.errors) fail('timeline', 'Spanish', error)
    for (const request of timeline.failed) fail('timeline', 'Spanish', request)
    await waitUntil('Spanish Bluesky Timeline shows the localized count and date', () => evaluate<boolean>(cdp, `
      document.title === 'Postline - Cronología'
        && document.querySelector('[data-testid="timeline-page"][lang="es"] h1')?.textContent === 'Cronología'
        && document.querySelector('[aria-label="Cronología de Bluesky"]')?.innerText.includes('1 publicación')
        && document.querySelector('[data-timeline-copy]')?.innerText === 'Mi primera publicación.'
        && document.querySelector('[aria-label="Abrir publicación en Bluesky"]')?.title === 'Abrir en Bluesky'
        && document.querySelector('[data-testid="timeline-page"] time')?.innerText.startsWith('hace ')
    `), 5_000)

    const writing = await auditPage(`${site}/writing`, { cdp })
    for (const error of writing.errors) fail('writing', 'Spanish', error)
    for (const request of writing.failed) fail('writing', 'Spanish', request)
    await waitUntil('Spanish Blog management shows the published post and controls', () => evaluate<boolean>(cdp, `
      document.querySelector('[data-testid="blog-page"][lang="es"] h1')?.textContent === 'Publicaciones de formato largo'
        && document.querySelector('[aria-label="Publicaciones del blog"] [data-blog-row]')?.innerText.includes('Publicada')
        && document.getElementById('import-heading')?.textContent === 'Importar publicaciones'
    `), 5_000)
    const blogRow = "document.querySelector('[aria-label=\"Publicaciones del blog\"] [data-blog-row]')"
    const editBlog = `${blogRow}.querySelector('[data-blog-edit]')`
    const composerTitle = "document.querySelector('[data-compose-title]')"
    const cancelBlog = "document.querySelector('[data-edit-banner] a')"
    const saveBlog = "document.querySelector('[data-bluesky-publish]')"
    await evaluate(cdp, `${editBlog}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Opening the Blog editor opens the full Composer and focuses the title', () => evaluate<boolean>(cdp, `
      location.pathname === '/composer' && new URLSearchParams(location.search).has('blog')
        && document.activeElement === ${composerTitle} && Boolean(document.querySelector('.wysiwyg-surface'))
    `), 5_000)
    await evaluate(cdp, `${cancelBlog}.click()`)
    await waitUntil('Cancelling a Blog edit returns to Blog management', () => evaluate<boolean>(cdp, `
      location.pathname === '/writing' && Boolean(${editBlog})
    `), 5_000)
    await evaluate(cdp, `${editBlog}.click()`)
    await waitUntil('Reopening the Blog editor in Composer focuses the title', () => evaluate<boolean>(cdp, `
      location.pathname === '/composer' && document.activeElement === ${composerTitle}
    `), 5_000)
    await evaluate(cdp, `(() => {
      const beforeSave = window.fetch.bind(window)
      window.fetch = (input, options) => {
        const response = beforeSave(input, options)
        if (new URL(input instanceof Request ? input.url : input, location.href).pathname !== '/api/postline/blog/update')
          return response
        window.fetch = beforeSave
        return new Promise(resolve => { window.finishBlogSave = () => resolve(response) })
      }
    })()`)
    await evaluate(cdp, `${composerTitle}.select()`)
    await pressKey(cdp, 'Backspace', 8)
    await evaluate(cdp, `${saveBlog}.click()`)
    await waitUntil('Saving the Blog edit announces progress while submitting', () => evaluate<boolean>(cdp, `
      Boolean(window.finishBlogSave) && ${saveBlog}.disabled && ${saveBlog}.getAttribute('aria-busy') === 'true'
        && ${saveBlog}.innerText.trim() === 'Guardando…'
    `), 5_000)
    await evaluate(cdp, 'window.finishBlogSave()')
    await waitUntil('Saving an empty Blog title gives a Spanish error without leaving Composer', () => evaluate<boolean>(cdp, `
      document.querySelector('#stx-toast-container')?.textContent.includes('La publicación del blog necesita un título.')
        && location.pathname === '/composer' && ${composerTitle}.value === ''
        && !${saveBlog}.disabled && ${saveBlog}.getAttribute('aria-busy') === 'false'
    `), 5_000)
    await evaluate(cdp, `${composerTitle}.focus()`)
    await cdp.send('Input.insertText', { text: 'Título revisado' })
    await evaluate(cdp, `${saveBlog}.click()`)
    await waitUntil('Saving a Blog edit updates the title and returns to Blog management', () => evaluate<boolean>(cdp, `
      location.pathname === '/writing' && ${blogRow}?.querySelector('h3')?.textContent === 'Título revisado'
    `), 5_000)
    const importPanel = "document.querySelector('[aria-labelledby=import-heading]')"
    const importInput = `${importPanel}.querySelector('input[type=file]')`
    await checkFilePickerFocus(cdp, importInput, 'Elegir un archivo')
    await evaluate(cdp, `(() => {
      const fetchImport = window.fetch.bind(window)
      window.fetch = async (input, options) => {
        const response = await fetchImport(input, options)
        const path = new URL(input instanceof Request ? input.url : input, location.href).pathname
        const body = options?.body
        if (path !== '/api/postline/import/posts' || !(body instanceof FormData)
          || !body.has('dry_run') || !String(body.get('csv')).includes('Archivo anterior')) return response
        const payload = await response.json()
        response.json = async () => {
          window.firstBlogPreviewRead = true
          return payload
        }
        return new Promise(resolve => {
          window.finishFirstBlogPreview = () => resolve(response)
        })
      }
      window.chooseBlogArchive = (name, csv) => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([csv], name, { type: 'text/csv' }))
        const input = document.querySelector('[aria-labelledby="import-heading"] input[type="file"]')
        input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      window.chooseBlogArchive('anterior.csv', 'title,body,date\\nArchivo anterior,Prueba,\\n')
    })()`)
    await waitUntil('The first Blog import preview is pending', () => evaluate<boolean>(cdp, 'Boolean(window.finishFirstBlogPreview)'), 5_000)
    await evaluate(cdp, `window.chooseBlogArchive('entradas.csv', 'title,body,date\\nOtra entrada,Texto de prueba,\\nFecha inválida,Texto de prueba,martes pasado\\n')`)
    const importStatus = `${importPanel}.querySelector('[role=status]')`
    const hasCurrentPreview = `
      ${importStatus}?.innerText === 'Vista previa: crear 1, actualizar 0, omitir 1.'
        && ${importInput}.getAttribute('aria-label') === 'Elegir un archivo'
        && ${importPanel}.querySelector('li')?.innerText === 'Fila 2: Postline no reconoce «martes pasado» como fecha'
    `
    await waitUntil('Spanish Blog import preview translates the server report and skipped row', () => evaluate<boolean>(cdp, hasCurrentPreview), 5_000)
    await evaluate(cdp, 'window.finishFirstBlogPreview()')
    await waitUntil('The earlier Blog preview response reaches the page', () => evaluate<boolean>(cdp, 'window.firstBlogPreviewRead === true'), 5_000)
    if (!await evaluate<boolean>(cdp, hasCurrentPreview))
      throw new Error('An earlier Blog import preview replaced the selected file’s report.')
    const importButton = `${importPanel}.querySelector('button')`
    await evaluate(cdp, `${importButton}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Blog imports only the file whose preview is shown', () => evaluate<boolean>(cdp, `
      ${importStatus}?.innerText === 'Importación: nuevas 1, actualizadas 0, omitidas 1.'
        && !${importButton}.getClientRects().length
        && [...document.querySelectorAll('[data-blog-row] h3')].some(title => title.textContent === 'Otra entrada')
        && ![...document.querySelectorAll('[data-blog-row] h3')].some(title => title.textContent === 'Archivo anterior')
    `), 5_000)
    const importedBlog = "[...document.querySelectorAll('[data-blog-row]')].find(row => row.querySelector('h3')?.textContent === 'Otra entrada')"
    const blogAction = (label: string) => `[...(${importedBlog})?.querySelectorAll('button') ?? []].find(button => button.innerText.trim() === ${JSON.stringify(label)})`
    for (const [action, next] of [['Retirar', 'Volver a publicar'], ['Volver a publicar', 'Retirar']] as const) {
      await waitUntil(`The Blog offers ${action}`, () => evaluate<boolean>(cdp, `
        Boolean(${blogAction(action)}?.getClientRects().length && !${blogAction(action)}.disabled)
      `), 5_000)
      await evaluate(cdp, `${blogAction(action)}.focus()`)
      await pressKey(cdp, 'Enter', 13)
      await waitUntil(`The Blog action changes to ${next}`, () => evaluate<boolean>(cdp, `
        Boolean(${blogAction(next)}?.getClientRects().length)
      `), 5_000)
    }
    await waitUntil('The imported Blog post can be deleted', () => evaluate<boolean>(cdp, `${blogAction('Eliminar')}?.disabled === false`), 5_000)
    await evaluate(cdp, `${blogAction('Eliminar')}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const confirmBlogDelete = "[...document.querySelectorAll('[role=alertdialog] button')].find(button => button.innerText.trim() === 'Eliminar publicación')"
    await waitUntil('Deleting the Blog post asks for confirmation by title', () => evaluate<boolean>(cdp, `
      Boolean(${confirmBlogDelete}?.closest('[role=alertdialog]')?.innerText.includes('Otra entrada'))
    `), 5_000)
    await evaluate(cdp, `${confirmBlogDelete}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The confirmed Blog post is removed', () => evaluate<boolean>(cdp, `
      !(${importedBlog}) && document.querySelector('#stx-toast-container')?.textContent.includes('Publicación eliminada.')
    `), 5_000)
    await checkSpanishInbox(cdp)
    await checkSpanishListening(cdp)
    await checkSpanishListeningPagination(cdp)
    await checkSpanishAnalytics(cdp)
    await checkThreadsCleanupSettings(cdp)
    await checkSpanishChannels(cdp)
    await checkSpanishCampaigns(cdp)
    await checkSpanishSettings(cdp)
    const composer = await auditPage(`${site}/composer`, { cdp })
    for (const error of composer.errors) fail('composer', 'Spanish', error)
    for (const request of composer.failed) fail('composer', 'Spanish', request)
    const editor = `document.querySelector('[data-testid="composer-page"][lang="es"]')`
    const menu = `${editor}.querySelector('[data-composer-actions] summary')`
    await waitUntil('Spanish Composer shows its heading, format, and primary action', () => evaluate<boolean>(cdp, `
      document.title === 'Postline - Redactar'
        && ${editor}.querySelector('[data-composer-heading]')?.textContent === 'Nueva publicación'
        && ${editor}.querySelector('[data-stx-segmented-control][aria-label="Formato de publicación"] [aria-label="Hilo"]')
        && ${editor}.querySelector('[data-bluesky-publish-label]')?.textContent === 'Publicar'
        && ${editor}.querySelector('#composer-preview-title')?.textContent === 'Vista previa'
    `), 5_000)
    const instagramChannel = `${editor}.querySelector('button[data-provider-toggle="instagram"]')`
    await waitUntil('Spanish Composer hides disconnected networks and keeps Blog ready', () => evaluate<boolean>(cdp, `
      !${instagramChannel}
        && Boolean(${editor}.querySelector('button[data-provider-toggle="blog"]')?.getClientRects().length)
        && ${editor}.querySelector('[data-bluesky-connection]')?.textContent.includes('con conexión')
    `), 5_000)
    await evaluate(cdp, `${menu}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The Spanish publishing menu opens from the keyboard', () => evaluate<boolean>(cdp, `
      ${menu}.parentElement.open && ${menu}.getAttribute('aria-label') === 'Opciones de publicación'
        && Boolean([...${menu}.parentElement.querySelectorAll('button')].find(button => button.textContent.trim() === 'Guardar borrador'))
    `), 5_000)
    const schedule = `${editor}.querySelector('[data-postline-schedule-picker] [data-date-time-trigger]')`
    await waitUntil('The Spanish scheduling picker is ready', () => evaluate<boolean>(cdp, `
      ${schedule}?.getAttribute('aria-expanded') === 'false' && ${schedule}.getClientRects().length > 0
    `), 5_000)
    await evaluate(cdp, `${schedule}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const hour = `${editor}.querySelector('[data-date-time-preset=hour]')`
    await waitUntil('Spanish Composer shows the one-hour choice and focuses the time field', () => evaluate<boolean>(cdp, `
      Boolean(${hour}?.getClientRects().length)
        && document.activeElement === ${editor}.querySelector('[data-date-time-clock]')
    `), 5_000)
    await waitUntil('The Spanish scheduling calendar formats its month in the workspace language', () => evaluate<boolean>(cdp, `(() => {
      const panel = ${editor}.querySelector('[data-date-time-panel]')
      const timeZone = document.getElementById(panel?.getAttribute('aria-describedby'))?.lastElementChild?.textContent
      if (!timeZone) return false
      const today = new Date()
      const month = new Intl.DateTimeFormat('es', { month: 'long', timeZone }).format(today)
      const year = new Intl.DateTimeFormat('es', { year: 'numeric', timeZone }).format(today)
      return [...panel.querySelectorAll('div')].some(element => element.textContent === month + ' ' + year)
    })()`), 5_000)
    await evaluate(cdp, `${hour}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Picking a time shows the Spanish scheduled action', () => evaluate<boolean>(cdp, `
      !${menu}.parentElement.open
        && ${editor}.querySelector('[data-bluesky-publish-label]')?.textContent.startsWith('Programar para ')
    `), 5_000)
    const optionError = await evaluate<{ status: number, message: string }>(cdp, `(async () => {
      const body = new URLSearchParams({ providers: 'blog', text: 'Validación de opciones', language: 'english' })
      const response = await fetch('/api/postline/queue', { method: 'POST', body })
      return { status: response.status, message: (await response.json()).error }
    })()`)
    if (optionError.status !== 422
      || optionError.message !== '"english" no es un código de idioma que Postline reconozca, como en o pt-BR.')
      throw new Error('The Queue API did not return the Spanish validation message for the language option.')

    const blog = `${editor}.querySelector('[data-provider-toggle=blog]')`
    await waitUntil('Spanish Composer loads the Blog channel', () => evaluate<boolean>(cdp, `Boolean(${blog}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `if (${blog}.getAttribute('aria-pressed') !== 'true') ${blog}.click()`)
    const rich = `${editor}.querySelector('[data-richtext-host] [contenteditable=true]')`
    await waitUntil('The Spanish Blog editor opens with a translated label and placeholder', () => evaluate<boolean>(cdp, `
      ${rich}?.getClientRects().length > 0
        && ${rich}.getAttribute('aria-label') === 'Texto de la publicación 1'
        && ${rich}.getAttribute('data-placeholder') === 'Escribe el artículo…'
    `), 10_000)
    const variants = `${editor}.querySelector('[data-variant-toggle]')`
    await waitUntil('The Spanish per-network text button starts collapsed', () => evaluate<boolean>(cdp, `
      Boolean(${variants}?.getClientRects().length) && ${variants}.getAttribute('aria-expanded') === 'false'
    `), 5_000)
    await evaluate(cdp, `${variants}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const variant = `${editor}.querySelector('[data-variant-row=blog][data-variant-action=fork] button[data-variant-edit]')`
    await waitUntil('Spanish per-network text shows its controls and shared text status', () => evaluate<boolean>(cdp, `
      ${variants}.textContent.trim() === 'Ocultar texto por red'
        && ${variants}.getAttribute('aria-expanded') === 'true'
        && ${variant}?.textContent.trim() === 'Personalizar'
        && ${variant}.closest('[data-variant-row]').textContent.includes('Usa el texto compartido')
    `), 5_000)
    await evaluate(cdp, `${variant}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    const variantField = `${editor}.querySelector('[data-variant-input=blog]')`
    await waitUntil('The localized Blog variant is named and focused', () => evaluate<boolean>(cdp, `
      document.activeElement === ${variantField}
        && ${variantField}?.getAttribute('aria-label') === 'Texto para Blog'
    `), 5_000)
    await evaluate(cdp, `${variantField}.select()`)
    await cdp.send('Input.insertText', { text: 'Texto propio' })
    const resetVariant = `${editor}.querySelector('[data-variant-row=blog][data-variant-action=reset] button[data-variant-edit]')`
    await waitUntil('The localized variant has a character count and a reset action', () => evaluate<boolean>(cdp, `
      ${resetVariant}?.textContent.trim() === 'Usar el texto compartido'
        && ${resetVariant}.closest('[data-variant-row]').textContent.includes('12 / 10000 caracteres')
    `), 5_000)
    await evaluate(cdp, `${resetVariant}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Resetting the variant restores the shared text', () => evaluate<boolean>(cdp, `!${variantField} && Boolean(${variant})`), 5_000)

    const threadFixtureDb = new Database(database)
    const threadRow = threadFixtureDb.query(`INSERT INTO social_identities
      (uuid, provider, handle, external_id, auth_status, access_token)
      VALUES (?, 'bluesky', 'thread-es.example', 'did:plc:thread-es', 'connected', 'fixture-token')
      RETURNING id`).get(crypto.randomUUID()) as { id: number }
    const threadIdentityId = Number(threadRow.id)
    threadFixtureDb.close()
    try {
      await auditPage(`${site}/composer`, { cdp })
      const threadChip = `${editor}.querySelector('[data-provider-toggle="bluesky:${threadIdentityId}"]')`
      await waitUntil('Spanish Composer loads the thread-capable channel', () => evaluate<boolean>(cdp, `
        Boolean(${threadChip}?.getClientRects().length)
      `), 5_000)
      await evaluate(cdp, `if (${threadChip}.getAttribute('aria-pressed') !== 'true') ${threadChip}.click()`)
      const thread = `${editor}.querySelector('[data-stx-segmented-control] button[aria-label=Hilo]')`
      await waitUntil('Spanish Thread control appears when a thread-capable channel is selected', () => evaluate<boolean>(cdp, `
        Boolean(${thread}?.getClientRects().length)
      `), 5_000)
      await evaluate(cdp, `${thread}.focus()`)
      await pressKey(cdp, 'Enter', 13)
      const reply = `${editor}.querySelector('[data-bluesky-text][aria-label="Texto de la publicación 2"]')`
      const removeReply = `${editor}.querySelector('button[aria-label="Quitar la publicación 2"]')`
      await waitUntil('Spanish thread shows the second post and names its controls', () => evaluate<boolean>(cdp, `
        ${thread}.getAttribute('aria-pressed') === 'true'
          && ${reply}?.getClientRects().length > 0 && ${removeReply}?.getClientRects().length > 0
          && ${reply}.closest('[data-composer-post]').querySelector('button[data-select-post]').innerText.trim() === 'Publicación 2'
      `), 5_000)
      const selectFirst = `${editor}.querySelector('button[data-select-post]')`
      const selectReply = `${reply}.closest('[data-composer-post]').querySelector('button[data-select-post]')`
      await evaluate(cdp, `${selectFirst}.focus()`)
      await pressKey(cdp, 'Enter', 13)
      await waitUntil('The first thread post is pressed after keyboard selection', () => evaluate<boolean>(cdp, `
        ${selectFirst}.getAttribute('aria-pressed') === 'true' && ${selectReply}.getAttribute('aria-pressed') === 'false'
      `), 5_000)
      await evaluate(cdp, `${selectReply}.focus()`)
      await pressKey(cdp, ' ', 32)
      await waitUntil('The second thread post is pressed after keyboard selection', () => evaluate<boolean>(cdp, `
        ${selectFirst}.getAttribute('aria-pressed') === 'false' && ${selectReply}.getAttribute('aria-pressed') === 'true'
      `), 5_000)
      await evaluate(cdp, `${reply}.focus()`)
      await cdp.send('Input.insertText', { text: 'Respuesta de prueba' })
      await evaluate(cdp, `${removeReply}.focus()`)
      await pressKey(cdp, 'Enter', 13)
      const removed = "document.querySelector('[data-stx-toast-key=composer-post-removed]:not([data-stx-toast-exiting])')"
      const undo = `${removed}?.querySelector('[data-stx-toast-action]')`
      await waitUntil('Removing a Spanish thread post offers a localized Undo', () => evaluate<boolean>(cdp, `
        !${reply} && ${removed}?.textContent.includes('Se quitó la publicación 2.') && ${undo}?.textContent === 'Deshacer'
      `), 5_000)
      await evaluate(cdp, `${undo}.click()`)
      await waitUntil('Undo restores the Spanish thread post', () => evaluate<boolean>(cdp, `${reply}?.value === 'Respuesta de prueba'`), 5_000)
      await evaluate(cdp, `${removeReply}.click()`)
      await evaluate(cdp, `${editor}.querySelector('[data-stx-segmented-control] button[aria-label=Individual]').focus()`)
      await pressKey(cdp, 'Enter', 13)
      await waitUntil('Spanish Composer returns to a single post', () => evaluate<boolean>(cdp, `
        ${editor}.querySelector('[data-stx-segmented-control] button[aria-label=Individual]').getAttribute('aria-pressed') === 'true'
      `), 5_000)
    }
    finally {
      const cleanup = new Database(database)
      try {
        cleanup.query('DELETE FROM post_targets WHERE social_identity_id = ?').run(threadIdentityId)
        cleanup.query('DELETE FROM social_identities WHERE id = ?').run(threadIdentityId)
      }
      finally {
        cleanup.close()
      }
      await evaluate(cdp, "localStorage.removeItem('postline:composer-draft:v1')")
    }
    await auditPage(`${site}/composer`, { cdp })
    await waitUntil('Spanish Blog editor is ready after thread check', () => evaluate<boolean>(cdp, `
      ${rich}?.getClientRects().length > 0
    `), 10_000)

    const writePost = async (text: string) => {
      await evaluate(cdp, `${rich}.focus()`)
      await cdp.send('Input.insertText', { text })
      await waitUntil('The Spanish post text reaches the editor', () => evaluate<boolean>(cdp, `
        ${rich}.textContent.includes(${JSON.stringify(text)})
          && !${editor}.querySelector('[data-bluesky-publish]').disabled
      `), 5_000)
    }
    await writePost('Borrador de verificación.')
    await pressKey(cdp, 's', 83, 4)
    await waitUntil('Saving a draft shows the Spanish confirmation', () => evaluate<boolean>(cdp, `
      ${editor}.querySelector('[data-composer-saved]')?.textContent.includes('Guardado a las ')
    `), 5_000)

    await writePost('Publicación programada de verificación.')
    await evaluate(cdp, `${menu}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The scheduling trigger is exposed by the publishing menu', () => evaluate<boolean>(cdp, `Boolean(${schedule}?.getClientRects().length)`), 5_000)
    await evaluate(cdp, `${schedule}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The reopened scheduling picker focuses the time field and enables the preset', () => evaluate<boolean>(cdp, `
      Boolean(${hour}?.getClientRects().length) && !${hour}.disabled
        && document.activeElement === ${editor}.querySelector('[data-date-time-clock]')
    `), 5_000)
    await evaluate(cdp, `${hour}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('The scheduled action is ready', () => evaluate<boolean>(cdp, `
      ${editor}.querySelector('[data-bluesky-publish-label]')?.textContent.startsWith('Programar para ')
    `), 5_000)
    await evaluate(cdp, `${rich}.focus()`)
    await pressKey(cdp, 'Enter', 13, 4)
    await waitUntil('Scheduling a post shows the Spanish confirmation', () => evaluate<boolean>(cdp, `
      document.querySelector('#stx-toast-container')?.textContent.includes('Se programó la publicación. Puedes gestionarla en la Cola.')
    `), 5_000)

    await writePost('Publicación inmediata de verificación.')
    await pressKey(cdp, 'Enter', 13, 4)
    const publishedToast = `[...document.querySelectorAll('#stx-toast-container [data-stx-toast]:not([data-stx-toast-exiting])')]
      .find(toast => toast.textContent.includes('Tu publicación está disponible en Blog.'))`
    const openPost = `(${publishedToast})?.querySelector('a[data-stx-toast-action]')`
    const copyLink = `(${publishedToast})?.querySelector('button[data-stx-toast-action]')`
    await waitUntil('Publishing to Blog shows its Spanish confirmation and link actions', () => evaluate<boolean>(cdp, `
      ${openPost}?.textContent === 'Abrir publicación' && ${copyLink}?.textContent === 'Copiar enlace'
    `), 5_000)
    const url = await evaluate<string>(cdp, `${openPost}.href`)
    const { targetInfo } = await cdp.send<{ targetInfo: { browserContextId?: string } }>('Target.getTargetInfo')
    await cdp.send('Browser.grantPermissions', {
      origin: site, browserContextId: targetInfo.browserContextId, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    })
    await cdp.send('Page.bringToFront')
    await evaluate(cdp, `${copyLink}.focus()`)
    await pressKey(cdp, 'Enter', 13)
    await waitUntil('Copying the Blog link writes its URL and shows Spanish feedback', () => evaluate<boolean>(cdp, `(async () =>
      (await navigator.clipboard.readText()) === ${JSON.stringify(url)}
        && document.querySelector('#stx-toast-container').textContent.includes('Enlace copiado al portapapeles.'))()`), 5_000)
  }
  finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fixture.identifier })
  }
  await checkSavedComposerText(cdp)
  await checkSpanishComposerAttachments(cdp)
  await checkSpanishComposerEditing(cdp)
}

async function checkWorkspace(cdp: Cdp, shard: WorkspaceShard = 'all'): Promise<void> {
  const isFlowsOnly = shard === 'flows' || shard === 'flows-1' || shard === 'flows-2'
  if (!isFlowsOnly)
    await checkSetupProviderRetry(cdp)
  const fixturesReady = await evaluate<string>(cdp, `(async () => {
    const draft = await fetch('/api/postline/queue', { method: 'POST', body: new URLSearchParams({ text: 'A draft for the keyboard smoke test', providers: 'bluesky' }) })
    if (!draft.ok) return 'could not create the queue fixture: ' + await draft.text()
    return 'ok'
  })()`)
  if (fixturesReady !== 'ok') throw new Error(fixturesReady)

  if (!isFlowsOnly) {
    for (const mode of MODES) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: mode.width, height: mode.height, deviceScaleFactor: 1, mobile: mode.mobile })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode.scheme }] })
      for (const view of VIEWS) {
        const report = await auditPage(`${site}/${view}`, { cdp })
        for (const error of report.errors) fail(view, mode.name, `console: ${error}`)
        for (const request of report.failed) fail(view, mode.name, `request failed: ${request}`)
        if (report.finalUrl && !report.finalUrl.includes(`/${view}`)) fail(view, mode.name, `landed on ${report.finalUrl}`)

        const overflow = await evaluate<number>(cdp, 'document.documentElement.scrollWidth - window.innerWidth')
        if (overflow > 1) fail(view, mode.name, `${overflow}px wider than the screen`)

        const shot = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(out, `${view}-${mode.name}.png`), Buffer.from(shot.data, 'base64'))
        if (mode.name === 'light') {
          if (view !== 'settings' && !await evaluate<boolean>(cdp, `(() => {
            const headers = document.querySelectorAll('#workspace-content [data-workspace-page-header]')
            return headers.length === 1 && Boolean(headers[0].querySelector('h1')?.textContent.trim())
          })()`)) fail(view, mode.name, 'the workspace page has no named shared header')
          await checkAccessibleControls(cdp, view)
          await checkWorkspaceSkipLink(cdp, view)
          if (view === 'queue') await checkQueueKeyboard(cdp)
        }
      }
    }
  }
  if (shard === 'views') return
  if (shard === 'all' || shard === 'flows' || shard === 'flows-1') {
    await checkDesktopUpdateControls(cdp)
    await checkNotificationSettings(cdp)
    await checkActivityAlertFocus(cdp)
    await checkWorkspaceShell(cdp)
    await checkWorkspaceCommands(cdp)
    await checkWorkspaceBootstrap(cdp)
    await checkSettingsChannels(cdp)
    await checkChannels(cdp)
    await checkUnreadableNetworkApp(cdp)
    await checkXPublicAppSettings(cdp)
    await checkThreadsCleanupSettings(cdp)
    await checkCleanupPreview(cdp)
    await checkDesktopNetworkConsent(cdp)
    await checkPublicInbox(cdp)
    await checkInboxRequestOwnership(cdp)
    await checkTwitterDmControls(cdp)
    await checkXBrowserSession(cdp)
    await checkInstagramPagePicker(cdp)
    await checkNetworkComponents(cdp)
    await checkLocalComposerDraft(cdp)
    await checkBrowserShare(cdp)
  }
  if (shard === 'all' || shard === 'flows' || shard === 'flows-2') {
    await checkComposerThreadDraft(cdp)
    await checkComposerPreferences(cdp)
    await checkSavedComposerText(cdp)
    await checkBrowserPasskey(cdp)
    await checkPhoneNavigation(cdp)
    await checkQueueRescheduling(cdp)
    await checkQueueCalendar(cdp)
    await checkQueueTargetStatuses(cdp)
    await checkPostingSlots(cdp)
    await checkRecurringPosts(cdp)
    await checkDraftFeeds(cdp)
    await checkCampaignScheduling(cdp)
    await checkCampaignLocalDates(cdp)
    await checkAnalytics(cdp)
    await checkSelectedXPostMetrics(cdp)
    await checkTrackedLinks(cdp)
    await checkListStates(cdp)
    await checkComposerNetworkOptions(cdp)
    await checkComposerVideo(cdp)
    await checkFirstComments(cdp)
    await checkWorkspaceErasure(cdp)
  }
}

interface FixtureServer {
  label: string
  process: OwnedProcess
  log: string
}

const servers: FixtureServer[] = []
function startServer(label: string, command: string[]): FixtureServer {
  const log = join(work, `${label}.stderr.log`)
  const stderr = openSync(log, 'w')
  // Buddy's production relay gives its independently owned worker 15 seconds
  // by default. Let the relay close that worker before its own owner exits.
  const configuredGrace = Number(process.env.SHUTDOWN_GRACE_MS)
  const buddyGrace = Number.isFinite(configuredGrace) && configuredGrace > 0 ? configuredGrace : 15_000
  try {
    const child = spawnOwnedProcess(command, { cwd: root, env, stdout: 'ignore', stderr, stopGraceMs: buddyGrace + 2_000 })
    const server = { label, process: child, log }
    servers.push(server)
    return server
  }
  finally {
    closeSync(stderr)
  }
}

async function waitForFixtureServer(server: FixtureServer, ready: () => Promise<boolean>): Promise<void> {
  let exit: OwnedProcessExit | undefined
  void server.process.exited.then((result) => { exit = result })
  await waitUntil(`The ${server.label}`, async () => Boolean(exit) || await ready())
  if (exit) throw new Error(`${server.label} exited before it was ready (${exit.signal ?? `exit ${exit.code}`}).`)
}

let exitCode = 0
let scanner: Awaited<ReturnType<typeof startClamavFixture>> | undefined
try {
  const clamd = process.env.POSTLINE_TEST_CLAMD?.trim()
  if (clamd) {
    scanner = await startClamavFixture(clamd)
    env.CLAMD_SOCKET = scanner.socket
    env.ZAVD_SOCKET = undefined
  }
  const migration = Bun.spawnSync(['./buddy', 'migrate', '--no-generate'], { cwd: root, env })
  if (migration.exitCode !== 0)
    throw new Error(`Could not migrate the browser fixture.
${migration.stdout.toString()}
${migration.stderr.toString()}`)
  const api = startServer('API', production ? ['./buddy', 'serve:api', '--port', String(API_PORT)] : ['./buddy', 'dev:api'])
  const frontend = startServer('site', ['./buddy', production ? 'serve' : 'dev:frontend'])
  await Promise.all([
    waitForFixtureServer(api, async () => (await fetch(`http://localhost:${API_PORT}/api/postline/health`)).status < 500),
    waitForFixtureServer(frontend, async () => (await fetch(`${site}/login`)).ok),
  ])
  mkdirSync(out, { recursive: true })

  const { cdp, close } = await launch({ viewport: { width: 1280, height: 800 } })
  try {
    if (production) await watchPageSecurity(cdp)
    await checkFirstRun(cdp)
    if (!marketingScreenshots && !workspaceBootstrapOnly && !campaignBriefOnly && workspaceShard !== 'flows') {
      await checkRejectedPublishInputs(cdp)
      await checkWorkspaceRequestErrors(cdp)
      await checkDeferredGeneralSettings(cdp)
    }
    if (workspaceBootstrapOnly) await checkWorkspaceBootstrap(cdp)
    else if (campaignBriefOnly) {
      if (spanishWorkspace) await checkSpanishCampaigns(cdp)
      else await checkCampaignLocalDates(cdp)
    }
    else if (marketingScreenshots) await captureMarketingScreenshots(cdp)
    else if (spanishWorkspace) {
      await checkSpanishShell(cdp)
      await checkSpanishWorkspace(cdp)
      await checkSelectedXPostMetrics(cdp)
      await checkUnreadableNetworkApp(cdp)
      await checkListStates(cdp)
      await checkLocalComposerDraft(cdp)
      await checkQueueTargetStatuses(cdp)
      await checkXBrowserSession(cdp)
      await checkDesktopNetworkConsent(cdp)
      await checkBrowserShare(cdp)
      await checkComposerNetworkOptions(cdp)
      await checkBrowserPasskey(cdp)
      await checkRecurringPosts(cdp)
      await auditPage(`${site}/postline-browser-check-not-found`, { cdp })
      await waitUntil('The missing-page fallback uses the workspace language', () => evaluate<boolean>(cdp, `
        document.documentElement.lang === 'es'
          && document.title === 'Postline - Página no encontrada'
          && document.querySelector('[data-testid=not-found-page] h1')?.textContent === 'Esta página no existe'
          && document.querySelector('[data-testid=not-found-page] a[href="/queue"]')?.textContent === 'Ver la cola'
      `), 5_000)
    }
    else await checkWorkspace(cdp, workspaceShard)
  }
  finally {
    await close()
    await closeSharedBrowsers()
  }
}
catch (error) {
  failures.push(error instanceof Error ? error.message : String(error))
}
finally {
  const stopped = await Promise.allSettled(servers.map(server => server.process.stop()))
  for (const [index, result] of stopped.entries()) {
    if (result.status === 'rejected') failures.push(`Could not stop ${servers[index]!.label}: ${String(result.reason)}`)
  }
  await scanner?.stop().catch((error: unknown) => failures.push(`Could not stop the scanner: ${String(error)}`))
  if (failures.length) {
    for (const server of servers) {
      const said = readFileSync(server.log, 'utf8').trim().split('\n').slice(-15).join('\n')
      if (said) failures.push(`${server.label} said:\n${said}`)
    }
  }
  rmSync(work, { recursive: true, force: true })
}

if (failures.length) {
  exitCode = 1
  console.error(`${failures.length} problem(s):\n${failures.map(line => `  ${line}`).join('\n')}`)
}
else {
  // eslint-disable-next-line no-console
  console.log(workspaceBootstrapOnly
    ? 'Workspace bootstrap was reused across client navigation and refreshed after a workspace change.'
    : campaignBriefOnly ? 'Campaign brief keyboard checks passed.'
    : marketingScreenshots
    ? `Product screenshots written to ${productImages}.`
    : spanishWorkspace ? 'Spanish workspace navigation, Queue, Activity, Timeline, Blog, Inbox, Listening, Analytics, Channels, Campaigns, Settings, and Composer passed.'
    : `Every view opened clean in ${MODES.map(mode => mode.name).join(', ')}. Screenshots in ${out}.`)
}
process.exit(exitCode)
