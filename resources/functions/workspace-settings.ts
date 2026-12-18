interface CraftWindowState {
  isVisible?: boolean
  isFullscreen?: boolean
}

interface SettingsWindowBridge {
  open?: (options: Record<string, string | number | boolean>) => Promise<unknown>
  close?: () => Promise<unknown>
  _call?: (
    action: 'getState' | 'loadURL' | 'close' | 'show' | 'focus' | 'setFullscreen',
    data: { url?: string, value?: boolean } | undefined,
    name: string,
  ) => Promise<unknown>
}

export const WORKSPACE_WINDOW_SESSION_KEY = 'postline.workspace.main-window'
export const LAST_WORKSPACE_PATH_KEY = 'postline.workspace.return-path'
const DEFAULT_WORKSPACE_PATH = '/composer'

function getSessionStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage
  try {
    return typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null
  }
  catch {
    return null
  }
}

export function normalizeWorkspaceReturnPath(path: string | null | undefined): string {
  const value = (path || '').trim()
  if (!value.startsWith('/') || value.startsWith('//')) return DEFAULT_WORKSPACE_PATH
  if (/^\/(?:settings|login|setup)(?:$|[/?#])/.test(value)) return DEFAULT_WORKSPACE_PATH
  return value
}

export function rememberWorkspaceWindow(path?: string, storage?: Storage | null): void {
  const store = getSessionStorage(storage)
  if (!store) return
  try {
    store.setItem(WORKSPACE_WINDOW_SESSION_KEY, '1')
    if (path) {
      const normalized = normalizeWorkspaceReturnPath(path)
      if (normalized !== DEFAULT_WORKSPACE_PATH || path.startsWith(DEFAULT_WORKSPACE_PATH))
        store.setItem(LAST_WORKSPACE_PATH_KEY, normalized)
    }
  }
  catch {}
}

export function readWorkspaceReturnPath(storage?: Storage | null): string {
  const store = getSessionStorage(storage)
  if (!store) return DEFAULT_WORKSPACE_PATH
  try {
    return normalizeWorkspaceReturnPath(store.getItem(LAST_WORKSPACE_PATH_KEY))
  }
  catch {
    return DEFAULT_WORKSPACE_PATH
  }
}

export function isMainWorkspaceWindow(storage?: Storage | null): boolean {
  const store = getSessionStorage(storage)
  if (!store) return false
  try {
    return store.getItem(WORKSPACE_WINDOW_SESSION_KEY) === '1'
  }
  catch {
    return false
  }
}

export function initialSeparateSettingsWindow(host: unknown, storage?: Storage | null): boolean {
  const windowApi = (host as { window?: SettingsWindowBridge } | null)?.window
  if (!windowApi) return false
  return !isMainWorkspaceWindow(storage)
}

export async function detectSeparateSettingsWindow(
  host: unknown,
  storage?: Storage | null,
  documentVisible = typeof globalThis.document === 'undefined' || globalThis.document.visibilityState === 'visible',
): Promise<boolean> {
  const windowApi = (host as { window?: SettingsWindowBridge } | null)?.window
  if (!windowApi || isMainWorkspaceWindow(storage)) return false
  if (typeof windowApi._call !== 'function') return true
  try {
    const state = await windowApi._call('getState', undefined, 'settings') as CraftWindowState | null
    if (!state) return false
    if (documentVisible && state.isVisible === false) return false
    return true
  }
  catch {
    return false
  }
}

export async function closeSeparateSettingsWindow(host: unknown): Promise<boolean> {
  const windowApi = (host as { window?: SettingsWindowBridge } | null)?.window
  if (!windowApi) return false
  try {
    if (typeof windowApi._call === 'function') {
      const state = await windowApi._call('getState', undefined, 'settings').catch(() => null) as CraftWindowState | null
      if (state?.isFullscreen)
        await windowApi._call('setFullscreen', { value: false }, 'settings').catch(() => {})
      await windowApi._call('show', undefined, 'main').catch(() => {})
      await windowApi._call('focus', undefined, 'main').catch(() => {})
      await windowApi._call('close', undefined, 'settings')
      return true
    }
    if (typeof windowApi.close === 'function') {
      await windowApi.close()
      return true
    }
    return false
  }
  catch {
    return false
  }
}

export async function openWorkspaceSettings(host: unknown, url: string, title: string): Promise<boolean> {
  const windowApi = (host as { window?: SettingsWindowBridge } | null)?.window
  if (!windowApi?.open) return false
  try {
    const name = 'settings'
    const current = new URL(url).search && await windowApi._call?.('getState', undefined, name).catch(() => null)
    await windowApi.open({
      name,
      url,
      title,
      width: 715,
      height: 640,
      minWidth: 715,
      minHeight: 420,
      titlebarHidden: true,
      chromeControls: false,
      persistentStorage: true,
    })
    if (current) await windowApi._call?.('loadURL', { url }, name)
    return true
  }
  catch {
    return false
  }
}
