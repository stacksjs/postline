import type { XBrowserWindow } from '../../functions/x-browser-window'
import { requestJson } from '../../functions/postline-client'
import { openXBrowser, readXBrowserSession, withXBrowserProfile } from '../../functions/x-browser-session'

export function reviewXPost(browser: XBrowserWindow, handle: string, confirmPost: boolean, copy: { checkXSignIn: string, openMatchingXPost: string }) {
  const expectedHandle = handle.toLowerCase()
  return withXBrowserProfile(async () => {
    const { data: session } = await requestJson('/api/postline/twitter/browser-session')
    if (session.needsCheck || session.handle?.toLowerCase() !== expectedHandle)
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
