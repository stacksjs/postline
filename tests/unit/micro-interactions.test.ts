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
  test('compiled workspace CSS enforces the shared 150ms ease-in-out baseline, guarded press, and reduced-motion resets', () => {
    expect(generatedSheet).toContain('--duration: 150ms')
    expect(generatedSheet).toContain('--t-interactive:150ms ease-in-out')
    expect(generatedSheet).toContain('transition-property:color,background-color,border-color,opacity,box-shadow,text-decoration-color,transform,translate,scale,filter')
    expect(generatedSheet).toContain('transition-duration:150ms;transition-timing-function:ease-in-out')
    expect(generatedSheet).toContain('translate:0 .5px;scale:.985')
    expect(generatedSheet).toContain('.ws-seg-btn:hover:not(:disabled)')
    expect(generatedSheet).toContain('[data-queue-tab]:hover:not(:disabled)')
    expect(generatedSheet).toContain('html:not(.marketing) a.underline:hover, .prose a:hover, .wysiwyg-surface a:hover { opacity: 0.78')
    expect(generatedSheet).toContain(':focus-visible')
    expect(generatedSheet).toContain('@media (prefers-reduced-motion: reduce)')
    expect(generatedSheet).toContain('transform: none !important')
    // Light mode --hover must stay visually distinct from --bg (#fafafa) and --panel (#ffffff).
    expect(generatedSheet).toContain('--hover: #f0f0f3')
  })

  test('workspace shortcuts guard disabled hover and expose shared link shortcuts', () => {
    const shortcuts = cssConfig.shortcuts as Record<string, string>
    expect(shortcuts['link-underline']).toContain('hover:[text-decoration-color:currentColor]')
    expect(shortcuts['link-quiet']).toContain('hover:[opacity:0.85]')
    expect(shortcuts['link-fade']).toContain('hover:[opacity:0.85]')
    expect(shortcuts['workspace-toolbar-button']).toContain('disabled:cursor-not-allowed')
    expect(shortcuts['workspace-toolbar-ghost']).toContain('not-disabled:hover:bg-panel-3')
    expect(shortcuts['workspace-toolbar-primary']).toContain('not-disabled:hover:bg-accent-solid-hover')
    expect(shortcuts['workspace-toolbar-secondary']).toContain('not-disabled:hover:bg-surface-sunken-hover')
    expect(shortcuts['workspace-list-button']).toContain('hover:bg-panel-2')
    expect(shortcuts['workspace-command-button']).toContain('hover:bg-panel-2')
    expect(shortcuts['workspace-link-button']).toContain('hover:opacity-80')
    expect(shortcuts['workspace-mobile-link']).toContain('hover:bg-panel-2')
    expect(shortcuts['workspace-more-link']).toContain('hover:bg-panel-2')
  })

  test('marketing stylesheet applies token transitions, tactile pills, animated links, and reduced-motion guards', () => {
    expect(marketingCss).toContain('outline: 2px solid var(--focus-ring, var(--brand));')
    expect(marketingCss).toContain('html.marketing :where(button:disabled, [aria-disabled=\'true\'])')
    expect(marketingCss).toContain('html.marketing .rex-pill:active:not(:disabled, [aria-disabled=\'true\'])')
    expect(marketingCss).toContain('html.marketing .rex-pill--primary:hover:not(:disabled, [aria-disabled=\'true\'])')
    expect(marketingCss).toContain('html.marketing .rex-pill--secondary:hover:not(:disabled, [aria-disabled=\'true\'])')
    expect(marketingCss).toContain('html.marketing .rex-link:hover i')
    expect(marketingCss).toContain('text-decoration-color var(--t-interactive)')
    expect(marketingCss).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(marketingCss).toContain('@media (prefers-reduced-motion: reduce)')
  })

  test('channels and cleanup stylesheets standardize on 150ms ease-in-out with reduced-motion guardrails', () => {
    expect(channelsCss).toContain('var(--t-interactive, 150ms ease-in-out)')
    expect(channelsCss).toContain('transform 150ms ease-in-out')
    expect(channelsCss).not.toMatch(/\b150ms ease[,;\s]/)
    expect(channelsCss).not.toMatch(/\b100ms ease[,;\s]/)
    expect(channelsCss).toContain(':active:not(:disabled, [aria-disabled=\'true\'])')
    expect(channelsCss).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(channelsCss).toContain('@media (prefers-reduced-motion: reduce)')

    expect(cleanupCss).toContain('background-color 150ms ease-in-out')
    expect(cleanupCss).toContain('box-shadow 150ms ease-in-out')
    expect(cleanupCss).not.toMatch(/\b150ms ease[,;\s]/)
    expect(cleanupCss).toContain('@media (prefers-reduced-motion: reduce)')
  })

  test('marketing, blog, and auth templates stay free of em-dashes and en-dashes', () => {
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
      const markup = content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
      expect(markup, `${relPath} markup must not contain em-dashes or en-dashes`).not.toMatch(/[\u2013\u2014]/)
    }
  })
})
