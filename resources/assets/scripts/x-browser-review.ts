import type { TwitterBrowserSessionSnapshot, TwitterBrowserSessionsPayload } from '../../../app/Services/Social/TwitterBrowserSession'
import type { XBrowserWindow } from '../../functions/x-browser-window'
import { requestJson } from '../../functions/postline-client'
import { openXBrowser, readXBrowserSession, withXBrowserProfile } from '../../functions/x-browser-session'

function matchingSession(payload: TwitterBrowserSessionsPayload, expectedHandle: string): TwitterBrowserSessionSnapshot | null {
  const list = Array.isArray(payload.sessions) && payload.sessions.length ? payload.sessions : [payload]
  return list.find(item => item.handle?.toLowerCase() === expectedHandle) ?? null
}

export function reviewXPost(browser: XBrowserWindow, handle: string, confirmPost: boolean, copy: { checkXSignIn: string, openMatchingXPost: string }) {
  const expectedHandle = handle.toLowerCase()
  return withXBrowserProfile(async () => {
    const { data } = await requestJson('/api/postline/twitter/browser-session')
    const session = matchingSession(data, expectedHandle)
    if (!session || session.needsCheck || session.handle?.toLowerCase() !== expectedHandle)
      throw new Error(copy.checkXSignIn)
    const profile = session.profile
    if (!confirmPost) {
      const url = 'https://x.com/' + encodeURIComponent(handle)
      const current = await readXBrowserSession(browser, profile)
      await openXBrowser(browser, profile, url)
      if (current.state === 'unavailable') return null
      if (current.state !== 'connected' || current.handle.toLowerCase() !== expectedHandle)
        throw new Error(copy.checkXSignIn)
      await browser._call('loadURL', { url }, profile)
      return null
    }
    const current = await readXBrowserSession(browser, profile, 'post')
    if (current.state !== 'connected' || current.handle.toLowerCase() !== expectedHandle
      || current.posts?.length !== 1) throw new Error(copy.openMatchingXPost)
    return current.posts[0]
  })
}


export function readXPostMetrics(
  browser: XBrowserWindow,
  post: { handle: string, id: string },
  copy: { signIn: string, unavailable: string },
  signal: AbortSignal,
): Promise<number> {
  return withXBrowserProfile(async () => {
    const endpoint = '/api/postline/twitter/browser-session'
    const { data } = await requestJson(endpoint, { signal, cache: 'no-store' })
    const session = matchingSession(data, post.handle.toLowerCase())
    if (!session || session.needsCheck || session.needsLayoutCheck || session.handle?.toLowerCase() !== post.handle.toLowerCase())
      throw new Error(copy.signIn)

    const url = `https://x.com/${encodeURIComponent(post.handle)}/status/${encodeURIComponent(post.id)}`
    const profile = session.profile
    await openXBrowser(browser, profile, url)
    signal.throwIfAborted()
    await browser._call('loadURL', { url }, profile)

    for (let attempt = 0; attempt < 12; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 500))
      signal.throwIfAborted()
      const result = await readXBrowserSession(browser, profile, 'post-metrics', post.id)
      if (result.state === 'signed-out' || result.state === 'needs-attention')
        throw new Error(copy.signIn)
      if (result.state !== 'connected') continue
      if (result.handle.toLowerCase() !== post.handle.toLowerCase()) throw new Error(copy.signIn)
      const measurement = result.readIssue ? undefined : result.measurements.find(report => report.id === post.id)
      if (!measurement) continue
      const { data: saved } = await requestJson(`${endpoint}/metrics`, {
        method: 'POST', signal, body: JSON.stringify({ handle: result.handle, profile, measurements: [measurement] }),
      }, copy.unavailable)
      return Number(saved.synced ?? 0)
    }
    throw new Error(copy.unavailable)
  }, signal)
}

export function openXChatWindow(
  browser: XBrowserWindow,
  profile: string,
): Promise<void> {
  return withXBrowserProfile(async () => {
    const url = 'https://x.com/messages'
    await openXBrowser(browser, profile, url)
    await browser._call('loadURL', { url }, profile)
  })
}

export function readXChatMessages(
  browser: XBrowserWindow,
  account: { profile: string, handle: string },
  copy: { signIn: string, openThread: string, unavailable: string },
  signal?: AbortSignal,
): Promise<{ conversationId: number, messages: number }> {
  return withXBrowserProfile(async () => {
    const endpoint = '/api/postline/twitter/browser-session'
    const { data } = await requestJson(endpoint, { signal, cache: 'no-store' })
    const session = matchingSession(data, account.handle.toLowerCase())
    if (!session || session.needsCheck || session.needsLayoutCheck || session.profile !== account.profile)
      throw new Error(copy.signIn)

    const result = await readXBrowserSession(browser, account.profile, 'messages')
    if (result.state === 'signed-out' || result.state === 'needs-attention')
      throw new Error(copy.signIn)
    if (result.state !== 'connected' || result.handle.toLowerCase() !== account.handle.toLowerCase())
      throw new Error(copy.signIn)
    if (result.readIssue || !result.chat)
      throw new Error(copy.openThread)

    const { data: saved } = await requestJson(`${endpoint}/messages`, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ handle: result.handle, profile: account.profile, chat: result.chat }),
    }, copy.unavailable)
    return {
      conversationId: Number(saved?.conversationId ?? 0),
      messages: Number(saved?.messages ?? 0),
    }
  }, signal)
}
