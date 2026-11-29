import type { XBrowserWindow } from '../../../functions/x-browser-window'
import en from '../../../../locales/x-browser-windows/en.json'
import es from '../../../../locales/x-browser-windows/es.json'

const windowTitles = { en, es: es satisfies typeof en }

type XBrowserWindowOptions = Omit<Parameters<XBrowserWindow['openExternal']>[0], 'title'> & { title: keyof typeof en }

export function openXBrowserWindow(browser: XBrowserWindow, options: XBrowserWindowOptions): Promise<{ name: string }> {
  const locale = typeof document !== 'undefined' && document.documentElement.lang === 'es' ? 'es' : 'en'
  return browser.openExternal({ ...options, title: windowTitles[locale][options.title] })
}
