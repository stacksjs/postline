import type { WysiwygEditorInstance } from 'ts-wysiwyg/wysiwyg'
import { fromMarkdown } from 'ts-wysiwyg/markdown'
import {
  BLOG_FONT_FAMILIES,
  BLOG_FONT_SIZES,
  DEFAULT_BLOG_FONT_FAMILY,
  DEFAULT_BLOG_FONT_SIZE,
} from '../../../../app/Support/Social/blog-markdown'
import { getCraftClipboard, insertPlainTextIntoTextControl } from '../../../functions/craft-clipboard'

export { getCraftClipboard, insertPlainTextIntoTextControl }

const DROPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'META',
  'LINK',
  'BASE',
  'HEAD',
  'TITLE',
  'NOSCRIPT',
  'SVG',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'APPLET',
  'FORM',
  'BUTTON',
  'SELECT',
  'OPTION',
  'TEXTAREA',
  'INPUT',
  'NAV',
  'FOOTER',
  'ASIDE',
])

const BLOCK_CONTAINERS = new Set([
  'BODY',
  'ARTICLE',
  'SECTION',
  'MAIN',
  'HEADER',
  'FIGURE',
  'FIGCAPTION',
  'DIV',
  'CENTER',
  'DETAILS',
  'SUMMARY',
  'DD',
  'DT',
  'DL',
])

const BLOCK_ELEMENT_TAGS = new Set([
  'P',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'HR',
  'TABLE',
  'ARTICLE',
  'SECTION',
  'MAIN',
  'HEADER',
  'FIGURE',
])

const SAFE_HREF_RE = /^(?:https?:\/\/|mailto:|tel:|\/(?![/\\])|#)/i
const SINGLE_URL_RE = /^https?:\/\/[^\s<>"']+$/i

export function isSingleHttpUrl(value: string): boolean {
  return SINGLE_URL_RE.test(value.trim())
}

export function sanitizeLinkHref(rawHref: string): string {
  const trimmed = rawHref.trim()
  if (!trimmed || /[\x00-\x1F\x7F\\]/.test(trimmed) || trimmed.startsWith('//') || /^(?:javascript|vbscript|data):/i.test(trimmed)) return ''
  if (SAFE_HREF_RE.test(trimmed)) return trimmed
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return `mailto:${trimmed}`
  return ''
}

function parseStyleDeclarations(styleAttr: string | null): Map<string, string> {
  const map = new Map<string, string>()
  if (!styleAttr) return map
  for (const part of styleAttr.split(';')) {
    const colon = part.indexOf(':')
    if (colon === -1) continue
    const prop = part.slice(0, colon).trim().toLowerCase()
    const val = part.slice(colon + 1).trim()
    if (prop && val) map.set(prop, val)
  }
  return map
}

function isBoldWeight(value: string | undefined): boolean {
  if (!value) return false
  const lower = value.toLowerCase()
  if (lower === 'bold' || lower === 'bolder') return true
  const num = Number.parseInt(lower, 10)
  return !Number.isNaN(num) && num >= 600
}

function isNormalWeight(value: string | undefined): boolean {
  if (!value) return false
  const lower = value.toLowerCase()
  if (lower === 'normal' || lower === 'lighter') return true
  const num = Number.parseInt(lower, 10)
  return !Number.isNaN(num) && num < 600
}

/**
 * Snap non-body CSS font sizes (`px`, `pt`, `rem`, `em`) to Postline's
 * supported `BLOG_FONT_SIZES` scale. Standard 14.5–19.5px body copy returns
 * `null` so ordinary web/Google Docs paragraphs stay at default body size.
 */
export function snapCssFontSize(rawSize: string | undefined): number | null {
  if (!rawSize) return null
  const match = /^(\d+(?:\.\d+)?)\s*(px|pt|rem|em)?$/i.exec(rawSize.trim())
  if (!match) return null
  const amount = Number.parseFloat(match[1]!)
  if (!Number.isFinite(amount) || amount <= 0) return null
  const unit = (match[2] || 'px').toLowerCase()
  const px = unit === 'pt'
    ? amount * (4 / 3)
    : (unit === 'rem' || unit === 'em')
        ? amount * 16
        : amount
  if (px >= 14.5 && px <= 19.5) return null
  let best: number = DEFAULT_BLOG_FONT_SIZE
  let bestDiff = Number.POSITIVE_INFINITY
  for (const candidate of BLOG_FONT_SIZES) {
    const diff = Math.abs(candidate - px)
    if (diff < bestDiff) {
      bestDiff = diff
      best = candidate
    }
  }
  return best === DEFAULT_BLOG_FONT_SIZE ? null : best
}

/**
 * Detect whether `text` contains structured Markdown formatting (headings,
 * lists, blockquotes, fenced code, links, bold emphasis, or `{size:N}` tags).
 */
export function looksLikeMarkdownArticle(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (/^#{1,6}\s+\S/m.test(trimmed)) return true
  if (/^(`{3,}|~{3,})[\w-]*\s*$/m.test(trimmed)) return true
  if (/^>\s+\S/m.test(trimmed)) return true
  if (/(?:^\s*(?:[-*+]|\d+\.)\s+\S.*(?:\r?\n|$)){2,}/m.test(trimmed)) return true
  if (/\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(trimmed)) return true
  if (/\*\*[^*\s][^*\n]*\*\*/.test(trimmed)) return true
  if (/\{size:\d+\}[\s\S]+?\{\/size\}/.test(trimmed)) return true
  return false
}

/**
 * Code editors like VS Code and Cursor copy `.md` files with a `text/html`
 * `<div style="font-family: Menlo, monospace"><div>## Heading</div></div>`
 * wrapper containing zero semantic tags. Treat those wrappers as plain text
 * when `text/plain` carries Markdown syntax.
 */
function isPlainCodeWrapperHtml(body: HTMLElement): boolean {
  if (body.querySelector('h1,h2,h3,h4,h5,h6,p,ul,ol,li,blockquote,pre,table,a,strong,b,em,i,del,s,hr,article,section'))
    return false
  for (const span of Array.from(body.querySelectorAll('span[style], div[style]'))) {
    const style = parseStyleDeclarations(span.getAttribute('style'))
    if (isBoldWeight(style.get('font-weight')) || /italic|oblique/i.test(style.get('font-style') || ''))
      return false
  }
  return true
}

function hasBlockChild(el: Element): boolean {
  for (const child of Array.from(el.children)) {
    const tag = child.tagName.toUpperCase()
    if (tag === 'B' && (child.getAttribute('id') || '').startsWith('docs-internal-guid-')) {
      if (hasBlockChild(child)) return true
      continue
    }
    if (BLOCK_ELEMENT_TAGS.has(tag)) return true
  }
  return false
}

function isMeaningfulInlineList(nodes: Node[]): boolean {
  for (const node of nodes) {
    if (node.nodeType === 3 && (node.textContent || '').trim() !== '') return true
    if (node.nodeType === 1) {
      const tag = (node as Element).tagName.toUpperCase()
      if (tag === 'IMG') return true
      if (tag !== 'BR' && (node.textContent || '').trim() !== '') return true
    }
  }
  return false
}

/**
 * Split a sequence of inline nodes on double `<br><br>` breaks so web pages
 * and emails that separate paragraphs with `<br><br>` produce clean `<p>` blocks.
 */
function splitInlineNodesOnDoubleBreak(nodes: Node[], doc: Document): HTMLElement[] {
  const paragraphs: HTMLElement[] = []
  let bucket: Node[] = []
  let index = 0

  const flush = () => {
    while (bucket.length > 0 && bucket[0]!.nodeName === 'BR') bucket.shift()
    while (bucket.length > 0 && bucket[bucket.length - 1]!.nodeName === 'BR') bucket.pop()
    if (!isMeaningfulInlineList(bucket)) {
      bucket = []
      return
    }
    const p = doc.createElement('p')
    for (const item of bucket) p.appendChild(item)
    paragraphs.push(p)
    bucket = []
  }

  while (index < nodes.length) {
    const current = nodes[index]!
    if (current.nodeName === 'BR') {
      let brCount = 1
      while (index + brCount < nodes.length) {
        const probe = nodes[index + brCount]!
        if (probe.nodeName === 'BR') {
          brCount++
        }
        else if (probe.nodeType === 3 && (probe.textContent || '').trim() === '') {
          index++
        }
        else {
          break
        }
      }
      if (brCount >= 2) {
        flush()
        index += brCount
        continue
      }
    }
    bucket.push(current)
    index++
  }
  flush()
  return paragraphs
}

interface InlineContext {
  inHeading: boolean
  inCode: boolean
}

function convertInlineNode(node: Node, doc: Document, ctx: InlineContext): Node[] {
  if (node.nodeType === 3) {
    const raw = node.textContent || ''
    if (!raw) return []
    const normalized = ctx.inCode ? raw : raw.replace(/\u00A0/g, ' ')
    return [doc.createTextNode(normalized)]
  }
  if (node.nodeType !== 1) return []
  const el = node as HTMLElement
  const tag = el.tagName.toUpperCase()
  if (DROPPED_TAGS.has(tag) || tag.includes(':')) return []
  if (tag === 'BR') return [doc.createElement('br')]

  const style = parseStyleDeclarations(el.getAttribute('style'))
  const children: Node[] = []
  const nextCtx: InlineContext = {
    inHeading: ctx.inHeading || /^H[1-6]$/.test(tag),
    inCode: ctx.inCode || tag === 'CODE' || tag === 'PRE',
  }
  for (const child of Array.from(el.childNodes))
    children.push(...convertInlineNode(child, doc, nextCtx))

  if (tag === 'CODE' && !ctx.inCode) {
    const text = (el.textContent || '').trim()
    if (!text) return []
    const code = doc.createElement('code')
    code.textContent = text
    return [code]
  }

  if (tag === 'A') {
    const href = sanitizeLinkHref(el.getAttribute('href') || '')
    if (!href || !children.length) return children
    const a = doc.createElement('a')
    a.setAttribute('href', href)
    for (const child of children) a.appendChild(child)
    return [a]
  }

  if ((tag === 'B' || tag === 'STRONG') && ((el.getAttribute('id') || '').startsWith('docs-internal-guid-') || isNormalWeight(style.get('font-weight')))) {
    return children
  }

  if (!children.length) return []

  let wrapped: Node[] = children
  const wrapWith = (tagName: string) => {
    const wrapper = doc.createElement(tagName)
    for (const child of wrapped) wrapper.appendChild(child)
    wrapped = [wrapper]
  }

  const decoration = `${style.get('text-decoration') || ''} ${style.get('text-decoration-line') || ''}`.toLowerCase()
  const strike = tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || decoration.includes('line-through')
  const italic = ((tag === 'EM' || tag === 'I') && style.get('font-style')?.toLowerCase() !== 'normal')
    || /italic|oblique/i.test(style.get('font-style') || '')
  const bold = !ctx.inHeading && (
    ((tag === 'STRONG' || tag === 'B') && !isNormalWeight(style.get('font-weight')))
    || isBoldWeight(style.get('font-weight'))
  )

  if (strike) wrapWith('s')
  if (italic) wrapWith('em')
  if (bold) wrapWith('strong')

  if (!ctx.inHeading && !ctx.inCode) {
    const explicitAttr = Number.parseInt(el.getAttribute('data-font-size') || '', 10)
    const size = (Number.isFinite(explicitAttr) && BLOG_FONT_SIZES.includes(explicitAttr as (typeof BLOG_FONT_SIZES)[number]) && explicitAttr !== DEFAULT_BLOG_FONT_SIZE)
      ? explicitAttr
      : snapCssFontSize(style.get('font-size'))
    if (size) {
      const span = doc.createElement('span')
      span.setAttribute('data-font-size', String(size))
      for (const child of wrapped) span.appendChild(child)
      wrapped = [span]
    }
    const explicitFamily = (el.getAttribute('data-font-family') || '').trim().toLowerCase()
    if (explicitFamily && explicitFamily !== DEFAULT_BLOG_FONT_FAMILY && BLOG_FONT_FAMILIES.some(f => f.id === explicitFamily)) {
      const span = doc.createElement('span')
      span.setAttribute('data-font-family', explicitFamily)
      for (const child of wrapped) span.appendChild(child)
      wrapped = [span]
    }
  }

  return wrapped
}

function convertListElement(listEl: HTMLElement, doc: Document): HTMLElement | null {
  const listTag = listEl.tagName.toUpperCase() === 'OL' ? 'ol' : 'ul'
  const outList = doc.createElement(listTag)

  for (const child of Array.from(listEl.children)) {
    const childTag = child.tagName.toUpperCase()
    if (childTag === 'UL' || childTag === 'OL') {
      const nested = convertListElement(child as HTMLElement, doc)
      if (nested) {
        const lastLi = outList.lastElementChild
        if (lastLi) lastLi.appendChild(nested)
        else {
          const li = doc.createElement('li')
          li.appendChild(nested)
          outList.appendChild(li)
        }
      }
      continue
    }
    if (childTag !== 'LI') continue

    const li = doc.createElement('li')
    const inlineParts: Node[] = []
    const nestedLists: HTMLElement[] = []

    const collectLiNode = (liNode: Node) => {
      if (liNode.nodeType === 1) {
        const t = (liNode as Element).tagName.toUpperCase()
        if (t === 'UL' || t === 'OL') {
          const nested = convertListElement(liNode as HTMLElement, doc)
          if (nested) nestedLists.push(nested)
          return
        }
        // Unwrap <p> and <div> wrappers that Google Docs, Medium, and Notion place inside <li>.
        if (t === 'P' || t === 'DIV') {
          if (inlineParts.length > 0 && inlineParts[inlineParts.length - 1]?.nodeName !== 'BR')
            inlineParts.push(doc.createElement('br'))
          for (const inner of Array.from(liNode.childNodes)) collectLiNode(inner)
          return
        }
      }
      inlineParts.push(...convertInlineNode(liNode, doc, { inHeading: false, inCode: false }))
    }

    for (const liChild of Array.from(child.childNodes)) collectLiNode(liChild)
    while (inlineParts.length > 0 && inlineParts[0]!.nodeName === 'BR') inlineParts.shift()
    while (inlineParts.length > 0 && inlineParts[inlineParts.length - 1]!.nodeName === 'BR') inlineParts.pop()

    if (!isMeaningfulInlineList(inlineParts) && !nestedLists.length) continue
    for (const part of inlineParts) li.appendChild(part)
    for (const nested of nestedLists) li.appendChild(nested)
    outList.appendChild(li)
  }

  return outList.children.length > 0 ? outList : null
}

function convertTableElement(tableEl: HTMLElement, doc: Document): HTMLElement | null {
  const rows = Array.from(tableEl.querySelectorAll('tr'))
  if (!rows.length) return null
  const table = doc.createElement('table')
  const thead = doc.createElement('thead')
  const tbody = doc.createElement('tbody')

  rows.forEach((row, rowIndex) => {
    const cells = Array.from(row.children).filter(c => c.tagName === 'TH' || c.tagName === 'TD')
    if (!cells.length) return
    const tr = doc.createElement('tr')
    const isHeader = rowIndex === 0 && (cells.every(c => c.tagName === 'TH') || row.parentElement?.tagName === 'THEAD' || rows.length > 1)
    for (const cell of cells) {
      const outCell = doc.createElement(isHeader ? 'th' : 'td')
      const nodes = convertInlineNode(cell, doc, { inHeading: false, inCode: false })
      for (const n of nodes) outCell.appendChild(n)
      tr.appendChild(outCell)
    }
    if (rowIndex === 0 && isHeader) thead.appendChild(tr)
    else tbody.appendChild(tr)
  })

  if (thead.children.length > 0) table.appendChild(thead)
  if (tbody.children.length > 0) table.appendChild(tbody)
  return table.children.length > 0 ? table : null
}

function collectBlocksFromContainer(container: ParentNode, doc: Document, outBlocks: HTMLElement[]): void {
  let inlineBuffer: Node[] = []

  const flushInlineBuffer = () => {
    if (!inlineBuffer.length) return
    outBlocks.push(...splitInlineNodesOnDoubleBreak(inlineBuffer, doc))
    inlineBuffer = []
  }

  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === 3) {
      inlineBuffer.push(...convertInlineNode(child, doc, { inHeading: false, inCode: false }))
      continue
    }
    if (child.nodeType !== 1) continue
    const el = child as HTMLElement
    const tag = el.tagName.toUpperCase()
    if (DROPPED_TAGS.has(tag) || tag.includes(':')) continue

    // Google Docs wraps the entire clipboard payload in <b id="docs-internal-guid-..." style="font-weight:normal">.
    if ((tag === 'B' || tag === 'STRONG') && (el.getAttribute('id') || '').startsWith('docs-internal-guid-')) {
      flushInlineBuffer()
      collectBlocksFromContainer(el, doc, outBlocks)
      continue
    }

    if (/^H[1-6]$/.test(tag)) {
      flushInlineBuffer()
      const level = Math.min(4, Number(tag[1]))
      const heading = doc.createElement(`h${level}`)
      const inlines = convertInlineNode(el, doc, { inHeading: true, inCode: false })
      if (isMeaningfulInlineList(inlines)) {
        for (const n of inlines) heading.appendChild(n)
        outBlocks.push(heading)
      }
      continue
    }

    if (tag === 'P') {
      flushInlineBuffer()
      const inlines: Node[] = []
      for (const pChild of Array.from(el.childNodes))
        inlines.push(...convertInlineNode(pChild, doc, { inHeading: false, inCode: false }))
      outBlocks.push(...splitInlineNodesOnDoubleBreak(inlines, doc))
      continue
    }

    if (tag === 'UL' || tag === 'OL') {
      flushInlineBuffer()
      const list = convertListElement(el, doc)
      if (list) outBlocks.push(list)
      continue
    }

    if (tag === 'BLOCKQUOTE') {
      flushInlineBuffer()
      const innerBlocks: HTMLElement[] = []
      collectBlocksFromContainer(el, doc, innerBlocks)
      if (innerBlocks.length > 0) {
        const bq = doc.createElement('blockquote')
        for (const b of innerBlocks) bq.appendChild(b)
        outBlocks.push(bq)
      }
      continue
    }

    if (tag === 'PRE') {
      flushInlineBuffer()
      const codeEl = el.querySelector('code')
      const rawCode = ((codeEl ? codeEl.textContent : el.textContent) || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')
      if (rawCode.trim()) {
        const pre = doc.createElement('pre')
        const code = doc.createElement('code')
        const langMatch = `${codeEl?.className || ''} ${el.className || ''}`.match(/language-([\w-]+)/)
          || (el.getAttribute('data-language') ? [null, el.getAttribute('data-language')] : null)
        if (langMatch?.[1]) {
          pre.setAttribute('data-language', langMatch[1])
          code.className = `language-${langMatch[1]}`
        }
        code.textContent = rawCode
        pre.appendChild(code)
        outBlocks.push(pre)
      }
      continue
    }

    if (tag === 'HR') {
      flushInlineBuffer()
      outBlocks.push(doc.createElement('hr'))
      continue
    }

    if (tag === 'TABLE') {
      flushInlineBuffer()
      const table = convertTableElement(el, doc)
      if (table) outBlocks.push(table)
      continue
    }

    if (BLOCK_CONTAINERS.has(tag)) {
      flushInlineBuffer()
      if (hasBlockChild(el)) {
        collectBlocksFromContainer(el, doc, outBlocks)
      }
      else {
        const inlines: Node[] = []
        for (const c of Array.from(el.childNodes))
          inlines.push(...convertInlineNode(c, doc, { inHeading: false, inCode: false }))
        outBlocks.push(...splitInlineNodesOnDoubleBreak(inlines, doc))
      }
      continue
    }

    inlineBuffer.push(...convertInlineNode(el, doc, { inHeading: false, inCode: false }))
  }

  flushInlineBuffer()
}

export interface ParsedPastePayload {
  kind: 'rich-html' | 'markdown' | 'plain'
  blocks: HTMLElement[]
  markdown?: string
  extractedTitle: string | null
  titleSliceCount?: number
  hasFormatting: boolean
}

export function plainTextToParagraphBlocks(plainText: string, doc: Document): HTMLElement[] {
  const normalized = plainText.replace(/\r\n?/g, '\n')
  if (!normalized.trim()) return []
  const chunks = normalized.split(/\n{2,}/)
  const blocks: HTMLElement[] = []
  for (const chunk of chunks) {
    const lines = chunk.split('\n')
    if (!lines.some(line => line.length > 0)) continue
    const p = doc.createElement('p')
    lines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(doc.createElement('br'))
      if (line) p.appendChild(doc.createTextNode(line))
    })
    blocks.push(p)
  }
  return blocks
}

export function extractMarkdownLeadingTitle(markdown: string): { title: string | null, body: string, leadingRule: boolean } {
  const normalized = markdown.replace(/\r\n?/g, '\n').trim()
  const withoutRule = normalized.replace(/^(?:---|\*\*\*|___)\s*\n+/, '')
  const leadingRule = withoutRule !== normalized
  const match = /^#\s+([^\n]+)\n+([\s\S]+)$/.exec(withoutRule)
  if (!match) return { title: null, body: normalized, leadingRule: false }
  const rawTitle = match[1]!.replace(/\s+#+\s*$/, '').replace(/\*\*([^*]+)\*\*/g, '$1').trim()
  const rest = match[2]!.trim()
  if (!rawTitle || !rest) return { title: null, body: normalized, leadingRule: false }
  return { title: rawTitle, body: rest, leadingRule }
}

/**
 * Parse clipboard `text/html` + `text/plain` into clean, CSP-safe WYSIWYG
 * blocks (or Markdown string when clipboard carries Markdown syntax).
 */
export function parseClipboardArticle(
  rawHtml: string,
  rawPlain: string,
  doc: Document,
  options: { forcePlainText?: boolean } = {},
): ParsedPastePayload {
  if (options.forcePlainText) {
    return {
      kind: 'plain',
      blocks: plainTextToParagraphBlocks(rawPlain, doc),
      extractedTitle: null,
      hasFormatting: Boolean(rawHtml.trim()) || looksLikeMarkdownArticle(rawPlain),
    }
  }

  const trimmedHtml = rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:o|w|m|v):[^>]*>/gi, '')
    .replace(/<xml[\s\S]*?<\/xml>/gi, '')
    .trim()

  if (trimmedHtml && typeof DOMParser !== 'undefined') {
    const parsed = new DOMParser().parseFromString(trimmedHtml, 'text/html')
    if (!isPlainCodeWrapperHtml(parsed.body) || !looksLikeMarkdownArticle(rawPlain)) {
      const blocks: HTMLElement[] = []
      collectBlocksFromContainer(parsed.body, doc, blocks)
      if (blocks.length > 0) {
        let extractedTitle: string | null = null
        let titleSliceCount = 1
        if (blocks.length >= 2 && blocks[0]!.tagName === 'H1') {
          extractedTitle = (blocks[0]!.textContent || '').trim() || null
        }
        else if (blocks.length >= 3 && blocks[0]!.tagName === 'HR' && blocks[1]!.tagName === 'H1') {
          extractedTitle = (blocks[1]!.textContent || '').trim() || null
          titleSliceCount = 2
        }
        const hasRichMarkup = blocks.some(block => block.tagName !== 'P' || Boolean(block.querySelector('strong,em,s,code,a,span[data-font-size],span[data-font-family]')))
          || blocks.length > 1
        return {
          kind: 'rich-html',
          blocks,
          extractedTitle,
          titleSliceCount,
          hasFormatting: hasRichMarkup,
        }
      }
    }
  }

  if (looksLikeMarkdownArticle(rawPlain)) {
    const normalizedMd = rawPlain.replace(/\r\n?/g, '\n').trim()
    const { title, body, leadingRule } = extractMarkdownLeadingTitle(normalizedMd)
    const renderedHtml = fromMarkdown(normalizedMd, {
      fontSizes: true,
      defaultFontSize: DEFAULT_BLOG_FONT_SIZE,
      fontFamilies: true,
      defaultFontFamily: DEFAULT_BLOG_FONT_FAMILY,
      inlineStyles: false,
    })
    const mdBlocks: HTMLElement[] = []
    if (renderedHtml && typeof DOMParser !== 'undefined') {
      const parsedMd = new DOMParser().parseFromString(renderedHtml, 'text/html')
      collectBlocksFromContainer(parsedMd.body, doc, mdBlocks)
    }
    return {
      kind: 'markdown',
      blocks: mdBlocks.length > 0 ? mdBlocks : plainTextToParagraphBlocks(rawPlain, doc),
      markdown: normalizedMd,
      extractedTitle: title && body ? title : null,
      titleSliceCount: leadingRule ? 2 : 1,
      hasFormatting: true,
    }
  }

  return {
    kind: 'plain',
    blocks: plainTextToParagraphBlocks(rawPlain, doc),
    extractedTitle: null,
    hasFormatting: false,
  }
}

function findTopLevelBlock(node: Node | null, surface: HTMLElement): HTMLElement | null {
  let current: Node | null = node
  while (current && current !== surface) {
    if (current.parentNode === surface && current.nodeType === 1)
      return current as HTMLElement
    current = current.parentNode
  }
  return null
}

function isBlockVisuallyEmpty(el: HTMLElement): boolean {
  if (el.tagName === 'HR' || el.querySelector('img,hr,table')) return false
  return (el.textContent || '').replace(/\u200B/g, '').trim() === ''
}

function placeCaretAtEnd(node: Node, surface: HTMLElement): void {
  const doc = surface.ownerDocument
  const sel = doc.defaultView?.getSelection()
  if (!sel) return
  const range = doc.createRange()
  if (node.nodeType === 1 && (node as Element).tagName === 'HR') {
    const next = node.nextSibling
    if (next) {
      range.selectNodeContents(next)
      range.collapse(true)
    }
    else {
      const p = doc.createElement('p')
      p.appendChild(doc.createElement('br'))
      surface.appendChild(p)
      range.setStart(p, 0)
      range.collapse(true)
    }
  }
  else {
    range.selectNodeContents(node)
    range.collapse(false)
  }
  sel.removeAllRanges()
  sel.addRange(range)
}

export function commitWysiwygEditorChange(editor: WysiwygEditorInstance): void {
  const internal = editor as unknown as { commitChange?: (immediate: boolean) => void }
  if (typeof internal.commitChange === 'function') {
    internal.commitChange(true)
  }
  else {
    editor.surface.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }))
  }
}

/**
 * Insert top-level blocks into `editor.surface` without nesting `<p>`, `<h2>`,
 * `<ul>`, or `<blockquote>` inside an existing `<p>` element.
 */
export function insertBlocksIntoEditor(editor: WysiwygEditorInstance, rawBlocks: HTMLElement[]): void {
  if (!rawBlocks.length) return
  const surface = editor.surface
  const doc = surface.ownerDocument
  const internal = editor as unknown as { ensureActiveRange?: () => Range | null }
  const resolveRange = (): Range | null => {
    if (typeof internal.ensureActiveRange === 'function')
      return internal.ensureActiveRange()
    const sel = doc.defaultView?.getSelection()
    if (sel && sel.rangeCount > 0 && surface.contains(sel.getRangeAt(0).commonAncestorContainer))
      return sel.getRangeAt(0)
    const r = doc.createRange()
    r.selectNodeContents(surface)
    r.collapse(false)
    return r
  }
  if (!resolveRange()) return

  // Update the current history entry's selection bookmark before mutating the DOM
  // so Cmd+Z and the post-paste format toggle restore the exact replaced selection.
  commitWysiwygEditorChange(editor)
  const range = resolveRange()
  if (!range) return

  range.deleteContents()
  const blocks = rawBlocks.map(block => block.cloneNode(true) as HTMLElement)
  const currentBlock = findTopLevelBlock(range.startContainer, surface)

  // Single simple paragraph pasted mid-line: splice its inline children smoothly.
  if (blocks.length === 1 && blocks[0]!.tagName === 'P' && currentBlock && !isBlockVisuallyEmpty(currentBlock) && currentBlock.tagName !== 'PRE') {
    const fragment = doc.createDocumentFragment()
    let lastInline: Node | null = null
    for (const child of Array.from(blocks[0]!.childNodes)) {
      lastInline = child
      fragment.appendChild(child)
    }
    range.insertNode(fragment)
    if (lastInline) {
      const after = doc.createRange()
      after.setStartAfter(lastInline)
      after.collapse(true)
      const sel = doc.defaultView?.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(after)
    }
    commitWysiwygEditorChange(editor)
    return
  }

  if (editor.isEmpty() || !currentBlock) {
    if (editor.isEmpty()) surface.replaceChildren()
    for (const block of blocks) surface.appendChild(block)
    placeCaretAtEnd(blocks[blocks.length - 1]!, surface)
    commitWysiwygEditorChange(editor)
    return
  }

  if (isBlockVisuallyEmpty(currentBlock)) {
    const anchor = currentBlock.nextSibling
    currentBlock.remove()
    for (const block of blocks) surface.insertBefore(block, anchor)
    placeCaretAtEnd(blocks[blocks.length - 1]!, surface)
    commitWysiwygEditorChange(editor)
    return
  }

  // Split non-empty currentBlock into before-caret and after-caret siblings.
  const tailRange = doc.createRange()
  tailRange.setStart(range.startContainer, range.startOffset)
  tailRange.setEndAfter(currentBlock.lastChild ?? currentBlock)
  const tailFragment = tailRange.extractContents()
  const tailClone = doc.createElement(currentBlock.tagName.toLowerCase())
  tailClone.appendChild(tailFragment)

  const insertBeforeNode = currentBlock.nextSibling
  if (isBlockVisuallyEmpty(currentBlock)) currentBlock.remove()

  for (const block of blocks)
    surface.insertBefore(block, insertBeforeNode)

  if (!isBlockVisuallyEmpty(tailClone))
    surface.insertBefore(tailClone, insertBeforeNode)

  placeCaretAtEnd(blocks[blocks.length - 1]!, surface)
  commitWysiwygEditorChange(editor)
}
