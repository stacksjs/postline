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
    .map(block => block.split('{'))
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
    expect(rule('.medium-editor-element h2')).toMatch(/font-size:\s*1\.35em/)
    expect(rule('.medium-editor-element ul')).toMatch(/list-style:\s*disc/)
  })

  test('the empty editor draws its prompt', () => {
    expect(rule('.medium-editor-placeholder::after')).toMatch(/content:\s*attr\(data-placeholder\)/)
  })

  test('active toolbar buttons outrank the base transparent button rule and keep spacing between adjacent pills', () => {
    expect(rule('.medium-editor-toolbar')).toMatch(/gap:\s*0\.25rem/)
    expect(rule('.medium-editor-toolbar .medium-editor-action')).toMatch(/background:\s*transparent/)
    expect(rule('.medium-editor-toolbar .medium-editor-action.medium-editor-button-active')).toMatch(/background:\s*var\(--accent\)/)
    expect(rule('.medium-editor-toolbar .medium-editor-action.medium-editor-button-active')).toMatch(/color:\s*var\(--on-accent\)/)
    expect(rule('.medium-editor-toolbar .medium-editor-action.medium-editor-button-active:hover')).toMatch(/background:\s*var\(--accent-hover\)/)
  })

  test('colours come from tokens, so dark mode follows', () => {
    const prose = [...sheet.matchAll(/\.prose[^{]*\{([^}]*)\}/g)].map(match => match[1]).join(';')
    expect(prose).not.toMatch(/#[\da-f]{3,8}\b|rgb\(/i)
  })
})
