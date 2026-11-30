import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appClientScripts } from '@stacksjs/actions/build/macos-native'
import { lazyClientScripts, referencedClientScripts } from '../../scripts/lib/client-scripts'

/**
 * Code and styles one view needs load with that view (#180). The layout is on
 * every workspace page, so whatever it names, Queue downloads too.
 */
const root = join(import.meta.dir, '../..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

describe('code loads only where it is used', () => {
  const layout = read('resources/layouts/app.stx')

  it('keeps the editor and the chart out of the layout', () => {
    const scripts = [...layout.matchAll(/src="\/assets\/scripts\/([\w.-]+)"/g)].map(match => match[1])
    expect(scripts).toContain('view-code.ts')
    expect(scripts.filter(name => /richtext|analytics/.test(name!))).toEqual([])
  })

  it('uses generated CSS for workspace views', () => {
    expect(readdirSync(join(root, 'resources/assets/styles'))).toEqual(['marketing.css'])
  })

  const composerScripts = [
    'composer-attachments.ts', 'composer-languages.ts', 'composer-network-options.ts',
    'composer-previews.ts', 'composer-saved-text.ts', 'composer-submit.ts',
  ]

  const xBrowserPurge = 'x-browser-purge.ts'

  it('bundles optional Composer and X cleanup features for the compiled Mac app', async () => {
    const out = mkdtempSync(join(tmpdir(), 'postline-desktop-scripts-'))
    try {
      const scripts = await appClientScripts(root, out)
      for (const filename of [...composerScripts, xBrowserPurge]) {
        expect(Object.hasOwn(scripts, `/assets/scripts/${filename}`)).toBe(true)
        expect(layout).not.toContain(filename)
      }
    }
    finally {
      rmSync(out, { recursive: true, force: true })
    }
  })

  it('bundles the workspace modules imported on demand', () => {
    const referenced = referencedClientScripts(root)
    expect(referenced).not.toContain('richtext-editor.ts')
    expect(referenced).not.toContain('desktop-alerts.ts')
    expect(referenced).not.toContain('analytics-chart.ts')
    expect(referenced).not.toContain(xBrowserPurge)
    expect(lazyClientScripts(root, referenced)).toEqual([
      'analytics-chart.ts', 'browser-share.ts', ...composerScripts, 'desktop-alerts.ts', 'richtext-editor.ts', 'workspace-erasure.ts', 'x-browser-delete.ts', xBrowserPurge, 'x-browser-review.ts',
    ])
  })
})
