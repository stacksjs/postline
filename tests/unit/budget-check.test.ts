import { expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

const script = join(import.meta.dir, '../../scripts/budget-check.ts')
const pages = ['composer', 'queue', 'timeline', 'analytics', 'campaigns', 'listening', 'inbox', 'activity', 'writing', 'settings', 'login', 'setup']

function checkBudget(tags: string): { code: number, output: string } {
  const directory = mkdtempSync(join(tmpdir(), 'postline-budget-'))
  try {
    writeFileSync(join(directory, 'runtime.js'), 'console.log("runtime")')
    for (const page of pages)
      writeFileSync(join(directory, page + '.html'), page === 'composer' ? `<html><head>${tags}</head></html>` : '<html></html>')
    const result = Bun.spawnSync([process.execPath, '--no-env-file', script, directory], { cwd: directory })
    return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() }
  }
  finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('accepts an external deferred STX runtime', () => {
  const result = checkBudget('<script data-stx-runtime src="/runtime.js" defer></script>')
  expect(result.code).toBe(0)
})

test('rejects a script absent from the built output', () => {
  const result = checkBudget('<script src="/absent.js"></script>')
  expect(result.code).toBe(1)
  expect(result.output).toContain('composer: script missing from the build (/absent.js)')
})

test('rejects a parser-blocking runtime, an async router, and an inline runtime', () => {
  const result = checkBudget([
    '<script data-stx-runtime src="/runtime.js"></script>',
    '<script data-stx-router src="/runtime.js" async defer></script>',
    '<script data-stx-runtime>console.log("inline")</script>',
  ].join(''))
  expect(result.code).toBe(1)
  expect(result.output).toContain('composer: STX runtime must be deferred')
  expect(result.output).toContain('composer: STX router must be deferred')
  expect(result.output).toContain('composer: STX runtime must load from a built script')
})

test('rejects remote responsive image candidates and responsive preloads', () => {
  const result = checkBudget([
    '<img src="/preview.webp" srcset="/small.webp 320w, https://images.example/large.webp 640w">',
    '<picture><source srcset=&#47;&#47;art.example/large.avif><img src="/preview.webp"></picture>',
    '<link rel="preload" as="image" imagesrcset="/first.webp, https://preload.example/second.webp 2x">',
  ].join(''))
  expect(result.code).toBe(1)
  expect(result.output).toContain('composer: loads from another origin (images.example)')
  expect(result.output).toContain('composer: loads from another origin (art.example)')
  expect(result.output).toContain('composer: loads from another origin (preload.example)')
})

test('accepts local responsive images, embedded images, and external navigation links', () => {
  const result = checkBudget([
    '<img src="/preview.webp" srcset="data:image/svg+xml,%3Csvg%3E,https://data.example 1x, /large.webp 2x">',
    '<picture><source srcset="/small,only.avif 320w, /large.avif 640w"><img src="/preview.webp"></picture>',
    '<link rel="preload" as="image" imagesrcset="/small.webp 320w, /large.webp 640w">',
    '<a href="https://docs.example">Read the documentation</a>',
  ].join(''))
  expect(result.code).toBe(0)
})

test('still rejects remote scripts, stylesheets, fonts, and fallback images', () => {
  const result = checkBudget([
    '<script src="https://scripts.example/runtime.js" defer></script>',
    '<link rel="stylesheet" href="//styles.example/app.css">',
    '<link rel="preload" as="font" href="https://fonts.example/type.woff2">',
    '<img src="https://fallback.example/image.webp">',
  ].join(''))
  expect(result.code).toBe(1)
  for (const host of ['scripts.example', 'styles.example', 'fonts.example', 'fallback.example'])
    expect(result.output).toContain(`composer: loads from another origin (${host})`)
})

test('rejects any app page whose initial HTML reaches 30,000 bytes', () => {
  const result = checkBudget(`<!-- ${'x'.repeat(30_000)} -->`)
  expect(result.code).toBe(1)
  expect(result.output).toContain('composer: HTML is')
  expect(result.output).toContain('must be smaller than 30,000 bytes')
})

test('rejects an STX runtime and router bundle reaching 60 KB gzipped', () => {
  const directory = mkdtempSync(join(tmpdir(), 'postline-budget-'))
  try {
    writeFileSync(join(directory, 'runtime.js'), `const runtime = "${randomBytes(45 * 1024).toString('base64')}"`)
    writeFileSync(join(directory, 'router.js'), `const router = "${randomBytes(20 * 1024).toString('base64')}"`)
    const tags = '<script data-stx-runtime src="/runtime.js" defer></script><script data-stx-router src="/router.js" defer></script>'
    for (const page of pages)
      writeFileSync(join(directory, page + '.html'), page === 'composer' ? `<html><head>${tags}</head></html>` : '<html></html>')
    const result = Bun.spawnSync([process.execPath, '--no-env-file', script, directory], { cwd: directory })
    const output = result.stdout.toString() + result.stderr.toString()
    expect(result.exitCode).toBe(1)
    expect(output).toContain('composer: STX runtime and router')
    expect(output).toContain('must be under 60 KB')
  }
  finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
