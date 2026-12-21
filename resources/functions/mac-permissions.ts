export const MAC_SETTINGS_URLS = {
  notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  login_items: 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension',
  privacy: 'x-apple.systempreferences:com.apple.preference.security?Privacy',
  full_disk_access: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen_recording: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  input_monitoring: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent',
} as const

export type MacPermissionPane = keyof typeof MAC_SETTINGS_URLS

export type NativeNotificationStatus = 'authorized' | 'provisional' | 'denied' | 'notDetermined' | 'unknown'
export type NativeLoginItemStatus = 'enabled' | 'disabled' | 'needsApproval' | 'unknown'

export interface MacPermissionsBridge {
  app?: {
    getAppPath?: () => Promise<string>
    getInfo?: () => Promise<{ appPath?: string }>
    relaunch?: () => Promise<void>
  }
  notifications?: {
    show?: (options: { id: string, title: string, body?: string }) => Promise<unknown>
    getPermissionStatus?: () => Promise<string>
    requestPermission?: () => Promise<boolean>
  }
  autoLaunch?: {
    enable?: () => Promise<boolean>
    disable?: () => Promise<boolean>
    isEnabled?: () => Promise<boolean>
  }
  permissions?: {
    check?: (name: string) => Promise<string>
    request?: (name: string) => Promise<string>
    openSettings?: (name?: string) => Promise<unknown>
  }
  shell?: {
    openExternal?: (url: string) => Promise<unknown>
    showInFinder?: (path: string) => Promise<unknown>
  }
  dragOut?: {
    start?: (paths: string[], options?: { event?: Event }) => Promise<unknown>
  }
}

const CRAFT_PRIVACY_PANES = new Set<MacPermissionPane>([
  'privacy',
  'full_disk_access',
  'accessibility',
  'screen_recording',
  'camera',
  'microphone',
  'input_monitoring',
])

export function normalizeNotificationStatus(raw: unknown): NativeNotificationStatus {
  switch (raw) {
    case 'authorized':
    case 'granted':
      return 'authorized'
    case 'provisional':
      return 'provisional'
    case 'denied':
    case 'restricted':
      return 'denied'
    case 'notDetermined':
    case 'undetermined':
      return 'notDetermined'
    default:
      return 'unknown'
  }
}

export function notificationNeedsSettings(status: NativeNotificationStatus): boolean {
  return status === 'denied' || status === 'provisional' || status === 'unknown'
}

export async function readNotificationPermission(bridge: MacPermissionsBridge | null | undefined): Promise<NativeNotificationStatus> {
  const raw = await bridge?.notifications?.getPermissionStatus?.().catch(() => 'unknown')
  return normalizeNotificationStatus(raw)
}

export async function requestNotificationPermission(
  bridge: MacPermissionsBridge | null | undefined,
): Promise<{ status: NativeNotificationStatus, needsSystemSettings: boolean }> {
  try {
    await bridge?.notifications?.requestPermission?.()
  }
  catch {
    return { status: 'unknown', needsSystemSettings: true }
  }
  const status = await readNotificationPermission(bridge)
  return {
    status,
    needsSystemSettings: status !== 'authorized' && status !== 'provisional',
  }
}

export async function readLoginItemPermission(bridge: MacPermissionsBridge | null | undefined): Promise<NativeLoginItemStatus> {
  if (!bridge?.autoLaunch?.isEnabled) return 'unknown'
  try {
    return (await bridge.autoLaunch.isEnabled()) ? 'enabled' : 'disabled'
  }
  catch {
    return 'unknown'
  }
}

export async function setLoginItemPermission(
  bridge: MacPermissionsBridge | null | undefined,
  enabled: boolean,
): Promise<{ status: NativeLoginItemStatus, needsSystemSettings: boolean }> {
  const autoLaunch = bridge?.autoLaunch
  if (!autoLaunch) return { status: 'unknown', needsSystemSettings: false }
  try {
    const ok = enabled ? await autoLaunch.enable?.() : await autoLaunch.disable?.()
    const current = await readLoginItemPermission(bridge)
    if (enabled && (!ok || current !== 'enabled'))
      return { status: 'needsApproval', needsSystemSettings: true }
    return { status: current, needsSystemSettings: false }
  }
  catch {
    return { status: enabled ? 'needsApproval' : 'unknown', needsSystemSettings: enabled }
  }
}

export async function openMacSystemSettings(
  bridge: MacPermissionsBridge | null | undefined,
  pane: MacPermissionPane,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const url = MAC_SETTINGS_URLS[pane]
  if (bridge?.shell?.openExternal) {
    try {
      await bridge.shell.openExternal(url)
      return true
    }
    catch {}
  }
  if (CRAFT_PRIVACY_PANES.has(pane) && bridge?.permissions?.openSettings) {
    try {
      await bridge.permissions.openSettings(pane === 'privacy' ? '' : pane)
      return true
    }
    catch {}
  }
  try {
    const response = await fetcher('/api/postline/desktop/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'open-settings', pane }),
    })
    return response.ok
  }
  catch {
    return false
  }
}

export async function resolveMacAppBundlePath(
  bridge: MacPermissionsBridge | null | undefined,
  options: { allowAgentFallback?: boolean, fetcher?: typeof fetch } = {},
): Promise<string | null> {
  const { allowAgentFallback = false, fetcher = fetch } = options
  try {
    const direct = await bridge?.app?.getAppPath?.()
    if (typeof direct === 'string' && direct.endsWith('.app')) return direct
    const info = await bridge?.app?.getInfo?.()
    if (typeof info?.appPath === 'string' && info.appPath.endsWith('.app')) return info.appPath
  }
  catch {}
  if (!allowAgentFallback) return null
  try {
    const response = await fetcher('/api/postline/desktop/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'app-info' }),
    })
    if (!response.ok) return null
    const payload = await response.json() as { data?: { bundlePath?: string | null } }
    return typeof payload?.data?.bundlePath === 'string' ? payload.data.bundlePath : null
  }
  catch {
    return null
  }
}

export async function revealMacAppInFinder(
  bridge: MacPermissionsBridge | null | undefined,
  bundlePath: string | null = null,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (bundlePath && bridge?.shell?.showInFinder) {
    try {
      await bridge.shell.showInFinder(bundlePath)
      return true
    }
    catch {}
  }
  try {
    const response = await fetcher('/api/postline/desktop/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reveal-app' }),
    })
    return response.ok
  }
  catch {
    return false
  }
}

export async function startMacAppDrag(
  bridge: MacPermissionsBridge | null | undefined,
  bundlePath: string | null,
  event?: Event,
): Promise<boolean> {
  if (!bundlePath || !bridge?.dragOut?.start) return false
  try {
    await bridge.dragOut.start([bundlePath], event ? { event } : undefined)
    return true
  }
  catch {
    return false
  }
}

export async function sendMacTestNotification(
  bridge: MacPermissionsBridge | null | undefined,
  title: string,
  body: string,
): Promise<boolean> {
  if (!bridge?.notifications?.show) return false
  try {
    await bridge.notifications.show({
      id: `postline-permission-test-${Date.now()}`,
      title,
      body,
    })
    return true
  }
  catch {
    return false
  }
}

export async function relaunchMacApp(bridge: MacPermissionsBridge | null | undefined): Promise<boolean> {
  if (!bridge?.app?.relaunch) return false
  try {
    await bridge.app.relaunch()
    return true
  }
  catch {
    return false
  }
}
