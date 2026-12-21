import { dirname, sep } from 'node:path'

/**
 * Fixed macOS System Settings URLs for every permission pane Postline (or a
 * Craft desktop host) may send a user to. Only keys from this map can be opened
 * by the local desktop agent — never raw URLs from a request.
 */
export const MAC_SYSTEM_SETTINGS_PANES = {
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

export type MacPermissionPane = keyof typeof MAC_SYSTEM_SETTINGS_PANES

export function isMacPermissionPane(value: unknown): value is MacPermissionPane {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MAC_SYSTEM_SETTINGS_PANES, value)
}

/**
 * Walk up from an executable path inside `Postline.app/Contents/MacOS/...` to
 * find the enclosing `.app` bundle path so Finder or drag-out targets the exact
 * installed bundle (not a hardcoded `/Applications` copy).
 */
export function resolveAppBundlePath(execPath: string): string | null {
  if (!execPath) return null
  let current = execPath
  for (let depth = 0; depth < 12; depth++) {
    if (current.endsWith('.app')) return current
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  const marker = `${sep}Contents${sep}`
  const index = execPath.indexOf(marker)
  if (index > 0) {
    const candidate = execPath.slice(0, index)
    if (candidate.endsWith('.app')) return candidate
  }
  return null
}
