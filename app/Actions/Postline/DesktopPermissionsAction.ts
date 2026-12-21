import { existsSync } from 'node:fs'
import process from 'node:process'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { isDesktopAgent } from '../../Support/Auth/native'
import {
  isMacPermissionPane,
  MAC_SYSTEM_SETTINGS_PANES,
  resolveAppBundlePath,
} from '../../Support/Desktop/mac-permissions'
import { workspaceSettingsText } from '../../Support/Localization/workspace'

interface DesktopPermissionsPayload {
  action?: unknown
  pane?: unknown
}

function runningAppBundlePath(): string | null {
  const fromExec = resolveAppBundlePath(process.execPath)
  if (fromExec && existsSync(fromExec)) return fromExec
  const defaultApp = '/Applications/Postline.app'
  return existsSync(defaultApp) ? defaultApp : null
}

/**
 * Rex.app-style macOS permission helper for the local desktop agent:
 *
 * - `open-settings`: opens a fixed `x-apple.systempreferences:` pane directly.
 * - `reveal-app`: selects the running `Postline.app` bundle in Finder so the
 *   user can drag it straight into macOS Privacy & Security / Login Items.
 * - `app-info`: returns the running `.app` bundle path for native drag-out.
 *
 * Only the local Mac desktop agent answers; nothing from the request ever
 * reaches shell arguments without passing a strict allowlist.
 */
export default new Action({
  name: 'Postline Desktop Permissions',
  description: 'Open a macOS System Settings permission pane or reveal Postline.app in Finder.',
  method: 'POST',

  async handle(request: Request) {
    if (!isDesktopAgent() || process.platform !== 'darwin')
      return response.json({ ok: false, error: workspaceSettingsText.labels.logOnlyOnMac }, { status: 404 })

    const body = await request.json().catch(() => ({})) as DesktopPermissionsPayload
    const action = typeof body?.action === 'string' ? body.action : ''

    if (action === 'app-info') {
      return response.json({ ok: true, data: { bundlePath: runningAppBundlePath() } })
    }

    if (action === 'reveal-app') {
      const bundlePath = runningAppBundlePath()
      if (!bundlePath)
        return response.json({ ok: false, error: 'Could not locate Postline.app.' }, { status: 404 })
      Bun.spawn(['/usr/bin/open', '-R', bundlePath], { stdout: 'ignore', stderr: 'ignore' })
      return response.json({ ok: true, data: { bundlePath } })
    }

    if (action === 'open-settings') {
      const pane = isMacPermissionPane(body?.pane) ? body.pane : 'privacy'
      const url = MAC_SYSTEM_SETTINGS_PANES[pane]
      Bun.spawn(['/usr/bin/open', url], { stdout: 'ignore', stderr: 'ignore' })
      return response.json({ ok: true, data: { pane, url } })
    }

    return response.json({ ok: false, error: 'Unknown macOS permissions action.' }, { status: 400 })
  },
})
