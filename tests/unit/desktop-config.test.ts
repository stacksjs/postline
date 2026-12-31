import { resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  loadWebviewDesktop,
  renderWebviewInfoPlist,
  validateWebviewDesktop,
  webviewAgentEntry,
  webviewManifest,
} from '@stacksjs/desktop-build'
import pkg from '../../package.json'

const root = resolve(import.meta.dir, '../..')

describe('desktop webview config', () => {
  test('infers conventional icon, agent entry, and macOS 13.0 minimum cleanly', async () => {
    const resolved = await loadWebviewDesktop(root, pkg.version)
    expect(resolved).not.toBeNull()
    expect(validateWebviewDesktop(resolved!)).toEqual([])

    expect(resolved!.appName).toBe('Postline')
    expect(resolved!.appId).toBe('org.stacksjs.postline')
    expect(resolved!.icon).toBe('app/Desktop/AppIcon.icns')
    expect(resolved!.agent.runtime).toBe('home')
    expect(webviewAgentEntry(root, resolved!.agent.entry)).toBe(resolve(root, 'app/Desktop/Agent.ts'))

    const plist = renderWebviewInfoPlist(resolved!)
    expect(plist.xml).toContain('<key>LSMinimumSystemVersion</key><string>13.0</string>')
    expect(plist.xml).toContain('<string>public.app-category.social-networking</string>')
    expect(plist.xml).toContain('<string>postline</string>')

    const macManifest = webviewManifest(resolved!, {
      platform: 'darwin',
      runtime: 'beside',
      runtimeFlags: ['--keep-running', '--frame-autosave'],
    })
    expect(macManifest.window.frameAutosave).toBe('postline-main')
    expect(macManifest.window.arguments).toContain('--keep-running')

    const winManifest = webviewManifest(resolved!, {
      platform: 'win32',
      runtime: 'beside',
      runtimeFlags: [],
    })
    expect(winManifest.window.arguments).not.toContain('--keep-running')
  })
})
