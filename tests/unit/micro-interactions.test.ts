import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CSSGenerator, defaultConfig } from '@stacksjs/ts-css/engine'
import cssConfig from '../../config/css'

const root = join(import.meta.dir, '../..')
const marketingCss = readFileSync(join(root, 'resources/assets/styles/marketing.css'), 'utf8')
const channelsCss = readFileSync(join(root, 'resources/components/channels.css'), 'utf8')
const cleanupCss = readFileSync(join(root, 'resources/components/cleanup.css'), 'utf8')

const generatedSheet = (() => {
  const gen = new CSSGenerator({
    ...defaultConfig,
    ...cssConfig,
    theme: { ...defaultConfig.theme, ...cssConfig.theme },
  } as never)
  return gen.toCSS(true, false).replace(/\s+/g, ' ')
})()

describe('150ms ease-in-out web micro-interaction contracts', () => {
  test('compiled workspace CSS enforces 150ms ease-in-out transitions, guarded :active press, and reduced-motion resets', () => {
    expect(generatedSheet).toContain('--duration: 150ms')
    expect(generatedSheet).toContain('html:not(.marketing) :where(a, button, summary, [role="tab"], [role="button"], label:has(> input[type="file"].sr-only))')
    expect(generatedSheet).toContain('transition-property: color, background-color, border-color, opacity, box-shadow, transform')
    expect(generatedSheet).toContain('transition-duration: var(--duration)')
    expect(generatedSheet).toContain('transition-timing-function: ease-in-out')
    expect(generatedSheet).toContain(':active:not(:disabled):not([aria-disabled="true"]) { transform: translateY(0.5px) scale(0.985)')
    expect(generatedSheet).toContain('.ws-seg-btn:hover:not(:disabled)')
    expect(generatedSheet).toContain('[data-queue-tab]:hover:not(:disabled)')
    expect(generatedSheet).toContain('.prose a:hover, .wysiwyg-surface a:hover { opacity: 0.78')
    expect(generatedSheet).toContain(':focus-visible')
    expect(generatedSheet).toContain('@media (prefers-reduced-motion: reduce)')
    expect(generatedSheet).toContain('transform: none !important')
    // Light mode --hover must stay visually distinct from --bg (#fafafa) and --panel (#ffffff).
    expect(generatedSheet).toContain('--hover: #f0f0f3')
  })

  test('workspace shortcuts declare duration-150 ease-in-out and visible light/dark ghost hover', () => {
    const shortcuts = cssConfig.shortcuts as Record<string, string>
    expect(shortcuts['workspace-toolbar-button']).toContain('duration-150 ease-in-out')
    expect(shortcuts['workspace-toolbar-button']).toContain('disabled:pointer-events-none')
    expect(shortcuts['workspace-toolbar-ghost']).toContain('hover:bg-panel-3')
    expect(shortcuts['workspace-list-button']).toContain('duration-150 ease-in-out')
    expect(shortcuts['workspace-command-button']).toContain('duration-150 ease-in-out')
    expect(shortcuts['workspace-link-button']).toContain('duration-150 ease-in-out')
    expect(shortcuts['workspace-channel-button']).toContain('duration-150 ease-in-out')
    expect(shortcuts['workspace-sidebar-link']).toContain('duration-150 ease-in-out')
    expect(shortcuts['workspace-mobile-link']).toContain('duration-150 ease-in-out')
    expect(shortcuts['workspace-more-link']).toContain('duration-150 ease-in-out')
  })

  test('marketing stylesheet applies 150ms ease-in-out transitions, tactile pills, animated links, and reduced-motion guards', () => {
    expect(marketingCss).toContain('html.marketing :where(a, button, summary, label[for]) {')
    expect(marketingCss).toContain('color 150ms ease-in-out, background-color 150ms ease-in-out')
    expect(marketingCss).toContain('html.marketing :where(button:disabled, [aria-disabled=\'true\'])')
    expect(marketingCss).toContain('html.marketing .rex-pill:active:not(:disabled)')
    expect(marketingCss).toContain('html.marketing .rex-pill--primary:hover:not(:disabled)')
    expect(marketingCss).toContain('html.marketing .rex-pill--secondary:hover:not(:disabled)')
    expect(marketingCss).toContain('html.marketing .rex-link:hover i')
    expect(marketingCss).toContain('text-decoration-color 150ms ease-in-out')
    expect(marketingCss).toContain('@media (prefers-reduced-motion: reduce)')
    expect(marketingCss).toContain('transition: none !important')
  })

  test('channels and cleanup stylesheets standardize on 150ms ease-in-out with reduced-motion guardrails', () => {
    expect(channelsCss).toContain('background 150ms ease-in-out, box-shadow 150ms ease-in-out')
    expect(channelsCss).toContain('transform 150ms ease-in-out')
    expect(channelsCss).not.toMatch(/\b150ms ease[,;\s]/)
    expect(channelsCss).not.toMatch(/\b100ms ease[,;\s]/)
    expect(channelsCss).toContain(':active:not(:disabled)')
    expect(channelsCss).toContain('@media (prefers-reduced-motion: reduce)')

    expect(cleanupCss).toContain('background-color 150ms ease-in-out')
    expect(cleanupCss).toContain('box-shadow 150ms ease-in-out')
    expect(cleanupCss).not.toMatch(/\b150ms ease[,;\s]/)
    expect(cleanupCss).toContain('@media (prefers-reduced-motion: reduce)')
  })

  test('marketing, blog, and auth templates wire duration-150 ease-in-out without em-dashes or en-dashes', () => {
    const templatePaths = [
      'resources/components/Marketing/SiteHeader.stx',
      'resources/components/Marketing/SiteFooter.stx',
      'resources/components/Marketing/MarketingAction.stx',
      'resources/components/Marketing/LegalPage.stx',
      'resources/components/Marketing/Waitlist.stx',
      'resources/views/download.stx',
      'resources/views/changelog.stx',
      'resources/views/roadmap.stx',
      'resources/views/login.stx',
      'resources/views/setup.stx',
      'resources/views/404.stx',
      'resources/views/blog.stx',
      'resources/views/blog/[slug].stx',
    ]

    for (const relPath of templatePaths) {
      const content = readFileSync(join(root, relPath), 'utf8')
      expect(content, `${relPath} should specify duration-150 ease-in-out`).toContain('duration-150 ease-in-out')
      // Guard user-visible template markup (excluding client script comments) against dashes.
      const markup = content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
      expect(markup, `${relPath} markup must not contain em-dashes or en-dashes`).not.toMatch(/[\u2013\u2014]/)
    }
  })
})
