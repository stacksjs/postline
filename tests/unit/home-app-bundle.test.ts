import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bundleForHomeApp,
  crc32,
  HOME_APP_ASSETS,
  HOME_APP_TAG,
  HOME_APP_VERSION,
  patchPeSubsystemGui,
  renderHomeAppWebviewEntry,
  resolveHomeAppRuntime,
  sha256File,
  stageDesktopWebAssets,
  writeStandaloneHomeApp,
} from '../../scripts/home-app-bundle'

function makeSyntheticPe(subsystem = 3): Buffer {
  const peOff = 0x80
  const buf = Buffer.alloc(peOff + 24 + 96)
  buf[0] = 0x4D // M
  buf[1] = 0x5A // Z
  buf.writeUInt32LE(peOff, 0x3C)
  buf[peOff] = 0x50 // P
  buf[peOff + 1] = 0x45 // E
  const optOff = peOff + 24
  buf.writeUInt16LE(0x20B, optOff) // PE32+
  buf.writeUInt32LE(0x12345678, optOff + 64) // CheckSum
  buf.writeUInt16LE(subsystem, optOff + 68) // Subsystem
  return buf
}

describe('home-app desktop bundler', () => {
  test('pins all three platform assets to SHA-256 digests under the release tag', () => {
    expect(HOME_APP_TAG).toBe(`home-app-v${HOME_APP_VERSION}`)
    for (const target of ['darwin-arm64', 'linux-x64', 'windows-x64'] as const) {
      const asset = HOME_APP_ASSETS[target]
      expect(asset.url).toBe(`https://github.com/home-lang/home/releases/download/${HOME_APP_TAG}/${asset.filename}`)
      expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/)
    }
  })

  test('crc32 matches the standard IEEE 802.3 check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xCBF43926)
  })

  test('patchPeSubsystemGui switches Console PE32+ to Windows GUI and clears checksum', () => {
    const pe = makeSyntheticPe(3)
    expect(patchPeSubsystemGui(pe)).toBe(true)
    const optOff = 0x80 + 24
    expect(pe.readUInt16LE(optOff + 68)).toBe(2)
    expect(pe.readUInt32LE(optOff + 64)).toBe(0)
    expect(patchPeSubsystemGui(Buffer.from('not a pe'))).toBe(false)
  })

  test('writeStandaloneHomeApp writes HOMEAPP1 trailer and strips prior trailers on re-pack', () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-home-app-pack-'))
    try {
      const runtime = join(dir, 'home-app.exe')
      const out1 = join(dir, 'app1.exe')
      const out2 = join(dir, 'app2.exe')
      const pe = makeSyntheticPe(3)
      writeFileSync(runtime, pe)

      writeStandaloneHomeApp(runtime, 'console.log("one")', out1, { windowsGui: true })
      const bytes1 = readFileSync(out1)
      expect(bytes1.subarray(bytes1.length - 8).toString('ascii')).toBe('HOMEAPP1')
      expect(Number(bytes1.readBigUInt64LE(bytes1.length - 20))).toBe(Buffer.byteLength('console.log("one")'))
      expect(bytes1.readUInt32LE(bytes1.length - 12)).toBe(crc32(Buffer.from('console.log("one")')))
      expect(bytes1.readUInt16LE(0x80 + 24 + 68)).toBe(2)

      // Re-packing from an already-compiled binary strips the first payload cleanly.
      writeStandaloneHomeApp(out1, 'console.log("two")', out2)
      const bytes2 = readFileSync(out2)
      expect(bytes2.length).toBe(pe.length + Buffer.byteLength('console.log("two")') + 20)
      expect(bytes2.subarray(pe.length, bytes2.length - 20).toString('utf8')).toBe('console.log("two")')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('stageDesktopWebAssets preserves compiled script extensions and rejects path traversal', () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-web-stage-'))
    try {
      const src = join(dir, 'src')
      const dst = join(dir, 'web')
      mkdirSync(src, { recursive: true })
      writeFileSync(join(src, 'composer.html'), '<h1>Composer</h1>')
      writeFileSync(join(src, 'composer.ts.js'), 'console.log("ok")')
      writeFileSync(join(src, 'postline-workspace-language.txt'), 'en')

      const result = stageDesktopWebAssets({
        '/composer.html': join(src, 'composer.html'),
        '/assets/scripts/composer.ts': join(src, 'composer.ts.js'),
        '/postline-workspace-language.txt': join(src, 'postline-workspace-language.txt'),
      }, dst)

      expect(result.count).toBe(3)
      expect(existsSync(join(dst, 'composer.html'))).toBe(true)
      expect(existsSync(join(dst, 'assets/scripts/composer.ts.js'))).toBe(true)
      const manifest = JSON.parse(readFileSync(result.manifestPath, 'utf8')) as Record<string, string>
      expect(manifest['/composer.html']).toBe('composer.html')
      expect(manifest['/assets/scripts/composer.ts']).toBe('assets/scripts/composer.ts.js')
      expect(manifest['/postline-workspace-language.txt']).toBe('postline-workspace-language.txt')

      expect(() => stageDesktopWebAssets({ '/../escape.html': join(src, 'composer.html') }, dst)).toThrow('unsafe desktop web asset path')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('renderHomeAppWebviewEntry wires staged web-manifest.json resolution', () => {
    const entry = renderHomeAppWebviewEntry({
      manifest: {
        appName: 'Postline',
        appId: 'org.stacksjs.postline',
        version: '0.3.0',
        runtime: 'beside',
        window: { title: 'Postline', width: 1400, height: 900 },
      },
    })
    expect(entry).toContain('web-manifest.json')
    expect(entry).toContain('POSTLINE_WEB_ROOT')
    expect(entry).toContain('views: __loadStagedWebViews()')
  })

  test('resolveHomeAppRuntime honors local env overrides and sha256 verification', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-runtime-resolve-'))
    const prev = process.env.HOME_APP_RUNTIME_DARWIN_ARM64
    try {
      const bin = join(dir, 'fake-home-app')
      writeFileSync(bin, 'fake-runtime-bytes')
      process.env.HOME_APP_RUNTIME_DARWIN_ARM64 = bin

      expect(await resolveHomeAppRuntime('darwin-arm64')).toBe(bin)
      expect(sha256File(bin)).toMatch(/^[a-f0-9]{64}$/)
      await expect(resolveHomeAppRuntime('darwin-arm64', { verifyEnvHash: true })).rejects.toThrow('SHA-256 mismatch')
    }
    finally {
      if (prev === undefined) delete process.env.HOME_APP_RUNTIME_DARWIN_ARM64
      else process.env.HOME_APP_RUNTIME_DARWIN_ARM64 = prev
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('bundleForHomeApp shims hash-wasm via node:crypto and bunfig via defaultConfig', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-bundle-shims-'))
    try {
      const entry = join(dir, 'entry.ts')
      writeFileSync(entry, [
        'import { md5, sha256 } from "hash-wasm"',
        'import { loadConfig } from "bunfig"',
        'import * as hl from "ts-syntax-highlighter"',
        'const m = await md5("abc")',
        'const s = await sha256("abc")',
        'const c = await loadConfig({ name: "auth", defaultConfig: { ok: true } })',
        'globalThis.__shimTestResult = { m, s, c, hasHl: Boolean(hl) }',
      ].join('\n'))

      const bundled = await bundleForHomeApp(entry, join(dir, 'app'), { minify: true })
      expect(bundled).not.toContain('WASM')
      expect(bundled).not.toContain('github-light')
      expect(bundled.length).toBeLessThan(12_000)

      // Execute the bundled output with a minimal __zigjs_require bridge.
      const prevRequire = (globalThis as Record<string, unknown>).__zigjs_require
      ;(globalThis as Record<string, unknown>).__zigjs_require = (id: string) => require(id)
      try {
        // eslint-disable-next-line no-new-func
        await new Function(bundled)()
        // Wait a microtask turn for the top-level async IIFE in the bundle to resolve.
        await new Promise(resolve => setTimeout(resolve, 20))
        const result = (globalThis as Record<string, unknown>).__shimTestResult as { m: string, s: string, c: { ok: boolean }, hasHl: boolean }
        expect(result.m).toBe('900150983cd24fb0d6963f7d28e17f72')
        expect(result.s).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
        expect(result.c).toEqual({ ok: true })
        expect(result.hasHl).toBe(true)
      }
      finally {
        delete (globalThis as Record<string, unknown>).__shimTestResult
        if (prevRequire === undefined) delete (globalThis as Record<string, unknown>).__zigjs_require
        else (globalThis as Record<string, unknown>).__zigjs_require = prevRequire
      }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('bundleForHomeApp preserves named ESM imports from pruned packages and keeps @stacksjs/ts-validation real', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-bundle-pruned-esm-'))
    try {
      const validationEntry = Bun.resolveSync('@stacksjs/validation', process.cwd())
      const entry = join(dir, 'entry.ts')
      writeFileSync(entry, [
        'import { compile } from "@stacksjs/stx"',
        `import { schema } from ${JSON.stringify(validationEntry)}`,
        'const wrapped = new Proxy(compile, { get(target, prop, receiver) { return Reflect.get(target, prop, receiver) } })',
        'const requiredUuid = schema.string().required()',
        'globalThis.__prunedEsmResult = {',
        '  prunedType: typeof compile,',
        '  prunedCallType: typeof wrapped.render(),',
        '  validationOk: requiredUuid.validate("abc").valid,',
        '  validationMissing: requiredUuid.validate("").valid,',
        '}',
      ].join('\n'))

      const bundled = await bundleForHomeApp(entry, join(dir, 'app'), { minify: true })
      const prevRequire = (globalThis as Record<string, unknown>).__zigjs_require
      ;(globalThis as Record<string, unknown>).__zigjs_require = (id: string) => require(id)
      try {
        // eslint-disable-next-line no-new-func
        await new Function(bundled)()
        await new Promise(resolve => setTimeout(resolve, 20))
        const result = (globalThis as Record<string, unknown>).__prunedEsmResult as Record<string, unknown>
        expect(result).toEqual({
          prunedType: 'function',
          prunedCallType: 'object',
          validationOk: true,
          validationMissing: false,
        })
      }
      finally {
        delete (globalThis as Record<string, unknown>).__prunedEsmResult
        if (prevRequire === undefined) delete (globalThis as Record<string, unknown>).__zigjs_require
        else (globalThis as Record<string, unknown>).__zigjs_require = prevRequire
      }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('bundleForHomeApp supplies brotli stubs when runtime node:zlib omits them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-bundle-zlib-'))
    try {
      const entry = join(dir, 'entry.ts')
      writeFileSync(entry, [
        'import { promisify } from "node:util"',
        'import { brotliCompress, brotliDecompress, constants, gzip } from "node:zlib"',
        'const compressAsync = promisify(brotliCompress)',
        'const decompressAsync = promisify(brotliDecompress)',
        'globalThis.__zlibShimResult = {',
        '  hasCompress: typeof compressAsync === "function",',
        '  hasDecompress: typeof decompressAsync === "function",',
        '  hasGzip: typeof gzip === "function",',
        '  quality: constants.BROTLI_PARAM_QUALITY,',
        '}',
      ].join('\n'))

      const bundled = await bundleForHomeApp(entry, join(dir, 'app'), { minify: true })
      const prevRequire = (globalThis as Record<string, unknown>).__zigjs_require
      ;(globalThis as Record<string, unknown>).__zigjs_require = (id: string) => {
        if (id === 'node:zlib') return { gzip: () => {}, constants: {} }
        return require(id)
      }
      try {
        // eslint-disable-next-line no-new-func
        await new Function(bundled)()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect((globalThis as Record<string, unknown>).__zlibShimResult).toEqual({
          hasCompress: true,
          hasDecompress: true,
          hasGzip: true,
          quality: 1,
        })
      }
      finally {
        delete (globalThis as Record<string, unknown>).__zlibShimResult
        if (prevRequire === undefined) delete (globalThis as Record<string, unknown>).__zigjs_require
        else (globalThis as Record<string, unknown>).__zigjs_require = prevRequire
      }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('bundleForHomeApp polyfills process.getBuiltinModule when absent from runtime', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-bundle-builtin-mod-'))
    try {
      const entry = join(dir, 'entry.ts')
      writeFileSync(entry, [
        'import proc from "node:process"',
        'const cryptoMod = proc.getBuiltinModule("node:crypto")',
        'globalThis.__builtinModResult = { hasTimingSafeEqual: typeof cryptoMod?.timingSafeEqual === "function" }',
      ].join('\n'))

      const bundled = await bundleForHomeApp(entry, join(dir, 'app'), { minify: true })
      const fakeProc: Record<string, unknown> = {}
      const prevRequire = (globalThis as Record<string, unknown>).__zigjs_require
      ;(globalThis as Record<string, unknown>).__zigjs_require = (id: string) => {
        if (id === 'node:process') return fakeProc
        return require(id)
      }
      try {
        // eslint-disable-next-line no-new-func
        await new Function(bundled)()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect((globalThis as Record<string, unknown>).__builtinModResult).toEqual({ hasTimingSafeEqual: true })
        expect(typeof fakeProc.getBuiltinModule).toBe('function')
      }
      finally {
        delete (globalThis as Record<string, unknown>).__builtinModResult
        if (prevRequire === undefined) delete (globalThis as Record<string, unknown>).__zigjs_require
        else (globalThis as Record<string, unknown>).__zigjs_require = prevRequire
      }
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
