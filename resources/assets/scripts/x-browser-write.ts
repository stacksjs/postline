import type { XBrowserWrite, XBrowserWriteResult } from '../../../app/Support/Social/x-browser-write'
import type { XBrowserWindow } from '../../functions/x-browser-window'
import { requestJson } from '../../functions/postline-client'
import { inspectXPage, withXBrowserProfile, xComposerWindowName } from '../../functions/x-browser-session'
import { openXBrowserWindow } from './lib/x-browser-windows'
import { inspectXComposer } from './x-composer-health'
import { saveXImageDescriptions } from './x-image-descriptions'

type Stage = 'prepare' | 'ready' | 'submit' | 'result' | 'final'
type BrowserResult = XBrowserWriteResult | { state: 'prepared' | 'ready' | 'waiting' }
interface PublishProbe {
  token: string
  texts: string[]
  filled: number
  adding: boolean
  ids: string[]
  imageCount: number
  submitted: boolean
  descriptions: string[]
  descriptionState?: 'editing' | 'saved' | 'failed'
  result?: XBrowserWriteResult
  restore?: () => void
}
const endpoint = '/api/postline/twitter/browser-session/publish'

function publishedPost(payload: any): { id: string, parent: string | null } | null {
  const result = payload?.data?.create_tweet?.tweet_results?.result
    ?? payload?.data?.create_note_tweet?.tweet_results?.result
  const tweet = result?.tweet ?? result
  const id = result?.rest_id ?? tweet?.rest_id
  const parent = tweet?.legacy?.in_reply_to_status_id_str
  return typeof id === 'string' && /^[1-9][0-9]{0,18}$/.test(id)
    && (parent == null || typeof parent === 'string' && /^[1-9][0-9]{0,18}$/.test(parent))
    ? { id, parent: parent ?? null }
    : null
}

// Runs in the native child window. The window uses X's own client and observes
// only the response to the submission X makes when its Post button is clicked.
function runXWrite(
  page: Document,
  href: string,
  stage: Stage,
  work: Pick<XBrowserWrite, 'token' | 'handle'> & Partial<Pick<XBrowserWrite, 'text' | 'images' | 'replies'>>,
  checkComposer: typeof inspectXComposer,
  checkAccount: typeof inspectXPage,
  posted: typeof publishedPost,
  saveDescriptions: typeof saveXImageDescriptions,
): BrowserResult {
  const view = page.defaultView as (Window & { XMLHttpRequest?: typeof XMLHttpRequest, __postlineXPublish?: PublishProbe }) | null
  if (!view) return { state: 'unavailable' }
  const previous = view.__postlineXPublish
  if (stage === 'result' && previous?.token === work.token && previous.result) {
    previous.restore?.()
    return previous.result
  }
  const health = checkComposer(page, href, work.handle, checkAccount)
  if (health === 'attention' || stage === 'final') {
    previous?.restore?.()
    if (previous?.token === work.token && previous.submitted && previous.texts.length > 1)
      return { state: 'thread', ids: previous.ids, ...(health === 'attention' && { attention: true }) }
    return { state: health === 'attention' ? 'attention' : 'uncertain' }
  }
  if (stage === 'result') return { state: 'waiting' }
  if (previous?.token === work.token && previous.descriptionState === 'editing') return { state: 'waiting' }
  if (previous?.token === work.token && previous.descriptionState === 'failed') return { state: 'layout' }
  if (health !== 'ready') return { state: health }

  const dialog = page.querySelector('[role="dialog"]')!
  const editor = dialog.querySelector<HTMLElement>('[data-testid="tweetTextarea_0"][contenteditable="true"]')!
  const submit = dialog.querySelector<HTMLButtonElement>('button[data-testid="tweetButton"], button[data-testid="tweetButtonInline"]')!
  const attachment = dialog.querySelector<HTMLInputElement>('input[type="file"][data-testid="fileInput"]')!
  if (stage === 'prepare') {
    if (previous || editor.innerText.trim() || !work.text
      || dialog.querySelectorAll('[data-testid^="tweetTextarea_"][contenteditable="true"]').length !== 1) return { state: 'unavailable' }
    editor.focus()
    page.execCommand('insertText', false, work.text)
    if (editor.innerText.trim() !== work.text.trim()) return { state: 'layout' }
    view.__postlineXPublish = {
      token: work.token,
      texts: [work.text, ...(work.replies ?? [])].map(text => text.trim()),
      filled: 1,
      adding: false,
      ids: [],
      imageCount: work.images?.length ?? 0,
      submitted: false,
      descriptions: work.images?.map(image => image.altText ?? '') ?? [],
    }
    if (work.images?.length) {
      const transfer = new DataTransfer()
      for (const [index, image] of work.images.entries()) {
        const bytes = Uint8Array.from(atob(image.base64), char => char.charCodeAt(0))
        const extension = image.type === 'image/jpeg' ? 'jpg' : image.type.slice('image/'.length)
        transfer.items.add(new File([bytes], `postline-${index + 1}.${extension}`, { type: image.type }))
      }
      attachment.files = transfer.files
      attachment.dispatchEvent(new Event('change', { bubbles: true }))
    }
    return { state: 'prepared' }
  }
  if (previous?.token !== work.token || previous.submitted) return { state: 'uncertain' }
  const editors = Array.from(dialog.querySelectorAll<HTMLElement>('[data-testid^="tweetTextarea_"][contenteditable="true"]'))
  if (editors.length !== previous.filled + Number(previous.adding)) return { state: 'waiting' }
  if (editors.slice(0, previous.filled).some((field, index) => field.dataset.testid !== `tweetTextarea_${index}`
    || field.innerText.trim() !== previous.texts[index])) return { state: 'layout' }
  if (dialog.querySelector('[role="progressbar"]')) return { state: 'waiting' }
  if (previous.imageCount && dialog.querySelectorAll('[data-testid="attachments"] img').length !== previous.imageCount)
    return { state: 'waiting' }
  if (previous.descriptions.some(Boolean) && previous.descriptionState !== 'saved') {
    if (stage !== 'ready') return { state: 'layout' }
    previous.descriptionState = 'editing'
    void saveDescriptions(page, dialog, previous.descriptions).then(
      saved => { previous.descriptionState = saved ? 'saved' : 'failed' },
      () => { previous.descriptionState = 'failed' },
    )
    return { state: 'waiting' }
  }
  if (previous.filled < previous.texts.length) {
    if (stage !== 'ready') return { state: 'layout' }
    if (previous.adding) {
      const field = editors[previous.filled]
      const text = previous.texts[previous.filled]!
      if (!field?.getClientRects().length || field.dataset.testid !== `tweetTextarea_${previous.filled}`
        || field.innerText.trim()) return { state: 'layout' }
      field.focus()
      page.execCommand('insertText', false, text)
      if (field.innerText.trim() !== text) return { state: 'layout' }
      previous.filled++
      previous.adding = false
    }
    else {
      const add = dialog.querySelector<HTMLElement>('[data-testid="addButton"]')
      if (!add?.getClientRects().length || add.matches(':disabled, [aria-disabled="true"]')) return { state: 'waiting' }
      previous.adding = true
      add.click()
    }
    return { state: 'waiting' }
  }
  if (submit.disabled || submit.getAttribute('aria-disabled') === 'true') return { state: 'waiting' }
  const language = page.documentElement.lang || 'en'
  if (previous.texts.length > 1 && /^en(?:-|$)/i.test(language) && !/^post all$/i.test(submit.innerText.trim()))
    return { state: 'layout' }
  if (stage === 'ready') return { state: 'ready' }

  const replies = new Map<string | null, string>()
  const observe = async (url: string, method: string, status: number, data: () => Promise<unknown>) => {
    const request = new URL(url, href)
    if (request.origin !== new URL(href).origin || method.toUpperCase() !== 'POST'
      || !/\/graphql\/[^/]+\/(?:CreateTweet|CreateNoteTweet)\/?$/.test(request.pathname)) return
    try {
      const payload = await data()
      if (status >= 200 && status < 300) {
        const post = posted(payload)
        if (!post) return
        if (previous.texts.length === 1) {
          previous.result = { state: 'published', id: post.id }
          return
        }
        if (replies.has(post.parent) || [...replies.values()].includes(post.id)) return
        replies.set(post.parent, post.id)
        const ids: string[] = []
        let parent: string | null = null
        while (ids.length < previous.texts.length) {
          const next = replies.get(parent)
          if (!next || ids.includes(next)) break
          ids.push(next)
          parent = next
        }
        previous.ids = ids
        if (ids.length === previous.texts.length) previous.result = { state: 'thread', ids }
      }
      else if (previous.texts.length === 1 && [400, 401, 403, 422].includes(status) && payload && typeof payload === 'object'
        && 'errors' in payload && Array.isArray(payload.errors) && payload.errors.length) {
        previous.result = { state: 'refused' }
      }
    }
    catch {}
  }
  const originalFetch = view.fetch
  const fetch = originalFetch.bind(view)
  const originalOpen = view.XMLHttpRequest?.prototype?.open
  const originalSend = view.XMLHttpRequest?.prototype?.send
  previous.restore = () => {
    view.fetch = originalFetch
    if (originalOpen && view.XMLHttpRequest) view.XMLHttpRequest.prototype.open = originalOpen
    if (originalSend && view.XMLHttpRequest) view.XMLHttpRequest.prototype.send = originalSend
  }
  view.fetch = async (input, options) => {
    const response = await fetch(input, options)
    const url = input instanceof Request ? input.url : String(input)
    const method = options?.method ?? (input instanceof Request ? input.method : 'GET')
    void observe(url, method, response.status, () => response.clone().json())
    return response
  }
  if (view.XMLHttpRequest && originalOpen && originalSend) {
    view.XMLHttpRequest.prototype.open = function (this: XMLHttpRequest & { __plUrl?: string, __plMethod?: string }, method: string, url: string | URL, ...rest: any[]) {
      this.__plUrl = String(url)
      this.__plMethod = method
      return (originalOpen as any).call(this, method, url, ...rest)
    }
    view.XMLHttpRequest.prototype.send = function (this: XMLHttpRequest & { __plUrl?: string, __plMethod?: string }, body?: any) {
      this.addEventListener('load', () => {
        if (this.__plUrl && this.__plMethod) {
          const text = typeof this.responseText === 'string' ? this.responseText : ''
          void observe(this.__plUrl, this.__plMethod, this.status, async () => JSON.parse(text))
        }
      })
      return (originalSend as any).call(this, body)
    }
  }
  previous.submitted = true
  submit.click()
  return { state: 'waiting' }
}

export function bindXBrowserWrites(
  browser: XBrowserWindow,
  sleep: (delay: number, options: { signal: AbortSignal }) => Promise<void>,
  signal: AbortSignal,
): void {
  async function execute(work: XBrowserWrite): Promise<void> {
    const name = xComposerWindowName(work.profile)
    async function run(stage: Stage): Promise<BrowserResult> {
      const input = stage === 'prepare' ? work : { token: work.token, handle: work.handle }
      const code = `JSON.stringify((${runXWrite.toString()})(document, location.href, ${JSON.stringify(stage)}, ${JSON.stringify(input)}, ${inspectXComposer.toString()}, ${inspectXPage.toString()}, ${publishedPost.toString()}, ${saveXImageDescriptions.toString()}))`
      const result = await browser._call('executeJavaScript', { code }, name)
      return typeof result === 'string' ? JSON.parse(result) : { state: 'unavailable' }
    }
    let keepOpen = false
    let opened = false
    let authorized = false
    let outcome: XBrowserWriteResult = { state: 'unavailable' }
    try {
      await openXBrowserWindow(browser, { name, url: 'https://x.com/compose/post', title: 'publish', dataStore: work.profile, headless: true })
      opened = true
      let state: BrowserResult = { state: 'unavailable' }
      for (let attempt = 0; attempt < 12; attempt++) {
        if (attempt) await sleep(500, { signal })
        state = await run('prepare').catch(() => ({ state: 'unavailable' } as const))
        if (state.state === 'prepared' || state.state === 'attention') break
      }
      if (state.state === 'prepared') {
        for (let attempt = 0; attempt < 38 + Math.min(work.replies?.length ?? 0, 50) * 2; attempt++) {
          state = await run('ready')
          if (state.state !== 'waiting') break
          await sleep(500, { signal })
        }
      }
      if (state.state === 'ready' && !signal.aborted) {
        const grant = await requestJson(endpoint, { method: 'POST', body: JSON.stringify({ operation: 'authorize', token: work.token }), signal })
        authorized = grant.data === true
        if (authorized && !signal.aborted) {
          await run('submit')
          for (let attempt = 0; attempt < (work.replies?.length ? 56 : 28); attempt++) {
            state = await run('result')
            if (state.state !== 'waiting') break
            await sleep(500, { signal })
          }
        }
      }
      if (authorized && work.replies?.length && state.state === 'waiting') state = await run('final')
      if (state.state === 'attention' || state.state === 'published' || state.state === 'refused' || state.state === 'layout' || state.state === 'thread') outcome = state
      else if (authorized) outcome = { state: 'uncertain' }
    }
    catch {
      if (authorized) outcome = { state: 'uncertain' }
    }
    try {
      const result = await requestJson(endpoint, {
        method: 'POST', body: JSON.stringify({ operation: 'result', token: work.token, result: outcome }), signal,
      })
      if (result.data && (outcome.state === 'attention' || (outcome.state === 'thread' && outcome.attention))) {
        await browser._call('show', undefined, name)
        keepOpen = true
      }
    }
    finally {
      if (opened && !keepOpen) await browser._call('destroy', undefined, name).catch(() => {})
    }
  }

  async function poll(): Promise<void> {
    while (!signal.aborted) {
      let failed = false
      try {
        // Long-poll outside the WebKit window mutex so health/listening/purge
        // never block waiting for idle publish work, while real publishes wake
        // up in milliseconds instead of waiting up to 4 seconds.
        const { data } = await requestJson(endpoint, {
          method: 'POST',
          body: JSON.stringify({ operation: 'claim', waitMs: 25_000 }),
          signal,
        })
        if (data) await withXBrowserProfile(() => execute(data), signal)
      }
      catch {
        failed = true
      }
      if (!signal.aborted && failed) await sleep(5_000, { signal })
    }
  }
  void poll().catch(() => {})
}
