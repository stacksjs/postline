import { describe, expect, test } from 'bun:test'
import {
  closeSeparateSettingsWindow,
  detectSeparateSettingsWindow,
  initialSeparateSettingsWindow,
  isMainWorkspaceWindow,
  normalizeWorkspaceReturnPath,
  readWorkspaceReturnPath,
  rememberWorkspaceWindow,
} from '../../resources/functions/workspace-settings'

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    clear() { data.clear() },
    getItem(key: string) { return data.get(key) ?? null },
    key(index: number) { return [...data.keys()][index] ?? null },
    removeItem(key: string) { data.delete(key) },
    setItem(key: string, value: string) { data.set(key, value) },
  }
}

describe('workspace-settings window helpers', () => {
  test('remembers the main workspace window and last non-settings return path in sessionStorage', () => {
    const storage = createMemoryStorage()
    expect(isMainWorkspaceWindow(storage)).toBe(false)
    expect(readWorkspaceReturnPath(storage)).toBe('/composer')

    rememberWorkspaceWindow('/queue?tab=scheduled', storage)
    expect(isMainWorkspaceWindow(storage)).toBe(true)
    expect(readWorkspaceReturnPath(storage)).toBe('/queue?tab=scheduled')

    rememberWorkspaceWindow('/settings?pane=channels', storage)
    expect(readWorkspaceReturnPath(storage)).toBe('/queue?tab=scheduled')
  })

  test('normalizes unsafe or auth/settings return paths back to /composer', () => {
    expect(normalizeWorkspaceReturnPath('')).toBe('/composer')
    expect(normalizeWorkspaceReturnPath('//evil.example')).toBe('/composer')
    expect(normalizeWorkspaceReturnPath('/settings?pane=channels')).toBe('/composer')
    expect(normalizeWorkspaceReturnPath('/login')).toBe('/composer')
    expect(normalizeWorkspaceReturnPath('/setup?step=channels')).toBe('/composer')
    expect(normalizeWorkspaceReturnPath('/inbox')).toBe('/inbox')
  })

  test('distinguishes Settings inside the main Postline.app window from a separate child Settings window', async () => {
    const mainStorage = createMemoryStorage()
    rememberWorkspaceWindow('/timeline', mainStorage)
    const childStorage = createMemoryStorage()

    const hostWithChildWindow = {
      window: {
        // eslint-disable-next-line unused-imports/no-unused-vars
        async _call(action: string, data: undefined, name: string) {
          if (action === 'getState' && name === 'settings') return { isVisible: true, isFullscreen: false }
          return null
        },
      },
    }

    expect(initialSeparateSettingsWindow(hostWithChildWindow, mainStorage)).toBe(false)
    expect(await detectSeparateSettingsWindow(hostWithChildWindow, mainStorage, true)).toBe(false)

    expect(initialSeparateSettingsWindow(hostWithChildWindow, childStorage)).toBe(true)
    expect(await detectSeparateSettingsWindow(hostWithChildWindow, childStorage, true)).toBe(true)

    const hostWithHiddenChild = {
      window: {
        async _call() {
          return { isVisible: false }
        },
      },
    }
    expect(await detectSeparateSettingsWindow(hostWithHiddenChild, childStorage, true)).toBe(false)
  })

  test('closes a fullscreen child Settings window and focuses the main Postline window', async () => {
    const calls: string[] = []
    const host = {
      window: {
        async _call(action: string, data: { value?: boolean } | undefined, name: string) {
          calls.push(`${action}:${name}${data?.value !== undefined ? `:${data.value}` : ''}`)
          if (action === 'getState' && name === 'settings') return { isVisible: true, isFullscreen: true }
          return null
        },
      },
    }

    expect(await closeSeparateSettingsWindow(host)).toBe(true)
    expect(calls).toEqual([
      'getState:settings',
      'setFullscreen:settings:false',
      'show:main',
      'focus:main',
      'close:settings',
    ])
  })
})
