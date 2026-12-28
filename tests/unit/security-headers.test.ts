import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { describe, expect, test } from 'bun:test'
import { appPath } from '@stacksjs/path'
import {
  applyViewSecurityHeaders,
  findShadowedSecurityDefaults,
  frameworkDefaultsDir,
  resolveViewSecurityRules,
} from '@stacksjs/server'
import agent from '../../app/Desktop/Agent'
import AuthMiddleware from '../../app/Middleware/Auth'
import serverConfig from '../../config/server'

describe('page security headers', () => {
  test('mints a unique CSP nonce per HTML response and enforces frame and form boundaries', async () => {
    const rules = resolveViewSecurityRules(serverConfig.security, 'https://postline.theopentimes.org')
    const makeHtml = () => new Response(
      '<!doctype html><html><head><script data-stx-csp-script>window.__stx=1</script></head><body>ok</body></html>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    )

    const req = new Request('https://postline.theopentimes.org/login')
    const first = applyViewSecurityHeaders(req, makeHtml(), rules) ?? makeHtml()
    const second = applyViewSecurityHeaders(req, makeHtml(), rules) ?? makeHtml()

    const firstPolicy = first.headers.get('content-security-policy') || ''
    const secondPolicy = second.headers.get('content-security-policy') || ''
    const firstNonce = /'nonce-([^']+)'/.exec(firstPolicy)?.[1]
    const secondNonce = /'nonce-([^']+)'/.exec(secondPolicy)?.[1]

    expect(firstNonce).toBeTruthy()
    expect(secondNonce).toBeTruthy()
    expect(firstNonce).not.toBe(secondNonce)
    expect(firstPolicy).not.toContain('unsafe-eval')
    expect(firstPolicy).toContain("frame-ancestors 'self'")
    expect(firstPolicy).toContain("form-action 'self'")
    expect(firstPolicy).toContain("media-src 'self' blob:")
    expect(first.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups')
    expect(first.headers.get('x-content-type-options')).toBe('nosniff')
    expect(first.headers.get('permissions-policy')).toBeTruthy()

    const html = await first.text()
    expect(html).toContain(`nonce="${firstNonce}"`)
  })

  test('app/ security overrides stay reviewed against framework defaults', () => {
    const defaultsDir = frameworkDefaultsDir('app')
    expect(defaultsDir).toBeTruthy()
    expect(findShadowedSecurityDefaults(appPath(), defaultsDir!)).toEqual([])
  })

  test('Auth middleware rejects malformed Bearer headers instead of falling back to desktop agent bypass', async () => {
    const previous = process.env.POSTLINE_DESKTOP_AGENT
    process.env.POSTLINE_DESKTOP_AGENT = '1'
    try {
      const malformed = new Request('http://127.0.0.1/api/postline/queue', {
        headers: { Authorization: 'bearer   ' },
      })
      await expect(AuthMiddleware.handle(malformed as never)).rejects.toThrow('Unauthorized. Invalid bearer token.')
    }
    finally {
      if (previous === undefined) delete process.env.POSTLINE_DESKTOP_AGENT
      else process.env.POSTLINE_DESKTOP_AGENT = previous
    }
  })

  test('Desktop agent enforces directory containment and nosniff on /assets/scripts/*', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-agent-sec-'))
    const outside = join(dir, 'outside.js')
    const webRoot = join(dir, 'web')
    mkdirSync(join(webRoot, 'assets', 'scripts'), { recursive: true })
    writeFileSync(outside, 'secret()')
    writeFileSync(join(webRoot, 'assets', 'scripts', 'ok.js'), 'console.log("ok")')
    writeFileSync(join(webRoot, 'web-manifest.json'), JSON.stringify({
      '/assets/scripts/ok.js': 'assets/scripts/ok.js',
      '/assets/scripts/escape.js': '../outside.js',
    }))

    const previous = process.env.POSTLINE_WEB_ROOT
    process.env.POSTLINE_WEB_ROOT = webRoot
    try {
      const ok = await agent.fetch(new Request('http://127.0.0.1/assets/scripts/ok.js'))
      expect(ok?.status).toBe(200)
      expect(ok?.headers.get('x-content-type-options')).toBe('nosniff')
      expect(ok?.headers.get('cache-control')).toBe('no-store')
      expect(await ok?.text()).toBe('console.log("ok")')

      const escaped = await agent.fetch(new Request('http://127.0.0.1/assets/scripts/escape.js'))
      expect(escaped).toBeUndefined()
    }
    finally {
      if (previous === undefined) delete process.env.POSTLINE_WEB_ROOT
      else process.env.POSTLINE_WEB_ROOT = previous
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
