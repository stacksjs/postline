import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '../..')

function readText(relativePath: string): string {
  return readFileSync(join(root, relativePath), 'utf8')
}

function readBytes(relativePath: string): Uint8Array {
  return new Uint8Array(readFileSync(join(root, relativePath)))
}

describe('Postline web favicons and app icon parity', () => {
  test('every web SVG favicon and logo carries the Postline mark instead of starter Stacks branding', () => {
    const canonical = readText('public/favicon.svg')
    expect(canonical).toContain('fill="#0a0a0b"')
    expect(canonical).toContain('fill="#fafafa"')
    expect(canonical).toContain('fill="#f0441e"')

    const syncedSvgs = [
      'public/images/logos/favicon.svg',
      'public/images/logos/favicon-dark.svg',
      'public/images/logos/logo.svg',
      'public/images/logos/logo-dark.svg',
      'public/images/logos/logo-mini.svg',
      'public/images/logos/logo-transparent.svg',
    ]
    for (const file of syncedSvgs) {
      const content = readText(file)
      expect(content).toBe(canonical)
      expect(content).not.toContain('#0A0ABC')
    }
  })

  test('public/favicon.ico is a valid 16x16 and 32x32 PNG-in-ICO container', () => {
    const bytes = readBytes('public/favicon.ico')
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    expect(view.getUint16(0, true)).toBe(0)
    expect(view.getUint16(2, true)).toBe(1)
    expect(view.getUint16(4, true)).toBe(2)

    const sizes = [bytes[6], bytes[6 + 16]]
    expect(sizes).toEqual([16, 32])

    for (let i = 0; i < 2; i++) {
      const entryOffset = 6 + i * 16
      const imageLength = view.getUint32(entryOffset + 8, true)
      const imageOffset = view.getUint32(entryOffset + 12, true)
      expect(imageLength).toBeGreaterThan(100)
      expect(Array.from(bytes.subarray(imageOffset, imageOffset + 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    }
  })

  test('PNG app icon, touch icons, and web logo PNGs exist with valid PNG headers', () => {
    const pngFiles = [
      'resources/assets/images/app-icon.png',
      'public/images/postline-icon-180.png',
      'public/images/postline-icon-512.png',
      'public/images/logos/logo.png',
      'public/images/logos/logo-white.png',
    ]
    for (const file of pngFiles) {
      const bytes = readBytes(file)
      expect(Array.from(bytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    }
  })

  test('every Postline HTML layout links the SVG favicon, ICO fallback, and Apple touch icon', () => {
    const layouts = [
      'resources/layouts/app.stx',
      'resources/layouts/blog.stx',
      'resources/layouts/default.stx',
      'resources/layouts/marketing.stx',
      'resources/layouts/settings.stx',
    ]
    for (const layout of layouts) {
      const content = readText(layout)
      expect(content).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml">')
      expect(content).toContain('<link rel="icon" href="/favicon.ico" sizes="32x32">')
      expect(content).toContain('<link rel="apple-touch-icon" href="/images/postline-icon-180.png">')
    }
  })
})
