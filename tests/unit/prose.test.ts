import { describe, expect, test } from 'bun:test'
import { CSSGenerator, defaultConfig } from '@stacksjs/ts-css/engine'
import config from '../../config/css'

/**
 * A published post and the composer's preview render Markdown into a `prose`
 * block. ts-css has no `prose` utility and its reset flattens what Markdown
 * makes: headings at body size, lists without markers, links that look like
 * text, paragraphs with no space between them. So the app styles the blocks a
 * writer can make, once, for both places.
 *
 * Built through the engine, not read from the config's source: the engine
 * drops some rules (see the notes in config/css.ts), and a rule that never
 * reaches the page is no rule.
 */
const sheet = (() => {
  const gen = new CSSGenerator({ ...defaultConfig, ...config, theme: { ...defaultConfig.theme, ...config.theme } } as never)
  return gen.toCSS(true, false).replace(/\s+/g, ' ')
})()

/** Every declaration the sheet gives `selector`, from each rule that lists it. */
function rule(selector: string): string {
  return sheet.split('}')
    .map(block => block.split('{').slice(-2))
    .filter(([selectors]) => selectors?.split(',').some(item => item.trim() === selector))
    .map(([, body]) => body)
    .join(';')
}

describe('Markdown blocks in a published post and its preview', () => {
  test('headings step down from the title, in the display face', () => {
    expect(rule('.prose h2')).toMatch(/font-size:\s*1\.35em/)
    expect(rule('.prose h3')).toMatch(/font-size:\s*1\.15em/)
    expect(rule('.prose h2')).toMatch(/font-weight:\s*600/)
  })

  test('lists keep their markers and indent', () => {
    expect(rule('.prose ul')).toMatch(/list-style:\s*disc/)
    expect(rule('.prose ol')).toMatch(/list-style:\s*decimal/)
    expect(rule('.prose ul')).toMatch(/padding-left:\s*1\.4em/)
  })

  test('a link is underlined, since the accent is the text colour', () => {
    expect(rule('.prose a')).toMatch(/text-decoration:\s*underline/)
  })

  test('paragraphs, quotes and code are set apart', () => {
    expect(rule('.prose p')).toMatch(/margin:\s*0 0 0\.85em/)
    expect(rule('.prose blockquote')).toMatch(/border-left:/)
    expect(rule('.prose code')).toMatch(/var\(--panel-2\)/)
    expect(rule('.prose hr')).toMatch(/border-top:/)
  })

  test('the long-form editor shares them, so a heading in the composer is the one a reader gets', () => {
    expect(rule('.wysiwyg-surface h2')).toMatch(/font-size:\s*1\.35em/)
    expect(rule('.wysiwyg-surface ul')).toMatch(/list-style:\s*disc/)
    expect(rule('.ws-c-title')).toMatch(/padding:\s*0\.375rem 0\.75rem/)
    expect(rule('.ws-c-body')).toMatch(/padding:\s*0\.5rem 0\.75rem/)
    expect(rule('.wysiwyg-surface')).toMatch(/padding:\s*0\.5rem 0\.75rem/)
  })

  test('the empty editor draws its prompt and hides closed popovers against unlayered flex utilities', () => {
    expect(rule('.wysiwyg-surface.is-empty::before')).toMatch(/content:\s*attr\(data-placeholder\)/)
    expect(rule('.wysiwyg-root [hidden]')).toMatch(/display:\s*none\s*!important/)
  })

  test('active toolbar buttons outrank the base transparent button rule and keep spacing between adjacent pills', () => {
    expect(rule('.wysiwyg-toolbar')).toMatch(/gap:\s*0\.25rem/)
    expect(rule('.wysiwyg-toolbar .wysiwyg-toolbar-btn')).toMatch(/background:\s*transparent/)
    expect(rule('.wysiwyg-toolbar .wysiwyg-toolbar-btn.is-active')).toMatch(/background:\s*var\(--accent\)/)
    expect(rule('.wysiwyg-toolbar .wysiwyg-toolbar-btn.is-active')).toMatch(/color:\s*var\(--on-accent\)/)
    expect(rule('.wysiwyg-toolbar .wysiwyg-toolbar-btn.is-active:hover')).toMatch(/background:\s*var\(--accent-hover\)/)
  })

  test('workspace and toolbar selects suppress native picker icons and center text vertically', () => {
    const workspaceSelect = rule('[data-postline-shell] select')
    expect(workspaceSelect).toMatch(/appearance:\s*none/)
    expect(workspaceSelect).toMatch(/align-items:\s*center/)
    expect(workspaceSelect).toMatch(/padding-right:\s*2rem\s*!important/)
    expect(rule('[data-postline-shell] select::picker-icon')).toMatch(/display:\s*none/)
    expect(rule('button:not(:disabled)')).toMatch(/cursor:\s*pointer\s*!important/)
    expect(rule('summary')).toMatch(/cursor:\s*pointer\s*!important/)
  })

  test('every Blog font-size class renders at its exact pixel size inside .prose', () => {
    expect(rule('.prose .text-xs')).toMatch(/font-size:\s*12px/)
    expect(rule('.prose .text-sm')).toMatch(/font-size:\s*14px/)
    expect(rule('.prose .text-base')).toMatch(/font-size:\s*16px/)
    expect(rule('.prose .text-xl')).toMatch(/font-size:\s*20px/)
    expect(rule('.prose .text-2xl')).toMatch(/font-size:\s*24px/)
    expect(rule('.prose .text-3xl')).toMatch(/font-size:\s*30px/)
    expect(rule('.prose .text-4xl')).toMatch(/font-size:\s*36px/)
  })

  test('colours come from tokens, so dark mode follows', () => {
    const prose = [...sheet.matchAll(/\.prose[^{]*\{([^}]*)\}/g)].map(match => match[1]).join(';')
    expect(prose).not.toMatch(/#[\da-f]{3,8}\b|rgb\(/i)
  })
})
