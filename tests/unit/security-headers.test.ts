import { describe, expect, test } from 'bun:test'
import { applyViewSecurityHeaders, resolveViewSecurityRules } from '@stacksjs/server'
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
})
