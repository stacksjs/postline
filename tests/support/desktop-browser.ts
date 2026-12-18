import { randomUUID } from 'node:crypto'

export interface BrowserHarness {
  readonly path: string
  readonly resultPath: string
  readonly verdict: PromiseWithResolvers<{ error?: string, cssBytes?: number }>
  handle(request: Request, launchUrl: string): Promise<Response> | Response | undefined
}

/** Test-only companion served on the agent's own loopback origin so Craft's same-origin bridge policy permits opening the workspace window. */
export function createBrowserHarness(): BrowserHarness {
  const path = '/' + randomUUID()
  const resultPath = path + '/result'
  const verdict = Promise.withResolvers<{ error?: string, cssBytes?: number }>()
  return {
    path,
    resultPath,
    verdict,
    handle(request, launchUrl) {
      const pathname = new URL(request.url).pathname
      if (request.method === 'POST' && pathname === resultPath) {
        return request.json().then((payload) => {
          verdict.resolve(payload as { error?: string, cssBytes?: number })
          return new Response(null, { status: 204 })
        })
      }
      if (request.method === 'GET' && pathname === path) {
        const page = `<!doctype html><script>(${driveWorkspace})(${JSON.stringify(launchUrl)}, ${JSON.stringify(resultPath)})</script>`
        return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
      }
      return undefined
    },
  }
}

/** Drive the actual Craft runtime against the compiled app's one-time launch URL. */
export async function checkWorkspaceInBrowser(harnessUrl: string, verdict: PromiseWithResolvers<{ error?: string, cssBytes?: number }>): Promise<number> {
  const binary = Bun.env.POSTLINE_SMOKE_CRAFT
  if (!binary) throw new Error('The compiled browser check requires the locked Craft runtime.')

  const child = Bun.spawn([binary, '--headless', '--url', harnessUrl], {
    stdout: 'inherit', stderr: 'inherit',
  })
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      verdict.promise,
      child.exited.then((code) => { throw new Error(`Craft exited before reporting a browser result (status ${code}).`) }),
      new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new Error('Craft did not report a browser result.')), 60_000) }),
    ])
    if (result.error) throw new Error(result.error)
    console.log(`Composer to Settings reused the shared stylesheet and downloaded ${result.cssBytes} bytes of new CSS.`)
    console.log('The compiled Mac views load and retry optional controls in Craft.')
    return 0
  }
  finally {
    clearTimeout(deadline)
    child.kill()
    await child.exited
  }
}

async function driveWorkspace(launchUrl: string, reportUrl: string): Promise<void> {
  const { origin } = new URL(launchUrl)
  const { craft } = globalThis as typeof globalThis & {
    craft: { window: {
      open(options: { name: string, url: string, headless: true, persistentStorage: true }): Promise<unknown>
      _call(action: string, data: { code: string } | { url: string }, target: string): Promise<unknown>
    } }
  }
  const name = 'compiled-workspace'
  const evaluate = (code: string, target = name) => craft.window._call('executeJavaScript', { code }, target)
  const waitFor = async (description: string, expression: string, target = name) => {
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (await evaluate(expression, target).catch(() => false) === true) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`The compiled desktop window did not ${description}.`)
  }
  const activate = async (selector: string) => {
    const element = `document.querySelector(${JSON.stringify(selector)})`
    await waitFor(`display ${selector}`, `Boolean(${element}?.getClientRects().length)`)
    await evaluate(`(${element}.click(), true)`)
  }
  const actions = "document.querySelector('[data-composer-actions]')"
  const picker = `${actions}?.querySelector('[data-date-time-trigger]')`
  let phase = 'open Composer'
  try {
    // Match the packaged workspace's shared WebKit cookie and preference store.
    await craft.window.open({ name, url: launchUrl, headless: true, persistentStorage: true })
    await waitFor('hydrate Composer', `Boolean(${actions} && window.craft &&
      document.readyState === 'complete' && typeof window.stx?.hydrate === 'function')`)
    const scheduleFragment = `${actions}.querySelector('[data-stx-fragment]')`
    if (!await evaluate(`Boolean(${scheduleFragment}) && !(${picker}) &&
      !performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname === ${scheduleFragment}.getAttribute('data-stx-fragment'))`))
      throw new Error('The desktop Composer downloaded its scheduling controls before opening the menu.')

    phase = 'load the Composer preview'
    const blog = '[data-provider-toggle="blog"]'
    await waitFor('show the Blog channel', `Boolean(document.querySelector('${blog}')?.getClientRects().length)`)
    if (!await evaluate(`document.querySelector('${blog}').getAttribute('aria-pressed') === 'true'`))
      await activate(blog)
    await waitFor('keep the Composer preview closed until requested', `!document.getElementById('c-prev')?.getClientRects().length`)
    await activate('[data-preview-toggle]')
    await waitFor('show the full-page Blog preview in place of the editor', `Boolean(document.getElementById('c-prev')?.getClientRects().length &&
      !document.querySelector('[data-composer-image-drop]')?.getClientRects().length &&
      document.querySelector('[data-network-preview="blog"] [data-preview-copy]')?.getClientRects().length &&
      document.querySelector('[data-preview-open-browser]')?.getClientRects().length)`)
    await activate('[data-preview-close]')
    await waitFor('close the Composer preview and restore the editor', `!document.getElementById('c-prev')?.getClientRects().length &&
      Boolean(document.querySelector('[data-composer-image-drop]')?.getClientRects().length)`)

    const stylesheetTiming = `JSON.stringify(performance.getEntriesByType('resource')
      .filter(entry => new URL(entry.name).origin === location.origin && entry.name.endsWith('.css'))
      .map(entry => ({ path: new URL(entry.name).pathname, transferred: entry.transferSize, bytes: entry.encodedBodySize })))`
    const readStylesheets = async () => JSON.parse(String(await evaluate(stylesheetTiming))) as { path: string, transferred: number, bytes: number }[]
    const composerStyles = await readStylesheets()

    phase = 'open the deferred command search'
    const commandTrigger = 'button[aria-controls="workspace-commands"]'
    const commandDialog = "document.getElementById('workspace-commands')"
    await waitFor('keep unopened command search deferred', `!${commandDialog}?.querySelector('[role=combobox]') &&
      Boolean(${commandDialog}?.querySelector('[data-stx-fragment]'))`)
    await activate(commandTrigger)
    await waitFor('load and focus command search', `${commandDialog}?.open &&
      document.activeElement?.matches('#workspace-commands [role=combobox]') &&
      document.querySelector('${commandTrigger}')?.getAttribute('aria-expanded') === 'true'`)
    await activate('#workspace-commands button[data-command-close]')
    await waitFor('close the command dialog', `!${commandDialog}?.open &&
      document.querySelector('${commandTrigger}')?.getAttribute('aria-expanded') === 'false'`)

    phase = 'fail the first schedule fragment request'
    await evaluate(`(() => {
      const path = ${actions}.querySelector('[data-stx-fragment]').getAttribute('data-stx-fragment')
      const send = window.fetch.bind(window)
      window.scheduleFragmentRequests = 0
      window.fetch = (input, options) => {
        if (new URL(input instanceof Request ? input.url : input, location.href).pathname === path && ++window.scheduleFragmentRequests === 1)
          return Promise.resolve(new Response(null, { status: 503 }))
        return send(input, options)
      }
      return true
    })()`)
    await activate('[data-composer-actions] summary')
    const retry = `${actions}.querySelector('button[data-deferred-retry]')`
    await waitFor('offer a retry', `Boolean(${retry}?.getClientRects().length) && window.scheduleFragmentRequests === 1`)

    phase = 'retry and open the Composer date picker'
    await activate('[data-composer-actions] button[data-deferred-retry]')
    await waitFor('load the date picker on retry', `${picker}?.getAttribute('aria-expanded') === 'false' && window.scheduleFragmentRequests === 2`)
    await activate('[data-composer-actions] [data-date-time-trigger]')
    await waitFor('open the loaded date picker', `${picker}?.getAttribute('aria-expanded') === 'true' &&
      Boolean(document.querySelector('[data-date-time-panel]')?.getClientRects().length)`)

    phase = 'open Queue'
    await craft.window._call('loadURL', { url: `${origin}/queue` }, name)
    await waitFor('hydrate Queue', `document.readyState === 'complete' &&
      Boolean(document.querySelector('[data-queue-tab][aria-selected="true"]') &&
        document.querySelector('[data-posting-slots]') &&
        !document.querySelector('[data-posting-slots]').hasAttribute('@toggle') &&
        document.querySelector('[data-posting-slots] [data-stx-defer-fragment="queue-posting-slots"]') &&
        !document.querySelector('[data-posting-slots] [data-stx-defer-fragment="queue-posting-slots"]').hasAttribute(':active'))`)
    await activate('[data-posting-slots] summary')
    await waitFor('load the posting slots form', `Boolean(document.querySelector('[data-posting-slot-form]') &&
      document.querySelector('[data-posting-slots]').open && !document.querySelector('[data-posting-slots] [data-stx-fragment]'))`)
    await activate('[data-draft-feeds] summary')
    await waitFor('load the draft feeds form', `Boolean(document.querySelector('[data-draft-feed-form]') &&
      document.querySelector('[data-draft-feeds]').open && !document.querySelector('[data-draft-feeds] [data-stx-fragment]'))`)

    phase = 'open Inbox Public activity'
    await craft.window._call('loadURL', { url: `${origin}/inbox` }, name)
    const activityTab = 'button[aria-controls="inbox-public-activity"]'
    const activityRegion = "document.querySelector('#inbox-public-activity')"
    await waitFor('hydrate Inbox with Public activity deferred', `document.readyState === 'complete' &&
      document.querySelector(${JSON.stringify(activityTab)})?.getAttribute('aria-pressed') === 'false' &&
      Boolean(${activityRegion}?.querySelector('[data-stx-fragment]'))`)
    await activate(activityTab)
    await waitFor('load the Public activity panel', `Boolean(${activityRegion}?.querySelector('[data-testid="public-inbox"]')?.getClientRects().length)`)

    phase = 'open Settings Channels'
    await evaluate("localStorage.removeItem('stx:settings:postline')")
    await craft.window._call('loadURL', { url: `${origin}/settings` }, name)
    await waitFor('hydrate Settings with Channels deferred', `Boolean(window.stx &&
      document.querySelector('[data-settings-pane="channels"][data-stx-fragment]') &&
      document.querySelector('button[data-settings-item="general"][aria-selected="true"]')) &&
      !document.querySelector('[data-workspace-channels]') && !window.stxRouter`)
    await activate('button[data-settings-item="channels"]')
    await waitFor('load the Settings Channels pane', `Boolean(document.querySelector(
      '[data-settings-pane="channels"] [data-workspace-channels]')?.getClientRects().length)`)
    phase = 'reuse Composer stylesheets in Settings'
    const settingsStyles = await readStylesheets()
    const shared = settingsStyles.filter(style => composerStyles.some(warm => warm.path === style.path))
    if (!shared.length || shared.some(style => style.transferred !== 0))
      throw new Error(`Expected Settings to reuse the cached shared stylesheet. ${JSON.stringify({ composerStyles, settingsStyles })}`)
    const cssBytes = settingsStyles.filter(style => style.transferred > 0).reduce((bytes, style) => bytes + style.bytes, 0)
    if (!Number.isFinite(cssBytes) || cssBytes <= 0 || cssBytes >= 5 * 1024)
      throw new Error(`Settings downloaded ${cssBytes} bytes of new CSS. Expected a nonempty sheet under 5 KiB.`)
    phase = 'open Settings Cleanup'
    await craft.window._call('loadURL', { url: `${origin}/settings?pane=deletion` }, name)
    const cleanupCard = "document.querySelector('[data-purge-card]')"
    const cleanupRequests = `performance.getEntriesByType('resource')
      .map(entry => new URL(entry.name))
      .filter(url => url.origin === location.origin &&
        (url.pathname === '/api/postline/purge' || url.pathname.startsWith('/api/postline/purge/')))`
    const isRecoveryLookup = "(url => url.pathname === '/api/postline/purge/status' && !url.search)"
    await waitFor('hydrate Cleanup and check for an unfinished run', `document.readyState === 'complete' &&
      Boolean(${cleanupCard}?.querySelector('summary')?.getClientRects().length) &&
      ${cleanupRequests}.some(${isRecoveryLookup})`)
    if (!await evaluate(`!${cleanupCard}.open && ${cleanupRequests}.every(${isRecoveryLookup})`))
      throw new Error('Idle Cleanup should stay collapsed and only check for an unfinished run.')
    await activate('[data-purge-card] summary')
    await waitFor('load the cleanup preview control', `Boolean(document.querySelector('[data-purge-preview-actions] button')?.getClientRects().length)`)
    if (!await evaluate(`${cleanupRequests}.every(${isRecoveryLookup})`))
      throw new Error('Opening Cleanup should wait for the owner to request a preview.')

    phase = 'reuse the named Settings window for a Channels link'
    await craft.window._call('loadURL', { url: `${origin}/composer` }, name)
    const profile = '[data-workspace-profile]'
    await waitFor('hydrate the native workspace shell', `Boolean(document.querySelector('[data-postline-shell][data-shell-native="true"] ${profile}'))`)
    await activate(`${profile} summary`)
    await activate(`${profile} a[href="/settings"]`)
    await waitFor('open its own named window', `Boolean(document.querySelector('[data-testid="settings-page"]')) &&
      location.pathname === '/settings' && !location.search`, 'settings')
    await activate('[data-bluesky-connection]')
    await waitFor('display Channels in the same named window', `location.search === '?pane=channels' &&
      Boolean(document.querySelector('[data-workspace-channels]')?.getClientRects().length)`, 'settings')
    await evaluate(`document.querySelector('button[data-settings-item="appearance"]')?.click()`, 'settings')
    await waitFor('display Appearance in the Settings window', `document.querySelector('button[data-settings-item="appearance"]')?.getAttribute('aria-selected') === 'true' &&
      Boolean(document.querySelector('[data-settings-pane="appearance"] [data-stx-appearance-picker]')?.getClientRects().length)`, 'settings')
    await evaluate(`document.querySelector('button[data-settings-item="about"]')?.click()`, 'settings')
    await waitFor('display About in the Settings window', `document.querySelector('button[data-settings-item="about"]')?.getAttribute('aria-selected') === 'true' &&
      Boolean(document.querySelector('[data-settings-pane="about"] [data-setting="desktop-version"]')?.getClientRects().length) &&
      Boolean(document.querySelector('[data-settings-pane="about"] [data-setting="reveal-log"]')?.getClientRects().length) &&
      document.querySelector('button[data-settings-back]')?.disabled === false`, 'settings')
    await evaluate(`document.querySelector('button[data-settings-back]')?.click()`, 'settings')
    await waitFor('step back to Appearance with the Settings toolbar Back button', `document.querySelector('button[data-settings-item="appearance"]')?.getAttribute('aria-selected') === 'true' &&
      Boolean(document.querySelector('[data-settings-pane="appearance"] [data-stx-appearance-picker]')?.getClientRects().length)`, 'settings')
    await craft.window._call('loadURL', { url: `${origin}/settings?pane=about` }, 'settings')
    await waitFor('open About directly from ?pane=about', `document.querySelector('button[data-settings-item="about"]')?.getAttribute('aria-selected') === 'true' &&
      Boolean(document.querySelector('[data-settings-pane="about"] [data-setting="desktop-version"]')?.getClientRects().length)`, 'settings')
    if (!await evaluate(`location.pathname === '/composer' && Boolean(document.querySelector('[data-bluesky-connection]'))`))
      throw new Error('Opening Channels navigated away from Composer.')
    await fetch(reportUrl, { method: 'POST', body: JSON.stringify({ cssBytes }) })
  }
  catch (error) {
    const state = await evaluate(`JSON.stringify({ path: location.pathname, ready: document.readyState, bridge: !!window.craft, runtime: typeof window.stx,
      publishDisabled: document.querySelector('[data-bluesky-publish]')?.disabled,
      loadedScripts: performance.getEntriesByType('resource').filter(entry => entry.initiatorType === 'script').length,
      menuOpen: ${actions}?.open, fragmentRequests: window.scheduleFragmentRequests,
      postingSlotsOpen: document.querySelector('[data-posting-slots]')?.open,
      postingSlotsFragment: Boolean(document.querySelector('[data-posting-slots] [data-stx-fragment]')),
      settingsTab: document.querySelector('[data-settings-item][aria-selected="true"]')?.getAttribute('data-settings-item'),
      channelFragment: Boolean(document.querySelector('[data-settings-pane="channels"][data-stx-fragment]')),
      channelMarkup: Boolean(document.querySelector('[data-workspace-channels]')),
      alerts: [...document.querySelectorAll('[role=alert]')].filter(element => element.getClientRects().length).map(element => element.textContent.trim()) })`).catch(() => null)
    const settings = phase === 'reuse the named Settings window for a Channels link'
      ? await evaluate(`JSON.stringify({ path: location.pathname, pane: location.search, main: Boolean(document.querySelector('[data-testid="settings-page"]')) })`, 'settings')
        .catch(error => String(error))
      : ''
    const reason = error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null
        ? JSON.stringify(error)
        : String(error)
    await fetch(reportUrl, { method: 'POST', body: JSON.stringify({
      error: `Could not ${phase}. ${reason} ${state ?? ''} ${settings}`.trim(),
    }) })
  }
}
