/**
 * Regression contract for the Rex-style Postline marketing home page:
 * server-side CLI and diff syntax highlighting, synchronized hero/workflow
 * scenes, reduced-motion guardrails, scroll-nav observer safety, zero
 * em-dash / en-dash copy, and zero `.slug` template reads.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { escapeHtml, highlight, highlightCli, highlightDiff } from '../../resources/data/highlight'
import {
  codeExampleTabs,
  corePillars,
  dxPrimitives,
  heroScene,
  homeFaqs,
  homeStats,
  longTailCapabilities,
  ownershipGuarantees,
  supportedNetworks,
  targetModes,
  workflowHighlights,
} from '../../resources/data/home'
import { themeBootScript } from '../../resources/data/theme'

const root = join(import.meta.dir, '../..')
const homeTemplate = readFileSync(join(root, 'resources/views/index.stx'), 'utf8')
const marketingLayout = readFileSync(join(root, 'resources/layouts/marketing.stx'), 'utf8')
const marketingCss = readFileSync(join(root, 'resources/assets/styles/marketing.css'), 'utf8')

describe('CLI, TypeScript, and diff syntax highlighting', () => {
  test('highlightCli escapes HTML and wraps binaries, subcommands, flags, and operators', () => {
    const html = highlightCli('./buddy schedule:run --once && bun run postline -- publish "Hello"')

    expect(html).toContain('<span class="tok-cmd">./buddy</span>')
    expect(html).toContain('<span class="tok-fn">schedule:run</span>')
    expect(html).toContain('<span class="tok-flag">--once</span>')
    expect(html).toContain('<span class="tok-op">&amp;&amp;</span>')
    expect(html).toContain('<span class="tok-str">"Hello"</span>')
    expect(escapeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  test('highlightDiff renders line numbers, +/- markers, and highlighted code inside rows', () => {
    const html = highlightDiff([
      { line: 12, kind: 'ctx', code: 'const ok = true' },
      { line: 13, kind: 'del', code: 'return false' },
      { line: 14, kind: 'add', code: 'return publish()' },
    ])

    expect(html).toContain('diff-row--ctx')
    expect(html).toContain('diff-row--del')
    expect(html).toContain('diff-row--add')
    expect(html).toContain('<span class="diff-num">13</span><span class="diff-sign">-</span>')
    expect(html).toContain('<span class="diff-num">14</span><span class="diff-sign">+</span>')
    expect(html).toContain('<span class="tok-key">return</span> <span class="tok-fn">publish</span>()')
    expect(highlight('const x = "a"')).toContain('<span class="tok-key">const</span>')
  })
})

describe('Rex-style home scene data and template contracts', () => {
  test('defines synchronized hero events, 5 code tabs, 5 targets, 3 workflow cards, 6 steps, and 8 pillars', () => {
    expect(heroScene.agentEvents.some(event => event.kind === 'prompt')).toBe(true)
    expect(heroScene.agentEvents.some(event => event.kind === 'diff' && (event.diff?.length ?? 0) > 0)).toBe(true)
    expect(heroScene.devPane.length).toBeGreaterThanOrEqual(4)
    expect(heroScene.deployPane.length).toBeGreaterThanOrEqual(3)
    expect(heroScene.phoneEvents.length).toBeGreaterThanOrEqual(4)
    expect(supportedNetworks).toHaveLength(8)
    expect(codeExampleTabs).toHaveLength(5)
    expect(homeStats).toHaveLength(4)
    expect(targetModes).toHaveLength(5)
    expect(workflowHighlights).toHaveLength(3)
    expect(dxPrimitives).toHaveLength(6)
    expect(corePillars).toHaveLength(8)
  })

  test('keeps hero desktop lines within 44 chars left and 28 chars right so panes never clip', () => {
    for (const event of heroScene.agentEvents) {
      if (event.text)
        expect(event.text.length).toBeLessThanOrEqual(44)
      if (event.detail) {
        const rendered = event.label ? `${event.label}(${event.detail})` : event.detail
        expect(rendered.length).toBeLessThanOrEqual(44)
      }
      for (const row of event.diff ?? [])
        expect(row.code.length).toBeLessThanOrEqual(44)
    }

    for (const line of [...heroScene.devPane, ...heroScene.deployPane]) {
      const rendered = line.prefix ? `${line.prefix} ${line.text}` : line.text
      expect(rendered.length).toBeLessThanOrEqual(28)
    }
  })

  test('contains zero em-dashes or en-dashes in user-visible home copy and template', () => {
    const visibleStrings = [
      ...heroScene.agentEvents.flatMap(event => [event.text ?? '', event.label ?? '', event.detail ?? '']),
      ...heroScene.devPane.map(line => line.text),
      ...heroScene.deployPane.map(line => line.text),
      ...heroScene.phoneEvents.map(event => `${event.label ?? ''} ${event.detail}`),
      ...codeExampleTabs.flatMap(tab => [tab.label, tab.file, tab.code]),
      ...homeStats.flatMap(stat => [stat.value, stat.label]),
      ...targetModes.flatMap(mode => [mode.name, mode.note, mode.surfaceTitle, mode.surfaceBadge, mode.surfaceOutput]),
      ...workflowHighlights.flatMap(card => [card.title, card.body, card.command]),
      ...dxPrimitives.flatMap(step => [step.title, step.command, step.paneTitle, ...step.lines.map(line => `${line.text} ${line.meta ?? ''}`)]),
      ...corePillars.flatMap(pillar => [pillar.title, pillar.text]),
      ...longTailCapabilities.map(cap => cap.label),
      ...ownershipGuarantees.flatMap(item => [item.name, item.detail]),
      ...homeFaqs.flatMap(faq => [faq.q, faq.a, faq.linkLabel ?? '']),
      homeTemplate,
    ].join('\n')

    expect(visibleStrings).not.toMatch(/[\u2013\u2014]/)
  })

  test('wires zero-JS interactive controls, zero .slug template reads, and reduced-motion guardrails', () => {
    expect(homeTemplate).toContain('data-home-bento="true"')
    expect(homeTemplate).toContain('id="hero-pause"')
    expect(homeTemplate).toContain('name="code-tab"')
    expect(homeTemplate).toContain('name="target-tab"')
    expect(homeTemplate).toContain('name="dx-step"')
    expect(homeTemplate).toContain('name="home-faq"')
    expect(homeTemplate).not.toMatch(/\{\{[^}]*\.slug[^}]*\}\}/)
    expect(homeTemplate).not.toMatch(/<script(?!\s+server\b)/)
    expect(marketingLayout).toContain('/assets/scripts/site-interactions.ts')
    expect(readFileSync(join(root, 'resources/assets/scripts/site-interactions.ts'), 'utf8')).toContain('bootTheme()')

    expect(marketingCss).toContain('@media (prefers-reduced-motion: reduce)')
    expect(marketingCss).toContain('.term-type')
    expect(marketingCss).toContain('.term-line')
    expect(marketingCss).toContain('animation-play-state: paused')
    expect(marketingCss).toContain('.diff-row--add')
    expect(marketingCss).toContain('.tok-cmd')
    expect(marketingCss).toContain("html.marketing[data-theme='dark']")
    expect(marketingCss).toContain('@media (scripting: enabled)')
    expect(marketingCss).toContain('[data-home-section="intro"]')
    expect(marketingCss).toContain('.hero-phone-card')
    expect(homeTemplate).toContain('data-home-section="intro"')
    expect(homeTemplate).not.toMatch(/class="copy-trigger[^"]*"[^>]*aria-label=/)
  })

  test('themeBootScript sets initial theme and toggles home nav visibility via IntersectionObserver', () => {
    const body = themeBootScript.slice('<script>'.length, -'</script>'.length)
    const attributes: Record<string, string> = {}
    let observerCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined
    const heroNode = { nodeName: 'SECTION' }

    class MockIntersectionObserver {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        observerCallback = cb
      }

      observe(target: unknown): void {
        expect(target).toBe(heroNode)
      }
    }

    const mockDocument = {
      readyState: 'complete',
      body: { getAttribute: (name: string) => (name === 'data-home-bento' ? 'true' : null) },
      documentElement: {
        setAttribute: (name: string, value: string) => { attributes[name] = value },
        getAttribute: (name: string) => attributes[name] ?? null,
      },
      querySelector: (selector: string) => (selector === '.home-hero' ? heroNode : null),
      querySelectorAll: () => [],
      addEventListener: () => {},
    }

    // eslint-disable-next-line no-new-func
    new Function('window', 'document', 'location', 'localStorage', 'matchMedia', 'IntersectionObserver', body)(
      {},
      mockDocument,
      { search: '?theme=dark' },
      { getItem: () => null, setItem: () => {} },
      () => ({ matches: false }),
      MockIntersectionObserver,
    )

    expect(attributes['data-theme']).toBe('dark')
    expect(attributes['data-home-nav']).toBe('ready')
    expect(attributes['data-home-nav-visible']).toBe('false')

    observerCallback?.([{ isIntersecting: false }])
    expect(attributes['data-home-nav-visible']).toBe('true')

    observerCallback?.([{ isIntersecting: true }])
    expect(attributes['data-home-nav-visible']).toBe('false')
  })

  test('themeBootScript avoids redundant root setAttribute writes when theme is already synced', () => {
    const body = themeBootScript.slice('<script>'.length, -'</script>'.length)
    const attributes: Record<string, string> = { 'data-theme': 'light' }
    const writes: Array<[string, string]> = []
    const mockDocument = {
      readyState: 'complete',
      body: { getAttribute: () => null },
      documentElement: {
        setAttribute: (name: string, value: string) => {
          attributes[name] = value
          writes.push([name, value])
        },
        getAttribute: (name: string) => attributes[name] ?? null,
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    }

    // eslint-disable-next-line no-new-func
    new Function('window', 'document', 'location', 'localStorage', 'matchMedia', 'IntersectionObserver', body)(
      {},
      mockDocument,
      { search: '' },
      { getItem: () => null, setItem: () => {} },
      () => ({ matches: false }),
      undefined,
    )

    expect(writes).toEqual([])
  })
})
