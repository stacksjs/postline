export interface XBrowserWindow {
  openExternal: (options: { name: string, url: string, title: string, dataStore: string, headless?: boolean }) => Promise<{ name: string }>
  _call: {
    (action: 'executeJavaScript', input: { code: string }, name: string): Promise<unknown>
    (action: 'loadURL', input: { url: string }, name: string): void | Promise<unknown>
    (action: 'show' | 'destroy' | 'getState', input: undefined, name: string): Promise<unknown>
  }
}

export function xBrowserWindow(host: unknown): XBrowserWindow | null {
  const browser = (host as { window?: Partial<XBrowserWindow> } | null)?.window
  return typeof browser?.openExternal === 'function' && typeof browser._call === 'function'
    ? browser as XBrowserWindow
    : null
}
