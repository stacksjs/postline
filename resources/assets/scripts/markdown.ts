/**
 * Markdown to HTML, the inverse of `ts-medium-editor`'s `toMarkdown`.
 *
 * The package ships the serializer but not its inverse, and the composer needs
 * both: the textarea stores Markdown, the editor edits HTML, and a draft has
 * to survive a reload as the formatting the writer left it in rather than as
 * literal asterisks.
 *
 * It covers exactly what the toolbar and the shortcut set can produce and
 * nothing more — the same narrow contract `toMarkdown` keeps, read backwards.
 * Anything wider would start guessing at arbitrary Markdown, and a draft that
 * reloads as something subtly different is worse than one that reloads plain.
 *
 * Pure, and deliberately in its own file: `richtext.ts` touches `document` at
 * import time, so nothing in it can be exercised without a DOM.
 */

const escapeHtml = (value: string): string => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')

/**
 * Inline Markdown to HTML, on already-escaped text.
 *
 * Code spans are lifted out first and put back last, so backticked text is
 * never itself treated as Markdown — `` `**x**` `` has to stay literal.
 */
function inlineToHtml(escaped: string): string {
  const codeSpans: string[] = []
  const withoutCode = escaped.replace(/`([^`]+)`/g, (_match, code: string) => {
    codeSpans.push(code)
    return `\u0000${codeSpans.length - 1}\u0000`
  })

  const formatted = withoutCode
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1">')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    // Single-character delimiters run after the doubled ones so `**x**` is not
    // consumed as two italics, and require a non-space neighbour so that
    // `a * b` and `snake_case_name` are left alone.
    .replace(/\*(?!\s)([^*]+?)(?<!\s)\*/g, '<em>$1</em>')
    .replace(/(^|[\s(])_(?!\s)([^_]+?)(?<!\s)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>')

  return formatted.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => `<code>${codeSpans[Number(index)]}</code>`)
}

/**
 * Markdown to HTML, for seeding the editor from an existing draft.
 *
 * The package ships `toMarkdown` but no inverse, so this is the other half of
 * the round trip. It covers what the toolbar and the shortcuts can produce and
 * nothing more — the same narrow contract `toMarkdown` keeps, read backwards.
 * Anything wider would start guessing, and a draft that reloads as something
 * subtly different is worse than one that reloads as plain text.
 */
function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let index = 0

  const isBlank = (line: string | undefined): boolean => !line || !line.trim()

  while (index < lines.length) {
    const line = lines[index]

    if (isBlank(line)) {
      index += 1
      continue
    }

    // Fenced code, taken verbatim: nothing inside it is Markdown.
    if (/^\s*```/.test(line)) {
      const body: string[] = []
      index += 1
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        body.push(lines[index])
        index += 1
      }
      index += 1 // the closing fence
      out.push(`<pre>${escapeHtml(body.join('\n'))}</pre>`)
      continue
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push('<hr>')
      index += 1
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      out.push(`<h${level}>${inlineToHtml(escapeHtml(heading[2].trim()))}</h${level}>`)
      index += 1
      continue
    }

    // A quote runs until the first line that is not quoted.
    if (/^\s*>/.test(line)) {
      const body: string[] = []
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        body.push(lines[index].replace(/^\s*>\s?/, ''))
        index += 1
      }
      out.push(`<blockquote><p>${inlineToHtml(escapeHtml(body.join('\n'))).replace(/\n/g, '<br>')}</p></blockquote>`)
      continue
    }

    const listMarker = line.match(/^\s*([-*+]|\d+\.)\s+/)
    if (listMarker) {
      const ordered = /\d/.test(listMarker[1])
      const items: string[] = []
      while (index < lines.length) {
        const item = lines[index].match(/^\s*(?:[-*+]|\d+\.)\s+(.*)$/)
        if (!item) break
        items.push(`<li>${inlineToHtml(escapeHtml(item[1].trim()))}</li>`)
        index += 1
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(`<${tag}>${items.join('')}</${tag}>`)
      continue
    }

    // A paragraph runs to the next blank line or block opener. Single newlines
    // inside it are soft wraps, which is what <br> is.
    const body: string[] = []
    while (index < lines.length && !isBlank(lines[index])) {
      const next = lines[index]
      if (body.length && (/^\s*(?:>|```|#{1,6}\s|(?:[-*+]|\d+\.)\s)/.test(next) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(next)))
        break
      body.push(next)
      index += 1
    }
    out.push(`<p>${inlineToHtml(escapeHtml(body.join('\n'))).replace(/\n/g, '<br>')}</p>`)
  }

  return out.join('')
}

export { inlineToHtml, markdownToHtml }
