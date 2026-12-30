import { renderSafeMarkdown } from '@stacksjs/cms/markdown'

/**
 * Make post text safe to publish as Markdown.
 *
 * The blog renderer turns a post's Markdown into HTML and passes any HTML in
 * it straight through, so a body containing `<script>`, an `onerror`
 * attribute or a `javascript:` link would run in every reader's browser.
 * Postline's posts are plain text and Markdown, never HTML, so angle brackets
 * outside code are written as text, and a link may only go somewhere a link
 * should: http, https, mailto, a relative path or an anchor.
 *
 * Code is left exactly as written: in a fenced block or between backticks,
 * Markdown already shows `<` as text, and escaping it there would show
 * `&lt;` instead.
 */

const SAFE_LINK = /^(?:https?:|mailto:|\/(?!\/)|#|\.{1,2}\/)/i
const SAFE_BARE_HOST = /^[\w.-]+\.[a-z]{2,}(?:\/[^\s]*|$)/i

function decodeEntitiesForSchemeCheck(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isInteger(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);?/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isInteger(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ''
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
    .replace(/&sol;/gi, '/')
}

function isSafeMarkdownTarget(rawTarget: string): boolean {
  const trimmed = rawTarget.trim()
  if (!trimmed) return false
  const unwrapped = trimmed.startsWith('<') && trimmed.endsWith('>') ? trimmed.slice(1, -1).trim() : trimmed
  if (!unwrapped) return false
  const decoded = decodeEntitiesForSchemeCheck(unwrapped).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1').trim()
  if (!decoded || /[\x00-\x20\x7F\\]/.test(decoded) || decoded.startsWith('//')) return false
  return SAFE_LINK.test(decoded) || (!decoded.includes(':') && SAFE_BARE_HOST.test(decoded))
}

function readTitle(text: string, start: number): number {
  const open = text[start]
  if (open !== '"' && open !== '\'' && open !== '(') return -1
  const close = open === '(' ? ')' : open
  let i = start + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length) {
      i += 2
      continue
    }
    if (ch === close) return i + 1
    if (ch === '\n' && text[i + 1] === '\n') return -1
    i++
  }
  return -1
}

function sanitizeInlineLinks(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const idx = text.indexOf('](', i)
    if (idx === -1) {
      out += text.slice(i)
      break
    }
    out += text.slice(i, idx + 2)
    let cursor = idx + 2
    while (cursor < text.length && (text[cursor] === ' ' || text[cursor] === '\t' || text[cursor] === '\n' || text[cursor] === '\r'))
      cursor++
    const leadingWs = text.slice(idx + 2, cursor)

    const destStart = cursor
    let destEnd = cursor
    if (text[cursor] === '<') {
      cursor++
      while (cursor < text.length && text[cursor] !== '>' && text[cursor] !== '\n') {
        if (text[cursor] === '\\' && cursor + 1 < text.length) cursor += 2
        else cursor++
      }
      if (text[cursor] !== '>') {
        i = idx + 2
        continue
      }
      cursor++
      destEnd = cursor
    }
    else {
      let parenDepth = 0
      while (cursor < text.length) {
        const ch = text[cursor]
        if (ch === '\\' && cursor + 1 < text.length) {
          cursor += 2
          continue
        }
        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') break
        if (ch === '(') {
          parenDepth++
        }
        else if (ch === ')') {
          if (parenDepth === 0) break
          parenDepth--
        }
        cursor++
      }
      destEnd = cursor
    }

    const rawTarget = text.slice(destStart, destEnd)
    let afterDest = destEnd
    while (afterDest < text.length && (text[afterDest] === ' ' || text[afterDest] === '\t' || text[afterDest] === '\n' || text[afterDest] === '\r'))
      afterDest++

    let closePos = -1
    let suffix = ''
    if (text[afterDest] === ')') {
      closePos = afterDest
      suffix = text.slice(destEnd, afterDest)
    }
    else if (afterDest > destEnd) {
      const titleEnd = readTitle(text, afterDest)
      if (titleEnd !== -1) {
        let tail = titleEnd
        while (tail < text.length && (text[tail] === ' ' || text[tail] === '\t' || text[tail] === '\n' || text[tail] === '\r'))
          tail++
        if (text[tail] === ')') {
          closePos = tail
          suffix = text.slice(destEnd, tail)
        }
      }
    }

    if (closePos === -1) {
      i = idx + 2
      continue
    }

    const safeTarget = isSafeMarkdownTarget(rawTarget) ? rawTarget : '#'
    out += `${leadingWs}${safeTarget}${suffix})`
    i = closePos + 1
  }
  return out
}

const REFERENCE_LINK_DEF = /^([ \t]{0,3}\[(?:\\.|[^\]\n])+\]:[ \t]*(?:\r?\n[ \t]*)?)(<(?:\\.|[^>\r\n])*>|\S+)([ \t]*(?:(?:\r?\n[ \t]*)?(?:"(?:\\.|[^"\r\n])*"|'(?:\\.|[^'\r\n])*'|\((?:\\.|[^)\r\n])*\)))?[ \t]*)$/gm

function sanitizeReferenceLinks(text: string): string {
  return text.replace(REFERENCE_LINK_DEF, (match, prefix: string, target: string, suffix: string) =>
    isSafeMarkdownTarget(target) ? match : `${prefix}#${suffix}`)
}

function escapeText(text: string): string {
  return sanitizeReferenceLinks(sanitizeInlineLinks(text))
    .replace(/&(?![a-z][a-z0-9]*;|#\d+;|#x[0-9a-f]+;)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, (match, offset: number, all: string) => {
      // A `>` that opens a line is a Markdown quote, not HTML.
      const lineStart = all.lastIndexOf('\n', offset - 1) + 1
      return /^\s*$/.test(all.slice(lineStart, offset)) ? match : '&gt;'
    })
}

/** Escape HTML and unsafe links in `markdown`, leaving code untouched. */
export function safeMarkdown(markdown: string): string {
  const parts = String(markdown ?? '').split(/(^```[\s\S]*?^```[^\n]*$|^~~~[\s\S]*?^~~~[^\n]*$)/m)
  return parts.map((part, index) => {
    if (index % 2 === 1) return part
    // Inline code spans keep their contents.
    return part.split(/(`+[^`\n]*`+)/).map((piece, inner) => inner % 2 === 1 ? piece : escapeText(piece)).join('')
  }).join('')
}

/**
 * Sanitize post Markdown before rendering HTML so previews, temporary preview
 * links, and disk-backed blog articles enforce the same link and HTML rules as
 * `BlogService`, including blocking protocol-relative `//` URLs.
 */
export function renderSafeBlogMarkdown(markdown: string, options?: { headingIds?: boolean }): string {
  return renderSafeMarkdown(safeMarkdown(markdown), options)
}
