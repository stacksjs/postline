import { describe, expect, test } from 'bun:test'
import {
  isMacPermissionPane,
  MAC_SYSTEM_SETTINGS_PANES,
  resolveAppBundlePath,
} from '../../app/Support/Desktop/mac-permissions'
import {
  MAC_SETTINGS_URLS,
  normalizeNotificationStatus,
  notificationNeedsSettings,
  openMacSystemSettings,
  readLoginItemPermission,
  requestNotificationPermission,
  resolveMacAppBundlePath,
  revealMacAppInFinder,
  sendMacTestNotification,
  setLoginItemPermission,
  startMacAppDrag,
  type MacPermissionsBridge,
} from '../../resources/functions/mac-permissions'

describe('macOS native permissions helper (Rex.app pattern)', () => {
  test('allowlists only known x-apple.systempreferences panes', () => {
    expect(isMacPermissionPane('notifications')).toBe(true)
    expect(isMacPermissionPane('login_items')).toBe(true)
    expect(isMacPermissionPane('full_disk_access')).toBe(true)
    expect(isMacPermissionPane('javascript:alert(1)')).toBe(false)
    expect(isMacPermissionPane('__proto__')).toBe(false)
    for (const [pane, url] of Object.entries(MAC_SYSTEM_SETTINGS_PANES)) {
      expect(url.startsWith('x-apple.systempreferences:')).toBe(true)
      expect(MAC_SETTINGS_URLS[pane as keyof typeof MAC_SETTINGS_URLS]).toBe(url)
    }
  })

  test('resolves the enclosing .app bundle path from the running desktop executable', () => {
    expect(resolveAppBundlePath('/Applications/Postline.app/Contents/MacOS/Postline')).toBe('/Applications/Postline.app')
    expect(resolveAppBundlePath('/Users/alice/Downloads/Postline.app/Contents/Resources/agent')).toBe('/Users/alice/Downloads/Postline.app')
    expect(resolveAppBundlePath('/usr/local/bin/bun')).toBeNull()
  })

  test('normalizes notification statuses and flags when macOS System Settings is needed', () => {
    expect(normalizeNotificationStatus('authorized')).toBe('authorized')
    expect(normalizeNotificationStatus('granted')).toBe('authorized')
    expect(normalizeNotificationStatus('provisional')).toBe('provisional')
    expect(normalizeNotificationStatus('denied')).toBe('denied')
    expect(normalizeNotificationStatus('notDetermined')).toBe('notDetermined')
    expect(normalizeNotificationStatus('unexpected')).toBe('unknown')

    expect(notificationNeedsSettings('authorized')).toBe(false)
    expect(notificationNeedsSettings('notDetermined')).toBe(false)
    expect(notificationNeedsSettings('denied')).toBe(true)
    expect(notificationNeedsSettings('provisional')).toBe(true)
    expect(notificationNeedsSettings('unknown')).toBe(true)
  })

  test('requests native notifications and signals System Settings fallback when denied', async () => {
    let status = 'notDetermined'
    const bridge: MacPermissionsBridge = {
      notifications: {
        getPermissionStatus: async () => status,
        requestPermission: async () => {
          status = 'denied'
          return false
        },
      },
    }
    const deniedResult = await requestNotificationPermission(bridge)
    expect(deniedResult).toEqual({ status: 'denied', needsSystemSettings: true })

    status = 'authorized'
    const okResult = await requestNotificationPermission({
      notifications: {
        getPermissionStatus: async () => status,
        requestPermission: async () => true,
      },
    })
    expect(okResult).toEqual({ status: 'authorized', needsSystemSettings: false })
  })

  test('flags Login Items System Settings approval when SMAppService enable does not take effect', async () => {
    const blocked: MacPermissionsBridge = {
      autoLaunch: {
        enable: async () => false,
        disable: async () => true,
        isEnabled: async () => false,
      },
    }
    expect(await readLoginItemPermission(blocked)).toBe('disabled')
    expect(await setLoginItemPermission(blocked, true)).toEqual({
      status: 'needsApproval',
      needsSystemSettings: true,
    })

    let enabled = false
    const allowed: MacPermissionsBridge = {
      autoLaunch: {
        enable: async () => {
          enabled = true
          return true
        },
        disable: async () => {
          enabled = false
          return true
        },
        isEnabled: async () => enabled,
      },
    }
    expect(await setLoginItemPermission(allowed, true)).toEqual({
      status: 'enabled',
      needsSystemSettings: false,
    })
  })

  test('opens System Settings via Craft shell first, falling back to permissions bridge and desktop agent', async () => {
    const openedUrls: string[] = []
    const okShell = await openMacSystemSettings({
      shell: { openExternal: async (url) => { openedUrls.push(url) } },
    }, 'notifications')
    expect(okShell).toBe(true)
    expect(openedUrls).toEqual([MAC_SETTINGS_URLS.notifications])

    const openedPrivacy: string[] = []
    const okPrivacy = await openMacSystemSettings({
      permissions: { openSettings: async (name) => { openedPrivacy.push(name ?? '') } },
    }, 'full_disk_access')
    expect(okPrivacy).toBe(true)
    expect(openedPrivacy).toEqual(['full_disk_access'])

    const fetched: Array<{ url: string, body: string }> = []
    const okAgent = await openMacSystemSettings(null, 'login_items', (async (input, init) => {
      fetched.push({ url: String(input), body: String(init?.body ?? '') })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as typeof fetch)
    expect(okAgent).toBe(true)
    expect(fetched).toEqual([{
      url: '/api/postline/desktop/permissions',
      body: JSON.stringify({ action: 'open-settings', pane: 'login_items' }),
    }])
  })

  test('supports native dragOut, Finder reveal, bundle path resolution, and test notifications', async () => {
    const dragged: string[][] = []
    const shownInFinder: string[] = []
    const sent: Array<{ id: string, title: string, body?: string }> = []
    const bridge: MacPermissionsBridge = {
      app: { getAppPath: async () => '/Applications/Postline.app' },
      dragOut: { start: async (paths) => { dragged.push(paths) } },
      shell: { showInFinder: async (path) => { shownInFinder.push(path) } },
      notifications: { show: async (opts) => { sent.push(opts) } },
    }

    const bundle = await resolveMacAppBundlePath(bridge)
    expect(bundle).toBe('/Applications/Postline.app')
    expect(await startMacAppDrag(bridge, bundle)).toBe(true)
    expect(dragged).toEqual([['/Applications/Postline.app']])
    expect(await revealMacAppInFinder(bridge, bundle)).toBe(true)
    expect(shownInFinder).toEqual(['/Applications/Postline.app'])
    expect(await sendMacTestNotification(bridge, 'Postline', 'Works')).toBe(true)
    expect(sent.length).toBe(1)
    expect(sent[0]?.title).toBe('Postline')
  })
})
