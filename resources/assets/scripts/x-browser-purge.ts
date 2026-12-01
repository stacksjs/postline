import type { XBrowserPurgeResult, XBrowserPurgeWork } from '../../../app/Services/Social/TwitterBrowserPurgeService'
import type { XBrowserWindow } from '../../functions/x-browser-window'
import { requestJson } from '../../functions/postline-client'
import { inspectXPage, withXBrowserProfile, xComposerWindowName } from '../../functions/x-browser-session'
import { openXBrowserWindow } from './lib/x-browser-windows'

interface ListedPost {
  id: string
  text?: string
  postedAt?: string
}

interface ListProbe {
  handle: string
  posts: Map<string, ListedPost>
  installed: boolean
  scrolls: number
  stagnant: number
  lastCount: number
  restore?: () => void
}

interface DeleteProbe {
  id: string
  opened: boolean
  selected: boolean
  confirmed: boolean
  requested: boolean
  outcome?: 'deleted' | 'refused'
  restore?: () => void
}

const endpoint = '/api/postline/twitter/browser-session/purge'

// Runs inside the headless WKWebView window. Observes X's timeline GraphQL
// responses + rendered DOM articles for posts authored by `handle`, and scrolls
// progressively to walk the account's history.
function runXList(
  page: Document,
  href: string,
  stage: 'init' | 'step' | 'finish',
  handle: string,
  maxPosts: number,
  inspect: typeof inspectXPage,
): { state: 'waiting' | 'done' | 'attention' | 'layout', posts?: ListedPost[], truncated?: boolean } {
  const view = page.defaultView as (Window & { XMLHttpRequest?: typeof XMLHttpRequest, __postlineXList?: ListProbe }) | null
  if (!view) return { state: 'waiting' }

  const session = inspect(page, href, 'sign-in')
  if (session.state === 'needs-attention' || session.state === 'signed-out'
    || (session.state === 'connected' && session.handle.toLowerCase() !== handle.toLowerCase())) {
    view.__postlineXList?.restore?.()
    return { state: 'attention' }
  }
  if (session.state !== 'connected') return { state: 'waiting' }

  const expected = handle.toLowerCase()
  let probe = view.__postlineXList
  if (!probe || probe.handle !== expected) {
    probe = { handle: expected, posts: new Map(), installed: false, scrolls: 0, stagnant: 0, lastCount: 0 }
    view.__postlineXList = probe
  }

  const collectFromGraphql = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) collectFromGraphql(item)
      return
    }
    const obj = node as Record<string, any>
    const tweetResult = obj.tweet_results?.result
    if (tweetResult && typeof tweetResult === 'object') {
      const tweet = tweetResult.tweet ?? tweetResult
      const id = tweet?.rest_id
      const legacy = tweet?.legacy
      const author = (tweet?.core?.user_results?.result?.legacy?.screen_name
        ?? tweet?.core?.user_results?.result?.core?.screen_name
        ?? '').toLowerCase()
      if (typeof id === 'string' && /^[1-9][0-9]{0,18}$/.test(id) && author === expected && !legacy?.retweeted_status_result) {
        const text = typeof legacy?.full_text === 'string' ? legacy.full_text : undefined
        const created = typeof legacy?.created_at === 'string' ? Date.parse(legacy.created_at) : NaN
        const postedAt = Number.isFinite(created) ? new Date(created).toISOString() : undefined
        if (!probe!.posts.has(id)) probe!.posts.set(id, { id, text: text?.slice(0, 1000), postedAt })
      }
    }
    for (const value of Object.values(obj)) {
      if (value && typeof value === 'object') collectFromGraphql(value)
    }
  }

  if (!probe.installed) {
    probe.installed = true
    const originalFetch = view.fetch
    const boundFetch = originalFetch.bind(view)
    const originalOpen = view.XMLHttpRequest?.prototype?.open
    const originalSend = view.XMLHttpRequest?.prototype?.send
    const currentOrigin = new URL(href).origin

    const handlePayload = (url: string, textPromise: Promise<string>) => {
      try {
        const parsed = new URL(url, href)
        if (parsed.origin !== currentOrigin || !/\/graphql\/[^/]+\/(?:UserTweets|UserTweetsAndReplies)\b/.test(parsed.pathname))
          return
        void textPromise.then((text) => {
          try { collectFromGraphql(JSON.parse(text)) }
          catch {}
        }).catch(() => {})
      }
      catch {}
    }

    view.fetch = async (input, options) => {
      const response = await boundFetch(input, options)
      const url = input instanceof Request ? input.url : String(input)
      if (response.ok) handlePayload(url, response.clone().text())
      return response
    }

    if (view.XMLHttpRequest && originalOpen && originalSend) {
      view.XMLHttpRequest.prototype.open = function (this: XMLHttpRequest & { __plUrl?: string }, method: string, url: string | URL, ...rest: any[]) {
        this.__plUrl = String(url)
        return (originalOpen as any).call(this, method, url, ...rest)
      }
      view.XMLHttpRequest.prototype.send = function (this: XMLHttpRequest & { __plUrl?: string }, body?: any) {
        this.addEventListener('load', () => {
          if (this.__plUrl && this.status >= 200 && this.status < 300 && typeof this.responseText === 'string')
            handlePayload(this.__plUrl, Promise.resolve(this.responseText))
        })
        return (originalSend as any).call(this, body)
      }
    }

    probe.restore = () => {
      view.fetch = originalFetch
      if (originalOpen && view.XMLHttpRequest) view.XMLHttpRequest.prototype.open = originalOpen
      if (originalSend && view.XMLHttpRequest) view.XMLHttpRequest.prototype.send = originalSend
    }
  }

  // Also scan rendered DOM articles in the primary column so tweets loaded
  // before interception (initial SSR/hydration payload) are never missed.
  const column = page.querySelector('[data-testid="primaryColumn"]')
  if (column) {
    const articles = column.querySelectorAll('article[data-testid="tweet"], [data-navigation-stop] > article')
    for (const article of Array.from(articles)) {
      if (!article.getClientRects().length) continue
      const time = article.querySelector('time')
      if (time && time.closest('article') !== article) continue
      const link = article.parentElement?.querySelector(':scope[data-navigation-stop] > a[aria-hidden="true"][href]')
        ?? time?.closest('a')
      const path = link?.getAttribute('href')
      const postUrl = path ? new URL(path, href) : null
      const match = postUrl && /^\/([A-Za-z0-9_]{1,15})\/status\/([1-9][0-9]{0,18})\/?$/.exec(postUrl.pathname)
      if (!match || match[1]!.toLowerCase() !== expected) continue
      const id = match[2]!
      if (probe.posts.has(id)) continue
      const content = article.querySelector<HTMLElement>('[data-testid="tweetText"]')
      const text = content && content.closest('article') === article ? content.innerText.trim().slice(0, 1000) : undefined
      const postedAt = time?.getAttribute('datetime') ?? undefined
      probe.posts.set(id, { id, text, postedAt })
    }
  }

  if (stage === 'finish') {
    probe.restore?.()
    return { state: 'done', posts: [...probe.posts.values()].slice(0, maxPosts), truncated: true }
  }

  if (stage === 'init') return { state: 'waiting' }

  if (probe.posts.size >= maxPosts) {
    probe.restore?.()
    return { state: 'done', posts: [...probe.posts.values()].slice(0, maxPosts), truncated: true }
  }

  if (column?.querySelector('[data-testid="emptyState"]')?.getClientRects().length && probe.posts.size === 0) {
    probe.restore?.()
    return { state: 'done', posts: [], truncated: false }
  }

  if (probe.posts.size === probe.lastCount) {
    probe.stagnant++
  }
  else {
    probe.lastCount = probe.posts.size
    probe.stagnant = 0
  }

  // Stop after 5 consecutive scroll steps with no new posts (bottom reached).
  if (probe.stagnant >= 5 && (probe.posts.size > 0 || probe.scrolls >= 6)) {
    probe.restore?.()
    return { state: 'done', posts: [...probe.posts.values()].slice(0, maxPosts), truncated: false }
  }

  probe.scrolls++
  view.scrollBy(0, Math.max(view.innerHeight || 900, 900) * 1.6)
  return { state: 'waiting' }
}

// Runs inside the headless WKWebView window to delete one post by ID via X's
// own post menu, treating already-deleted / 404 pages as deleted.
function runXDelete(
  page: Document,
  href: string,
  handle: string,
  tweetId: string,
  inspect: typeof inspectXPage,
): 'waiting' | 'deleted' | 'refused' | 'attention' {
  const view = page.defaultView as (Window & { XMLHttpRequest?: typeof XMLHttpRequest, __postlineXBulkDelete?: DeleteProbe }) | null
  if (!view) return 'waiting'
  const previous = view.__postlineXBulkDelete
  if (previous?.id === tweetId && previous.outcome) {
    previous.restore?.()
    return previous.outcome
  }

  const session = inspect(page, href, 'sign-in')
  if (session.state === 'needs-attention' || session.state === 'signed-out'
    || (session.state === 'connected' && session.handle.toLowerCase() !== handle.toLowerCase())) {
    previous?.restore?.()
    return 'attention'
  }
  if (session.state !== 'connected') return 'waiting'

  // Already deleted / non-existent post page on X.
  const bodyText = page.body?.innerText ?? ''
  if (page.querySelector('[data-testid="error-detail"]')
    || /this post was deleted|page doesn.?t exist|esta publicación fue eliminada|esta página no existe/i.test(bodyText)) {
    previous?.restore?.()
    return 'deleted'
  }

  const visible = (element: Element) => element.getClientRects().length > 0
  const deleteLabel = /^(?:delete|borrar|eliminar)(?: (?:post|publicación))?$/i
  const address = new URL(href)
  const expectedPath = `/${handle.toLowerCase()}/status/${tweetId}`

  if (!previous || previous.id !== tweetId) {
    const matched = Array.from(page.querySelectorAll('article[data-testid="tweet"], [data-navigation-stop] > article')).filter((article) => {
      if (!visible(article)) return false
      const time = article.querySelector('time')
      if (time && time.closest('article') !== article) return false
      const link = article.parentElement?.querySelector(':scope[data-navigation-stop] > a[aria-hidden="true"][href]') ?? time?.closest('a')
      const path = link?.getAttribute('href')
      const post = path ? new URL(path, address) : null
      return post && post.origin === address.origin && post.pathname.toLowerCase().replace(/\/$/, '') === expectedPath
    })
    const menu = matched.length >= 1 ? matched[0]?.querySelector<HTMLElement>('[data-testid="caret"]') : null
    if (!menu || !visible(menu) || menu.closest('article') !== matched[0]) return 'waiting'

    const probe: DeleteProbe = { id: tweetId, opened: true, selected: false, confirmed: false, requested: false }
    const originalFetch = view.fetch
    const boundFetch = originalFetch.bind(view)
    const originalOpen = view.XMLHttpRequest?.prototype?.open
    const originalSend = view.XMLHttpRequest?.prototype?.send

    const recordDeleteResponse = (status: number, textPromise: Promise<string>) => {
      void textPromise.then((text) => {
        try {
          const payload = JSON.parse(text)
          if (status >= 200 && status < 300 && !payload?.errors?.length && payload?.data?.delete_tweet)
            probe.outcome = 'deleted'
          else if ([400, 401, 403, 422].includes(status) && Array.isArray(payload?.errors) && payload.errors.length)
            probe.outcome = 'refused'
        }
        catch {}
      }).catch(() => {})
    }

    view.fetch = async (input, options) => {
      const request = new URL(input instanceof Request ? input.url : String(input), href)
      const method = options?.method ?? (input instanceof Request ? input.method : 'GET')
      const response = await boundFetch(input, options)
      if (request.origin === address.origin && method.toUpperCase() === 'POST'
        && /\/graphql\/[^/]+\/DeleteTweet\/?$/.test(request.pathname)) {
        probe.requested = true
        recordDeleteResponse(response.status, response.clone().text())
      }
      return response
    }

    if (view.XMLHttpRequest && originalOpen && originalSend) {
      view.XMLHttpRequest.prototype.open = function (this: XMLHttpRequest & { __plDelUrl?: string, __plDelMethod?: string }, method: string, url: string | URL, ...rest: any[]) {
        this.__plDelUrl = String(url)
        this.__plDelMethod = method
        return (originalOpen as any).call(this, method, url, ...rest)
      }
      view.XMLHttpRequest.prototype.send = function (this: XMLHttpRequest & { __plDelUrl?: string, __plDelMethod?: string }, body?: any) {
        this.addEventListener('load', () => {
          if (!this.__plDelUrl || this.__plDelMethod?.toUpperCase() !== 'POST') return
          try {
            const parsed = new URL(this.__plDelUrl, href)
            if (parsed.origin === address.origin && /\/graphql\/[^/]+\/DeleteTweet\/?$/.test(parsed.pathname)) {
              probe.requested = true
              recordDeleteResponse(this.status, Promise.resolve(this.responseText || ''))
            }
          }
          catch {}
        })
        return (originalSend as any).call(this, body)
      }
    }

    probe.restore = () => {
      view.fetch = originalFetch
      if (originalOpen && view.XMLHttpRequest) view.XMLHttpRequest.prototype.open = originalOpen
      if (originalSend && view.XMLHttpRequest) view.XMLHttpRequest.prototype.send = originalSend
    }

    view.__postlineXBulkDelete = probe
    menu.click()
    return 'waiting'
  }

  if (!previous.selected) {
    const choices = Array.from(page.querySelectorAll<HTMLElement>('[data-testid="Dropdown"] [role="menuitem"], [role="menu"] [role="menuitem"]'))
      .filter(item => visible(item) && (item.dataset.testid === 'deleteTweet' || deleteLabel.test(item.innerText.trim())))
    if (choices.length >= 1 && !choices[0]!.matches(':disabled, [aria-disabled="true"]')) {
      previous.selected = true
      choices[0]!.click()
    }
    return 'waiting'
  }

  if (!previous.confirmed) {
    const sheet = page.querySelector('[data-testid="confirmationSheetDialog"]')
    const button = sheet?.querySelector<HTMLElement>('[data-testid="confirmationSheetConfirm"]')
    if (button && visible(button) && deleteLabel.test(button.innerText.trim())
      && !button.matches(':disabled, [aria-disabled="true"]')) {
      previous.confirmed = true
      button.click()
    }
    return 'waiting'
  }

  // If X already navigated away from the status page after clicking Confirm,
  // treat it as deleted if the request went out.
  if (previous.requested && !address.pathname.toLowerCase().includes(`/status/${tweetId}`)) {
    previous.restore?.()
    return 'deleted'
  }

  return 'waiting'
}

export function bindXBrowserPurge(
  browser: XBrowserWindow,
  sleep: (delay: number, options: { signal: AbortSignal }) => Promise<void>,
  signal: AbortSignal,
): void {
  let warmWindow: { name: string, profile: string } | null = null
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const closeWarmWindow = async () => {
    clearTimeout(idleTimer)
    idleTimer = undefined
    if (!warmWindow) return
    const current = warmWindow
    warmWindow = null
    await browser._call('destroy', undefined, current.name).catch(() => {})
  }

  const scheduleWarmClose = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => void closeWarmWindow(), 15_000)
  }

  signal.addEventListener('abort', () => void closeWarmWindow())

  async function executeList(work: Extract<XBrowserPurgeWork, { operation: 'list' }>): Promise<void> {
    await closeWarmWindow()
    const name = xComposerWindowName(work.profile)
    const url = `https://x.com/${encodeURIComponent(work.handle)}/with_replies`
    let opened = false
    let keepOpen = false
    let outcome: XBrowserPurgeResult = { state: 'unavailable' }

    try {
      await openXBrowserWindow(browser, { name, url, title: 'deletePost', dataStore: work.profile, headless: true })
      opened = true

      const evalList = async (stage: 'init' | 'step' | 'finish') => {
        const code = `JSON.stringify((${runXList.toString()})(document, location.href, ${JSON.stringify(stage)}, ${JSON.stringify(work.handle)}, ${JSON.stringify(work.maxPosts)}, ${inspectXPage.toString()}))`
        const raw = await browser._call('executeJavaScript', { code }, name).catch(() => null)
        return typeof raw === 'string' ? JSON.parse(raw) as { state: string, posts?: ListedPost[], truncated?: boolean } : { state: 'waiting' }
      }

      // Install observers early while the profile page finishes loading.
      for (let initAttempt = 0; initAttempt < 12 && !signal.aborted; initAttempt++) {
        const init = await evalList('init')
        if (init.state === 'attention') {
          outcome = { state: 'attention' }
          break
        }
        await sleep(500, { signal })
        if (initAttempt >= 3) break
      }

      if (outcome.state !== 'attention') {
        for (let step = 0; step < 90 && !signal.aborted; step++) {
          const result = await evalList('step')
          if (result.state === 'attention') {
            outcome = { state: 'attention' }
            break
          }
          if (result.state === 'done') {
            outcome = { state: 'listed', posts: result.posts ?? [], truncated: result.truncated }
            break
          }
          await sleep(1000, { signal })
        }
        if (outcome.state === 'unavailable') {
          const final = await evalList('finish')
          if (final.state === 'done') outcome = { state: 'listed', posts: final.posts ?? [], truncated: final.truncated }
        }
      }
    }
    catch {}
    finally {
      const settled = await requestJson(endpoint, {
        method: 'POST', body: JSON.stringify({ operation: 'result', token: work.token, result: outcome }), signal,
      }).catch(() => null)
      if (settled?.data && outcome.state === 'attention') {
        await browser._call('show', undefined, name).catch(() => {})
        keepOpen = true
      }
      if (opened && !keepOpen) await browser._call('destroy', undefined, name).catch(() => {})
    }
  }

  async function executeDelete(work: Extract<XBrowserPurgeWork, { operation: 'delete' }>): Promise<void> {
    const name = xComposerWindowName(work.profile)
    const url = `https://x.com/${encodeURIComponent(work.handle)}/status/${encodeURIComponent(work.tweetId)}`
    let keepOpen = false
    let outcome: XBrowserPurgeResult = { state: 'unavailable' }

    clearTimeout(idleTimer)
    if (warmWindow && warmWindow.profile !== work.profile) await closeWarmWindow()

    try {
      if (warmWindow && warmWindow.name === name) {
        await browser._call('loadURL', { url }, name)
      }
      else {
        await openXBrowserWindow(browser, { name, url, title: 'deletePost', dataStore: work.profile, headless: true })
        warmWindow = { name, profile: work.profile }
      }

      const code = `(${runXDelete.toString()})(document, location.href, ${JSON.stringify(work.handle)}, ${JSON.stringify(work.tweetId)}, ${inspectXPage.toString()})`
      for (let attempt = 0; attempt < 45 && !signal.aborted; attempt++) {
        await sleep(attempt === 0 ? 700 : 450, { signal })
        const status = await browser._call('executeJavaScript', { code }, name).catch(() => 'waiting')
        if (status === 'deleted' || status === 'refused' || status === 'attention') {
          outcome = { state: status }
          break
        }
      }
    }
    catch {}
    finally {
      const settled = await requestJson(endpoint, {
        method: 'POST', body: JSON.stringify({ operation: 'result', token: work.token, result: outcome }), signal,
      }).catch(() => null)
      if (settled?.data && outcome.state === 'attention') {
        warmWindow = null
        await browser._call('show', undefined, name).catch(() => {})
        keepOpen = true
      }
      if (outcome.state === 'deleted' && !keepOpen) {
        scheduleWarmClose()
      }
      else if (!keepOpen) {
        await closeWarmWindow()
      }
    }
  }

  async function poll(): Promise<void> {
    while (!signal.aborted) {
      let failed = false
      try {
        // Long-poll outside the WebKit mutex so idle overhead drops by >90%
        // while active list/delete steps pick up immediately (<5 ms).
        const { data } = await requestJson(endpoint, {
          method: 'POST',
          body: JSON.stringify({ operation: 'claim', waitMs: 25_000 }),
          signal,
        })
        if (data) {
          const work = data as XBrowserPurgeWork
          await withXBrowserProfile(async () => {
            if (work.operation === 'list') await executeList(work)
            else await executeDelete(work)
          }, signal)
        }
      }
      catch {
        failed = true
      }
      if (!signal.aborted && failed) await sleep(5_000, { signal })
    }
  }
  void poll().catch(() => {})
}
