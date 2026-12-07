import type { EngagementCounts } from '../../app/Support/Social/engagement-analytics'
import type { XBrowserWindow } from './x-browser-window'
import { openXBrowserWindow } from '../assets/scripts/lib/x-browser-windows'

interface XBrowserPost {
  id: string
  authorHandle: string
  body: string
  postedAt: string
}

export interface XBrowserChatMessage {
  id: string
  direction: 'incoming' | 'outgoing'
  authorHandle: string
  authorName?: string | null
  body: string
  attachmentOnly?: boolean
  sentAt: string
}

export interface XBrowserChatThread {
  conversationId: string
  participantHandle: string
  participantName?: string | null
  messages: XBrowserChatMessage[]
}

type XBrowserRead = 'sign-in' | 'listening' | 'metrics' | 'post' | 'post-metrics' | 'messages'

type XBrowserStatus =
  | { state: 'connected', handle: string, measurements: Array<{ id: string, counts: EngagementCounts }>, posts?: XBrowserPost[], chat?: XBrowserChatThread, readIssue?: 'layout' | 'loading' }
  | { state: 'signed-out' | 'needs-attention' | 'unavailable' }

export function xComposerWindowName(profile: string): string {
  return `${profile}-composer`
}

export function xListeningWindowName(profile: string): string {
  return `${profile}-listening`
}

/** The workspace and Settings windows share the same loopback origin. */
export function withXBrowserProfile<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return navigator.locks.request('postline:x-browser-profile', { signal }, work)
}

export async function openXBrowser(browser: XBrowserWindow, profile: string, url = 'https://x.com/home', name = profile): Promise<void> {
  await openXBrowserWindow(browser, {
    name,
    url,
    title: 'session',
    dataStore: profile,
  })
}

export async function removeXBrowserProfile(host: unknown, profile: string): Promise<'removed' | 'unsupported' | 'busy'> {
  const browser = (host as { window?: {
    removeDataStore?: (name: string) => Promise<void>
    _call?: (action: 'destroy' | 'getState', input: undefined, name: string) => Promise<unknown>
  } } | null)?.window
  if (typeof browser?.removeDataStore !== 'function' || typeof browser._call !== 'function')
    return 'unsupported'

  function hasCode(error: unknown, code: string): boolean {
    return Boolean(error && typeof error === 'object' && 'code' in error && error.code === code)
  }

  const removeDataStore = browser.removeDataStore.bind(browser)
  const remove = async (): Promise<'removed' | 'busy'> => {
    try {
      await removeDataStore(profile)
      return 'removed'
    }
    catch (error) {
      if (hasCode(error, 'BUSY')) return 'busy'
      throw error
    }
  }

  // An unused profile has no named window. Remove it directly and release
  // our own view only if Craft reports that the data store is still in use.
  const first = await remove()
  if (first === 'removed') return first
  for (const name of [profile, xComposerWindowName(profile), xListeningWindowName(profile)]) {
    try {
      await browser._call('getState', undefined, name)
      await browser._call('destroy', undefined, name)
    }
    catch (error) {
      // Craft still checks every other view before removing the store.
      if (!hasCode(error, 'INVALID_PARAMETER')) throw error
    }
  }
  return await remove()
}

/** Read the account and the requested data from the open X page. */
export function inspectXPage(page: Document, href: string, read: XBrowserRead = 'sign-in', expected?: string): XBrowserStatus {
  const url = new URL(href)
  if (!['https://x.com', 'https://twitter.com'].includes(url.origin))
    return { state: 'unavailable' }
  if (/^\/account\/access(?:\/|$)/.test(url.pathname)
    || page.querySelector('[data-testid="ocfEnterTextTextInput"], [data-testid="dmPinInput"], input[name="pin"]'))
    return { state: 'needs-attention' }
  // X can keep the account sidebar mounted while opening its sign-in flow.
  if (/^\/(?:login|i\/flow\/login)(?:\/|$)/.test(url.pathname)
    || (/^\/i\/jf\/onboarding\/web\/?$/.test(url.pathname) && url.searchParams.get('mode') === 'login')) {
    return { state: 'signed-out' }
  }

  const profileLink = (page.querySelector('a[data-testid="AppTabBar_Profile_Link"]')
    ?? page.querySelector('nav a[aria-label="Profile"]'))?.getAttribute('href')
  if (profileLink) {
    const profile = new URL(profileLink, url)
    const handle = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(profile.pathname)?.[1]
    if (profile.origin === url.origin && handle) {
      const measurements: Array<{ id: string, counts: EngagementCounts }> = []
      if (read === 'listening' && expected !== undefined && (url.pathname !== '/search' || url.searchParams.get('q') !== expected || url.searchParams.get('f') !== 'live'))
        return { state: 'connected', handle, measurements, readIssue: 'layout' }
      const listening = read === 'listening' && ['/search', '/notifications/mentions'].includes(url.pathname)
      const column = listening ? page.querySelector('[data-testid="primaryColumn"]') : null
      if (listening && !column)
        return { state: 'connected', handle, measurements, readIssue: 'loading' }

      if (read === 'messages') {
        const chatMatch = /^\/(?:messages|i\/chat)\/([A-Za-z0-9_-]{1,80})(?:\/|$)/.exec(url.pathname)
        const conversationId = chatMatch?.[1]
        if (!conversationId || /^(?:settings|compose|requests|new)$/i.test(conversationId))
          return { state: 'connected', handle, measurements, readIssue: 'loading' }
        const viewport = page.querySelector('[data-testid="DmActivityViewport"], [data-testid="DMConversation"], main')
        if (!viewport) return { state: 'connected', handle, measurements, readIssue: 'loading' }

        const header = page.querySelector('[data-testid="DMHeader"], [data-testid="DmActivityViewport"] header, main header')
        let participantHandle = ''
        let participantName: string | null = null
        if (header) {
          for (const link of Array.from(header.querySelectorAll('a[href]'))) {
            const hrefVal = link.getAttribute('href')
            const target = hrefVal ? new URL(hrefVal, url) : null
            const handleMatch = target && target.origin === url.origin ? /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(target.pathname) : null
            if (handleMatch?.[1] && handleMatch[1].toLowerCase() !== handle.toLowerCase()) {
              participantHandle = handleMatch[1]
              break
            }
          }
          const heading = header.querySelector('h2, [data-testid="DMHeader-title"], [dir="ltr"]')
          const headingText = (heading?.textContent ?? '').replace(/\s+/g, ' ').trim()
          if (headingText && headingText.toLowerCase() !== `@${participantHandle.toLowerCase()}`)
            participantName = headingText.slice(0, 120)
        }
        if (!participantHandle) participantHandle = conversationId

        const entries = Array.from(viewport.querySelectorAll('[data-testid="messageEntry"], [data-testid="dm-message-entry"]'))
          .filter(entry => entry.getClientRects().length > 0)
          .slice(0, 100)
        if (!entries.length) {
          if (viewport.querySelector('[data-testid="emptyState"]')?.getClientRects().length)
            return { state: 'connected', handle, measurements, chat: { conversationId, participantHandle, participantName, messages: [] } }
          return { state: 'connected', handle, measurements, readIssue: 'loading' }
        }

        const hashMessage = (input: string): string => {
          let h1 = 0x811C9DC5
          let h2 = 0x01000193
          for (let i = 0; i < input.length; i++) {
            const c = input.charCodeAt(i)
            h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
            h2 = Math.imul(h2 ^ (c + i), 0x01000193) >>> 0
          }
          return `chat-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
        }

        const chatMessages: XBrowserChatMessage[] = []
        for (const entry of entries) {
          const explicitDir = entry.getAttribute('data-message-direction')
          const authorAttr = (entry.getAttribute('data-author-handle') ?? '').trim().replace(/^@/, '')
          const outgoing = explicitDir === 'outgoing'
            || Boolean(entry.querySelector('[data-testid="messageEntry-outgoing"], [data-testid="dm-outgoing"]'))
            || (Boolean(authorAttr) && authorAttr.toLowerCase() === handle.toLowerCase())
          const direction: 'incoming' | 'outgoing' = outgoing ? 'outgoing' : 'incoming'
          const textNode = entry.querySelector<HTMLElement>('[data-testid="tweetText"], [data-testid="messageText"], [data-testid="dm-message-text"]')
          const body = (textNode?.innerText ?? textNode?.textContent ?? '').trim().slice(0, 10000)
          const attachmentOnly = !body && Boolean(entry.querySelector('img, video, [data-testid="tweetPhoto"], [data-testid="dm-attachment"]'))
          if (!body && !attachmentOnly) continue
          const rawTime = entry.querySelector('time')?.getAttribute('datetime') ?? ''
          const sentAt = rawTime && Number.isFinite(Date.parse(rawTime)) ? rawTime : new Date().toISOString()
          const rawId = (entry.getAttribute('data-message-id') ?? '').trim()
          const id = /^[A-Za-z0-9_:-]{1,100}$/.test(rawId)
            ? rawId
            : hashMessage(`${conversationId}|${direction}|${sentAt}|${body}|${attachmentOnly ? 1 : 0}`)
          chatMessages.push({
            id,
            direction,
            authorHandle: outgoing ? handle : (authorAttr || participantHandle),
            authorName: outgoing ? null : participantName,
            body,
            ...(attachmentOnly ? { attachmentOnly: true } : {}),
            sentAt,
          })
        }
        if (!chatMessages.length)
          return { state: 'connected', handle, measurements, readIssue: 'layout' }
        return {
          state: 'connected',
          handle,
          measurements,
          chat: { conversationId, participantHandle, participantName, messages: chatMessages },
        }
      }

      const status = read === 'post' || read === 'post-metrics' ? /^\/([A-Za-z0-9_]{1,15})\/status\/([1-9][0-9]{0,18})\/?$/.exec(url.pathname) : null
      const ownPost = status?.[1]?.toLowerCase() === handle.toLowerCase() ? status?.[2] : undefined
      if (read === 'post-metrics' && (!ownPost || ownPost !== expected))
        return { state: 'connected', handle, measurements, readIssue: 'layout' }
      const posts: XBrowserPost[] | undefined = listening || (read === 'post' && ownPost) ? [] : undefined
      let recognizedPost = false
      if (read === 'metrics' || read === 'post-metrics' || posts) {
        const timeline = column ?? page
        const articles = timeline.querySelectorAll('article[data-testid="tweet"], [data-navigation-stop] > article')
        for (const article of Array.from(articles).slice(0, 100)) {
          if (!article.getClientRects().length) continue
          const time = article.querySelector('time')
          // X's newer timeline puts the canonical status link beside the
          // article, under the row navigation control.
          const path = article.parentElement?.querySelector(':scope[data-navigation-stop] > a[aria-hidden="true"][href]')?.getAttribute('href')
            ?? time?.closest('a')?.getAttribute('href')
          const post = path ? new URL(path, url) : null
          const match = post && /^\/([A-Za-z0-9_]{1,15})\/status\/([0-9]{1,19})\/?$/.exec(post.pathname)
          if (!post || post.origin !== url.origin || !match?.[1] || !match[2]) continue
          const [, authorHandle, id] = match
          if (posts) {
            if (ownPost && (id !== ownPost || authorHandle.toLowerCase() !== handle.toLowerCase() || time?.closest('article') !== article)) continue
            recognizedPost = true
            const content = article.querySelector<HTMLElement>('[data-testid="tweetText"]')
            let body = content?.innerText.trim()
            if (ownPost && content && body) {
              if (content.closest('article') !== article || !content.getClientRects().length) continue
              // X displays shortened labels for links. The full address is in the title.
              for (const link of content.querySelectorAll<HTMLAnchorElement>('a[title]')) {
                const label = link.innerText.trim()
                const address = link.title
                if (label && /^https?:\/\//.test(address)) body = body.replace(label, () => address)
              }
            }
            const postedAt = time?.getAttribute('datetime')
            if (body && postedAt) posts.push({ id, authorHandle, body: body.slice(0, 10000), postedAt })
            continue
          }
          if (authorHandle.toLowerCase() !== handle.toLowerCase()) continue
          if (read === 'post-metrics' && (id !== ownPost || time?.closest('article') !== article)) continue

          const counts: EngagementCounts = {}
          const selectors = {
            likes: '[data-testid="like"], [data-testid="unlike"], [data-engagement-action="like"] button',
            replies: '[data-testid="reply"], [data-engagement-action="reply"] a, [data-engagement-action="reply"] button',
            reposts: '[data-testid="retweet"], [data-testid="unretweet"], [data-engagement-action="retweet"] button',
            views: 'a[href$="/analytics"], button[aria-label="View count"]',
          } as const
          for (const [field, selector] of Object.entries(selectors)) {
            const control = article.querySelector(selector)
            if (!control?.getClientRects().length || control.closest('article') !== article) continue
            const visible = (control.textContent ?? '').trim()
            const labelled = /^(\d+(?:,\d{3})*)\s+(?:likes?|replies|reply|reposts?|views?)\b/i.exec(control.getAttribute('aria-label') ?? '')?.[1]
            const count = labelled ?? (/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(visible) ? visible : undefined)
            const number = count === undefined ? NaN : Number(count.replaceAll(',', ''))
            if (Number.isSafeInteger(number)) counts[field as keyof typeof selectors] = number
          }
          if (Object.keys(counts).length) measurements.push({ id, counts })
        }
      }
      if (column && !recognizedPost) {
        // An empty result can confirm the layout only once X has rendered
        // its empty state. A column without results may still be loading.
        if (Array.from(column.querySelectorAll('article')).slice(0, 100).some(article => article.getClientRects().length))
          return { state: 'connected', handle, measurements, readIssue: 'layout' }
        if (!column.querySelector('[data-testid="emptyState"]')?.getClientRects().length)
          return { state: 'connected', handle, measurements, readIssue: 'loading' }
      }
      return { state: 'connected', handle, measurements, ...(posts && { posts }) }
    }
  }

  if (page.querySelector('[data-testid="loginButton"], [data-interaction="mobile-top-bar-log-in"]'))
    return { state: 'signed-out' }
  return { state: 'unavailable' }
}

export async function readXBrowserSession(browser: XBrowserWindow, name: string, read: XBrowserRead = 'sign-in', expected?: string): Promise<XBrowserStatus> {
  try {
    const result = await browser._call('executeJavaScript', {
      code: `JSON.stringify((${inspectXPage.toString()})(document, location.href, ${JSON.stringify(read)}, ${JSON.stringify(expected)}))`,
    }, name)
    if (typeof result !== 'string') return { state: 'unavailable' }
    const status: XBrowserStatus = JSON.parse(result)
    if (status.state === 'connected' && typeof status.handle === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(status.handle)) return status
    if (status.state === 'signed-out' || status.state === 'needs-attention') return status
  }
  catch {}
  return { state: 'unavailable' }
}
