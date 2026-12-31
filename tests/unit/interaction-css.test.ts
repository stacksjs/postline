import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import theme from '../../config/css'
import { INTERACTION_CSS, INTERACTION_SHORTCUTS } from '../../resources/data/interaction-css'

/**
 * The web interaction contract: how links and controls move between rest,
 * hover, press, and focus. scripts/validate-interactions.ts measures the live
 * pages in Chrome through ./buddy serve; this pins the rules that keep those
 * measurements passing.
 */
const flat = (css: string): string => css.replace(/\s+/g, ' ')
const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

const sheet = flat(read('config/css.ts'))
const marketing = flat(read('resources/assets/styles/marketing.css'))
const channels = flat(read('resources/components/channels.css'))
const preflights = ((theme as { preflights?: Array<{ getCSS: () => string }> }).preflights ?? []).map(entry => entry.getCSS())
const shortcuts = (theme as { shortcuts?: Record<string, string> }).shortcuts ?? {}
const ND = ':not(:disabled, [aria-disabled=\'true\'])'

describe('the interaction baseline', () => {
  it('is registered right after TOKENS and MOTION, ahead of every sheet that refines it', () => {
    expect(preflights.indexOf(INTERACTION_CSS)).toBe(2)
  })

  it('declares one 150ms ease-in-out token on html and eases paint, never layout', () => {
    const css = flat(INTERACTION_CSS)
    expect(css).toContain('html{--t-interactive:150ms ease-in-out}')
    expect(css).toContain('transition-duration:150ms;transition-timing-function:ease-in-out')
    expect(css).not.toMatch(/transition-property:[^;]*\b(width|height)\b/)
  })

  it('guards disabled controls and keeps movement strictly under prefers-reduced-motion: no-preference', () => {
    const css = flat(INTERACTION_CSS)
    expect(css).toContain(':is(:disabled,[aria-disabled="true"]){cursor:not-allowed}')
    expect(css).toContain('translate:none!important;scale:none!important;filter:none!important')
    expect(css).toContain('@media (prefers-reduced-motion:no-preference)')
    expect(css).toContain('translate:2px 0')
    expect(css).toContain('translate:0 .5px;scale:.985')
    expect(css).toContain('@media (prefers-reduced-motion:reduce)')
  })

  it('registers all link shortcuts in config/css.ts', () => {
    for (const name of Object.keys(INTERACTION_SHORTCUTS))
      expect(shortcuts[name]).toBe(INTERACTION_SHORTCUTS[name])
  })
})

describe('the marketing pills, links, and focus surfaces', () => {
  it('uses --focus-ring everywhere and sets white focus rings plus solid fallbacks on dark and vermilion surfaces', () => {
    expect(marketing).toContain('outline: 2px solid var(--focus-ring, var(--brand)); outline-offset: 2px;')
    expect(marketing).toContain('html.marketing .hero-backdrop { --focus-ring: #ffffff; border: 0; color: #f4f4f5; background-color: #b32c12;')
    expect(marketing).toContain('html.marketing .hero-phone-card { --focus-ring: #ffffff;')
    expect(marketing).toContain('html.marketing .bento-cell--gradient { background-color: #9f250f;')
    expect(marketing).toContain('html.marketing .ship-card { --focus-ring: #ffffff; position: relative;')
    expect(marketing).toContain('html.marketing .dx-card { --focus-ring: #ffffff;')
    expect(marketing).toContain('html.marketing .home-code { --focus-ring: #ffffff;')
  })

  it('lifts, presses, and nudges pills and arrows with translate/scale only when motion is welcome', () => {
    expect(marketing).toContain(`html.marketing .rex-pill--primary:hover${ND}`)
    expect(marketing).toContain(`html.marketing .rex-pill--secondary:hover${ND}`)
    expect(marketing).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(marketing).toContain('translate: 0 -1px;')
    expect(marketing).toContain('translate: 0 0; scale: 0.985;')
    expect(marketing).toContain(`html.marketing .rex-pill--primary:hover${ND} .rex-pill-disc { translate: 2px 0; scale: 1.04; }`)
    expect(marketing).toContain('html.marketing .rex-link:hover i,')
    expect(marketing).toContain('translate: 3px 0;')
  })

  it('keeps paint fades active under prefers-reduced-motion: reduce while stopping animations', () => {
    const reduce = marketing.slice(marketing.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduce).toContain('animation: none !important;')
    expect(reduce).toContain('html.marketing .faq-item summary i { transition: color var(--t-interactive, 150ms ease-in-out); }')
    expect(reduce).not.toContain('html.marketing .rex-pill,')
  })

  it('wires link shortcuts and motion-safe hover/press onto marketing chrome', () => {
    expect(read('resources/components/Marketing/SiteFooter.stx')).toContain('link-fade')
    expect(read('resources/components/Marketing/Waitlist.stx')).toContain('link-underline')
    expect(read('resources/components/Marketing/MarketingAction.stx')).toContain('not-disabled:hover:bg-accent-hover')
    expect(read('resources/components/Marketing/MarketingAction.stx')).toContain('motion-safe:not-disabled:hover:[translate:0_-1px]')
    expect(read('resources/components/Marketing/SiteHeader.stx')).toContain('motion-safe:hover:[translate:0_-1px]')
    expect(read('resources/layouts/marketing.stx')).toContain('skip-link')
  })
})

describe('the signed-in workspace and auth controls', () => {
  it('guards every workspace toolbar variant so disabled buttons never shift on hover', () => {
    expect(shortcuts['workspace-toolbar-button']).toContain('disabled:cursor-not-allowed')
    expect(shortcuts['workspace-toolbar-button']).not.toContain('disabled:pointer-events-none')
    expect(shortcuts['workspace-toolbar-ghost']).toContain('not-disabled:hover:bg-panel-3')
    expect(shortcuts['workspace-toolbar-primary']).toContain('not-disabled:hover:bg-accent-solid-hover')
    expect(shortcuts['workspace-toolbar-primary']).toContain('not-disabled:hover:shadow-lg')
    expect(shortcuts['workspace-toolbar-secondary']).toContain('not-disabled:hover:bg-surface-sunken-hover')
    expect(shortcuts['workspace-toolbar-outline']).toContain('not-disabled:hover:bg-accent-soft')
    expect(shortcuts['workspace-toolbar-danger']).toContain('not-disabled:hover:bg-danger-solid-hover')
  })

  it('keeps dark rail fallback, collapsible summaries, composer badges, and Settings/SegmentedControl bridges in sync', () => {
    expect(sheet).toContain('linear-gradient(150deg, var(--postline-frame-top), var(--postline-frame-middle) 58%, var(--postline-frame)) var(--postline-frame);')
    expect(sheet).toContain('[data-postline-sidebar] a:focus-visible { outline-color: var(--postline-rail-ink); outline-offset: -2px; }')
    expect(sheet).toContain('.ws-prof:hover, .ws-fold > summary:hover, .ws-fold-btn:hover { background: var(--panel-2); }')
    expect(sheet).toContain('a.ws-c-conn:hover { opacity: 0.8; }')
    expect(sheet).toContain('.ws-c-trig { width: 2.25rem; height: 2.25rem; list-style: none; border-radius: 0 10px 10px 0; background: var(--accent); }')
    expect(sheet).toContain('[data-stx-segmented-control] button[aria-pressed="false"]:not(:disabled):hover')
    expect(sheet).toContain('.stx-settings-item:not([aria-selected="true"]), .stx-mac-switch { transition: background-color var(--t-interactive), filter var(--t-interactive) !important; }')
    expect(sheet).toContain('.stx-mac-switch:not(:disabled):hover { filter: brightness(0.92); }')
  })

  it('keeps composer split button, listening links, skip link, and channel buttons free of hover/focus regressions', () => {
    expect(read('resources/views/composer.stx')).toContain('<div class="inline-flex ml-auto sm:ml-0 text-on-accent rounded-xl">')
    expect(read('resources/views/listening.stx')).toContain('hover:bg-panel-2')
    expect(read('resources/components/WorkspaceSkipLink.stx')).toContain('hover:bg-accent-hover')
    expect(read('resources/components/WorkspaceSkipLink.stx')).toContain('skip-link')
    expect(read('resources/components/TrackedLinks.stx')).toContain('hover:opacity-80')
    expect(channels).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(channels).toContain('translate: 0 0.5px; scale: 0.985;')
  })
})
