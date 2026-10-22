import { describe, expect, test } from 'bun:test'
import { markdownToHtml } from '../../resources/assets/scripts/markdown'

/**
 * The long-form editor's Markdown reader.
 *
 * `ts-medium-editor` serializes the editor's HTML to Markdown, which the
 * composer stores in its textarea; this is the half that reads it back when a
 * draft is reopened. Without it a writer's second visit to a post shows their
 * formatting as literal asterisks, so the cases that matter are the ones a
 * writer actually produces — and the ones that only look like Markdown.
 */

describe('markdownToHtml', () => {
  test('reads the blocks the toolbar can produce', () => {
    expect(markdownToHtml('## A heading')).toBe('<h2>A heading</h2>')
    expect(markdownToHtml('# One\n\n###### Six')).toBe('<h1>One</h1><h6>Six</h6>')
    expect(markdownToHtml('Just a line.')).toBe('<p>Just a line.</p>')
    expect(markdownToHtml('- one\n- two')).toBe('<ul><li>one</li><li>two</li></ul>')
    expect(markdownToHtml('1. one\n2. two')).toBe('<ol><li>one</li><li>two</li></ol>')
    expect(markdownToHtml('---')).toBe('<hr>')
  })

  test('reads the inline marks the toolbar can produce', () => {
    expect(markdownToHtml('A **bold** word.')).toBe('<p>A <strong>bold</strong> word.</p>')
    expect(markdownToHtml('A __bold__ word.')).toBe('<p>A <strong>bold</strong> word.</p>')
    expect(markdownToHtml('An *italic* word.')).toBe('<p>An <em>italic</em> word.</p>')
    expect(markdownToHtml('An _italic_ word.')).toBe('<p>An <em>italic</em> word.</p>')
    expect(markdownToHtml('A [link](https://example.org).')).toBe('<p>A <a href="https://example.org">link</a>.</p>')
    expect(markdownToHtml('An ![alt](https://example.org/i.png) image.')).toBe('<p>An <img src="https://example.org/i.png" alt="alt"> image.</p>')
  })

  // Bold is doubled italic. Running the single-character rules first would
  // turn `**x**` into two empty emphases wrapped around the text.
  test('does not read bold as two italics', () => {
    expect(markdownToHtml('**x**')).toBe('<p><strong>x</strong></p>')
  })

  test('leaves prose that merely looks like Markdown alone', () => {
    // A lone asterisk between spaces is multiplication, and an underscore
    // inside a word is an identifier. Both are common in the kind of writing
    // this app is for, and both used to become emphasis.
    expect(markdownToHtml('A 3 * 4 grid.')).toBe('<p>A 3 * 4 grid.</p>')
    expect(markdownToHtml('Call snake_case_name twice.')).toBe('<p>Call snake_case_name twice.</p>')
  })

  test('keeps code spans and fences literal', () => {
    expect(markdownToHtml('Use `**not bold**` here.')).toBe('<p>Use <code>**not bold**</code> here.</p>')
    expect(markdownToHtml('```\nconst x = 1\n```')).toBe('<pre>const x = 1</pre>')
    // A fence runs to its closing line, so blank lines inside it survive.
    expect(markdownToHtml('```\na\n\nb\n```')).toBe('<pre>a\n\nb</pre>')
  })

  test('escapes HTML in the source', () => {
    expect(markdownToHtml('a < b & c')).toBe('<p>a &lt; b &amp; c</p>')
    expect(markdownToHtml('<script>alert(1)</script>'))
      .toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
  })

  test('joins a multi-line quote into one blockquote', () => {
    expect(markdownToHtml('> One.\n> Two.')).toBe('<blockquote><p>One.<br>Two.</p></blockquote>')
  })

  test('ends a paragraph at the next block, not only at a blank line', () => {
    // `toMarkdown` separates blocks with blank lines, but a writer pasting
    // their own Markdown often does not.
    expect(markdownToHtml('Some prose.\n## A heading'))
      .toBe('<p>Some prose.</p><h2>A heading</h2>')
    expect(markdownToHtml('Some prose.\n- one'))
      .toBe('<p>Some prose.</p><ul><li>one</li></ul>')
  })

  test('treats a single newline inside a paragraph as a soft wrap', () => {
    expect(markdownToHtml('One line\nnext line')).toBe('<p>One line<br>next line</p>')
  })

  test('is empty for empty input', () => {
    expect(markdownToHtml('')).toBe('')
    expect(markdownToHtml('\n\n  \n')).toBe('')
  })
})
