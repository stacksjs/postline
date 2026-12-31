import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import f7 from '@iconify-json/f7/icons.json'
import hugeicons from '@iconify-json/hugeicons/icons.json'
import { optimizeBuiltCssDirectory, optimizeCssIcons, roundSvgPathZeroDrift } from '../../scripts/lib/optimize-css-icons'

function finalEndpoint(pathData: string): { x: number, y: number } {
  let x = 0
  let y = 0
  let cmd = ''
  const tokens = pathData.match(/[a-zA-Z]|[-+]?(?:\d+(?:\.\d*)?|\.\d+)/g) ?? []
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]!
    if (/^[a-zA-Z]$/.test(token)) {
      cmd = token
      i++
      continue
    }
    const rel = cmd !== cmd.toUpperCase()
    const up = cmd.toUpperCase()
    if (up === 'M' || up === 'L') {
      const dx = Number(tokens[i]!)
      const dy = Number(tokens[i + 1]!)
      x = rel ? x + dx : dx
      y = rel ? y + dy : dy
      i += 2
      if (up === 'M') cmd = rel ? 'l' : 'L'
    }
    else if (up === 'C') {
      const dx = Number(tokens[i + 4]!)
      const dy = Number(tokens[i + 5]!)
      x = rel ? x + dx : dx
      y = rel ? y + dy : dy
      i += 6
    }
    else {
      break
    }
  }
  return { x, y }
}

describe('optimizeCssIcons', () => {
  test('eliminates accumulated drift across chained relative curve segments', () => {
    // 20 chained relative steps of +0.024 (= +0.48 total): naive 0.05 rounding
    // would round every step to +0 and drift by 0.48; error-feedback ends at 0.5!
    const chained = `M0 0${'l.024 .024'.repeat(20)}`
    const rounded = roundSvgPathZeroDrift(chained, 20)
    const end = finalEndpoint(rounded)
    expect(Math.abs(end.x - 0.48)).toBeLessThanOrEqual(0.025)
    expect(Math.abs(end.y - 0.48)).toBeLessThanOrEqual(0.025)

    // Verify all Stacks f7 sidebar icons round cleanly on a 56x56 viewBox without syntax loss
    for (const name of ['square-pencil', 'calendar', 'square-list', 'chart-bar-square', 'flowchart', 'dot-radiowaves-left-right', 'bubble-left-bubble-right', 'doc-text', 'waveform-path-ecg', 'paperplane', 'gear-alt']) {
      const body = (f7.icons as Record<string, { body: string }>)[name]!.body
      for (const match of body.matchAll(/\bd="([^"]+)"/g)) {
        const result = roundSvgPathZeroDrift(match[1]!, 10)
        expect(result.length).toBeGreaterThan(0)
        expect(result.length).toBeLessThanOrEqual(match[1]!.length)
      }
    }

    for (const name of ['edit-02', 'flowchart-01', 'calendar-03']) {
      const body = (hugeicons.icons as Record<string, { body: string }>)[name]!.body
      for (const match of body.matchAll(/\bd="([^"]+)"/g)) {
        const result = roundSvgPathZeroDrift(match[1]!, 20)
        expect(result.length).toBeGreaterThan(0)
        expect(result.length).toBeLessThanOrEqual(match[1]!.length)
      }
    }
  })

  test('deduplicates repeated -webkit-mask and mask SVG data URLs with zero-drift path compaction', () => {
    const svg = `url("data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 56 56' width='56' height='56'%3E%3Cpath fill='currentColor' d='M28 51.906c13.055 0 23.906-10.828 23.906-23.906'/%3E%3C/svg%3E")`
    const input = `.btn{color:red}:where(.i-f7-bell-fill){display:inline-block;-webkit-mask:${svg} no-repeat;mask:${svg} no-repeat;-webkit-mask-size:100% 100%;mask-size:100% 100%;vertical-align:-.125em;background-color:currentColor;width:1em;height:1em}`
    const output = optimizeCssIcons(input)

    expect(output).toContain(':where(.i-f7-bell-fill){display:inline-block;-webkit-mask:var(--stx-icon) no-repeat center/contain;mask:var(--stx-icon) no-repeat center/contain;')
    expect(output).toContain(`d='M28 51.9c13.1 0 23.9-10.8 23.9-23.9'`)
    expect(output).not.toContain(`width='56' height='56'`)
    expect(output.startsWith('.btn{color:red}')).toBe(true)
    expect(output.length).toBeLessThan(input.length)

    // Bun's CSS minifier omits redundant `no-repeat` tokens inside mask rules.
    const minifiedInput = `.btn{color:red}:where(.i-f7-bell-fill){display:inline-block;-webkit-mask:${svg};mask:${svg};-webkit-mask-size:100% 100%;mask-size:100% 100%;vertical-align:-.125em;background-color:currentColor;width:1em;height:1em}`
    expect(optimizeCssIcons(minifiedInput)).toBe(output)

    // stx 0.2.1102+ emits pre-deduped `--stx-icon` rules in both Bun.build and minifyCssText declaration orders.
    const stxBundledInput = `.btn{color:red}:where(.i-f7-bell-fill){display:inline-block;--stx-icon:${svg};-webkit-mask:var(--stx-icon)no-repeat;mask:var(--stx-icon)no-repeat;-webkit-mask-size:100% 100%;mask-size:100% 100%;vertical-align:-.125em;background-color:currentColor;width:1em;height:1em}`
    expect(optimizeCssIcons(stxBundledInput)).toBe(output)

    const stxSharedInput = `.btn{color:red}:where(.i-f7-bell-fill){display:inline-block;width:1em;height:1em;background-color:currentColor;--stx-icon:${svg};-webkit-mask:var(--stx-icon) no-repeat;mask:var(--stx-icon) no-repeat;-webkit-mask-size:100% 100%;mask-size:100% 100%;vertical-align:-.125em}`
    expect(optimizeCssIcons(stxSharedInput)).toBe(output)
  })

  test('re-hashes optimized /_stx/style.<hash>.css filenames and updates HTML links to bust immutable caches', () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-css-hash-'))
    try {
      mkdirSync(join(dir, '_stx'), { recursive: true })
      const svg = `url("data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 56 56' width='56' height='56'%3E%3Cpath fill='currentColor' d='M28 51.906c13.055 0 23.906-10.828 23.906-23.906'/%3E%3C/svg%3E")`
      writeFileSync(
        join(dir, '_stx/style.83783b41439a86d5.css'),
        `:where(.i-f7-bell-fill){display:inline-block;-webkit-mask:${svg} no-repeat;mask:${svg} no-repeat;-webkit-mask-size:100% 100%;mask-size:100% 100%;vertical-align:-.125em;background-color:currentColor;width:1em;height:1em}`,
      )
      writeFileSync(join(dir, 'composer.html'), `<link rel="stylesheet" href="/_stx/style.83783b41439a86d5.css">`)

      expect(optimizeBuiltCssDirectory(dir)).toBe(1)
      const html = readFileSync(join(dir, 'composer.html'), 'utf8')
      expect(html).not.toContain('style.83783b41439a86d5.css')
      expect(html).toMatch(/href="\/_stx\/style\.[0-9a-f]{16}\.css"/)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
