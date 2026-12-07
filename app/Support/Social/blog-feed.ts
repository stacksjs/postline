import { createHash } from 'node:crypto'
import { XMLParser, XMLValidator } from '@stacksjs/ts-xml'
import { UserFacingError } from '../Http/user-error'
import { workspaceQueueValidation, workspaceText } from '../Localization/workspace'
import { stripHtml } from './text'
import { isPublicBase } from './uploads'

export interface BlogFeedEntry {
  key: string
  title: string
  url: string | null
  authorName: string | null
  summary: string
  bodyText: string
  imageUrl: string | null
  tags: string[]
  readingMinutes: number
  publishedAt: string
}

export interface ParsedBlogFeed {
  feedUrl: string
  siteUrl: string
  title: string
  description: string | null
  authorName: string | null
  iconUrl: string | null
  items: BlogFeedEntry[]
}

export interface OpmlOutline {
  name: string
  feedUrl: string
  siteUrl: string | null
  category: string | null
}

type XmlNode = Record<string, XmlNode[] | Record<string, string> | string>

interface FeedElement {
  name: string
  attributes: Record<string, string>
  children: XmlNode[]
}

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  trimValues: false,
  cdataPropName: '#cdata',
})

export function normalizeBlogInputUrl(value: unknown): URL {
  const raw = typeof value === 'string' ? value.trim() : ''
  const withScheme = /^https?:\/\//i.test(raw) ? raw : (raw && !raw.includes(' ') && raw.includes('.') ? `https://${raw}` : raw)
  const url = withScheme.length <= 2048 ? URL.parse(withScheme) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || !isPublicBase(url.origin))
    throw new UserFacingError(workspaceQueueValidation.feedAddress)
  url.hash = ''
  if (url.href.length > 2048) throw new UserFacingError(workspaceQueueValidation.feedAddressLength)
  return url
}

function cleanLink(value: unknown, base: URL): string | null {
  const input = typeof value === 'string' ? value.trim() : ''
  const url = input ? URL.parse(input, base) : null
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
    && url.href.length <= 2048 && isPublicBase(url.origin)
    ? url.href
    : null
}

function safeCodePoint(code: number): string {
  return Number.isSafeInteger(code) && code > 0 && code <= 0x10FFFF && (code < 0xD800 || code > 0xDFFF)
    ? String.fromCodePoint(code)
    : ''
}

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, '\'')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function readableBody(raw: string): string {
  const text = decodeHtmlEntities(String(raw || ''))
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|pre|tr|section|article)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
  return text.slice(0, 12_000)
}

function estimateReadingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.min(60, Math.round(words / 220)))
}

function normalizePublishedAt(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (raw) {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 19).replace('T', ' ')
  }
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

function normalizeTags(rawTags: unknown[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of rawTags) {
    const clean = stripHtml(String(raw ?? '')).replace(/\s+/g, ' ').trim().slice(0, 48)
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= 12) break
  }
  return out
}

function firstImageFromHtml(html: string, base: URL): string | null {
  const match = /<img[^>]+src\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(html)
  return cleanLink(match?.[1] || match?.[2] || '', base)
}

function elements(nodes: XmlNode[], name?: string): FeedElement[] {
  return nodes.flatMap((node) => {
    const entry = Object.entries(node)[0]
    if (!entry || entry[0].startsWith('#') || entry[0].startsWith('?') || !Array.isArray(entry[1])) return []
    const localName = entry[0].slice(entry[0].lastIndexOf(':') + 1)
    if (name !== undefined && name !== localName) return []
    return [{ name: localName, attributes: (node[':@'] as Record<string, string> | undefined) ?? {}, children: entry[1] }]
  })
}

function rawElementText(nodes: XmlNode[]): string {
  return nodes.map((node) => {
    const entry = Object.entries(node)[0]
    if (!entry) return ''
    const [name, value] = entry
    if ((name === '#text' || name === '#cdata') && typeof value === 'string') return value
    return Array.isArray(value) ? rawElementText(value) : ''
  }).join('')
}

function text(node: FeedElement | undefined, name?: string): string {
  if (!node) return ''
  if (name !== undefined) return text(elements(node.children, name)[0])
  return rawElementText(node.children).trim()
}

function baseOf(element: FeedElement | undefined, base: URL): URL {
  return URL.parse(element?.attributes['xml:base'] || '', base) || base
}

function makeEntry(input: {
  id: string
  title: string
  url: string | null
  authorName: string | null
  summary: string
  bodyText: string
  imageUrl: string | null
  tags: string[]
  publishedAt: string
}): BlogFeedEntry | null {
  const identity = input.id.trim() || input.url
  const title = stripHtml(input.title.slice(0, 2048)).replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!identity || (!title && !input.url)) return null
  const body = (input.bodyText || input.summary || title).slice(0, 12_000)
  const summary = (input.summary || body.replace(/\s+/g, ' ')).trim().slice(0, 500)
  return {
    key: createHash('sha256').update(identity).digest('hex'),
    title: title || workspaceText('workspace.timeline.untitledPost'),
    url: input.url,
    authorName: input.authorName ? stripHtml(input.authorName).replace(/\s+/g, ' ').trim().slice(0, 120) : null,
    summary,
    bodyText: body,
    imageUrl: input.imageUrl,
    tags: input.tags,
    readingMinutes: estimateReadingMinutes(body),
    publishedAt: input.publishedAt,
  }
}

function parseJsonBlogFeed(source: string, feedUrl: URL): ParsedBlogFeed {
  let doc: Record<string, unknown>
  try { doc = JSON.parse(source) as Record<string, unknown> }
  catch { throw new UserFacingError(workspaceQueueValidation.feedJson) }
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.items))
    throw new UserFacingError(workspaceQueueValidation.feedFormat)

  const siteUrl = cleanLink(doc.home_page_url, feedUrl) || `${feedUrl.origin}/`
  const base = URL.parse(siteUrl) || feedUrl
  const authors = Array.isArray(doc.authors) ? doc.authors : []
  const defaultAuthor = typeof (authors[0] as any)?.name === 'string'
    ? String((authors[0] as any).name).trim()
    : (typeof (doc.author as any)?.name === 'string' ? String((doc.author as any).name).trim() : null)

  const seen = new Set<string>()
  const items: BlogFeedEntry[] = []
  for (const raw of (doc.items as unknown[]).slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue
    const rec = raw as Record<string, unknown>
    const link = cleanLink(rec.url || rec.external_url, base)
    const contentHtml = typeof rec.content_html === 'string' ? rec.content_html : ''
    const contentText = typeof rec.content_text === 'string' && rec.content_text.trim()
      ? rec.content_text.trim()
      : (contentHtml ? readableBody(contentHtml) : '')
    const summary = typeof rec.summary === 'string' && rec.summary.trim()
      ? stripHtml(rec.summary).replace(/\s+/g, ' ').trim()
      : contentText.replace(/\s+/g, ' ').trim().slice(0, 360)
    const rawAuthors = Array.isArray(rec.authors) ? rec.authors : []
    const authorName = (typeof (rawAuthors[0] as any)?.name === 'string' ? String((rawAuthors[0] as any).name) : null)
      || (typeof (rec.author as any)?.name === 'string' ? String((rec.author as any).name) : null)
      || defaultAuthor
    const imageUrl = cleanLink(rec.image || rec.banner_image, base) || (contentHtml ? firstImageFromHtml(contentHtml, base) : null)
    const entry = makeEntry({
      id: typeof rec.id === 'string' ? rec.id : '',
      title: typeof rec.title === 'string' ? rec.title : summary.slice(0, 120),
      url: link,
      authorName,
      summary,
      bodyText: contentText || summary,
      imageUrl,
      tags: normalizeTags(Array.isArray(rec.tags) ? rec.tags : []),
      publishedAt: normalizePublishedAt(rec.date_published || rec.date_modified),
    })
    if (entry && !seen.has(entry.key)) {
      seen.add(entry.key)
      items.push(entry)
    }
  }

  return {
    feedUrl: feedUrl.href,
    siteUrl,
    title: stripHtml(typeof doc.title === 'string' ? doc.title : feedUrl.hostname).trim().slice(0, 120) || feedUrl.hostname,
    description: typeof doc.description === 'string' ? stripHtml(doc.description).trim().slice(0, 400) : null,
    authorName: defaultAuthor ? defaultAuthor.slice(0, 120) : null,
    iconUrl: cleanLink(doc.icon || doc.favicon, base),
    items,
  }
}

function parseXmlBlogFeed(source: string, feedUrl: URL): ParsedBlogFeed {
  const validation = XMLValidator(source, { allowDoctype: false })
  if (validation !== true) {
    throw new UserFacingError(validation.err.code === 'DisallowedDoctype'
      ? workspaceQueueValidation.feedDocumentType
      : workspaceQueueValidation.feedXml)
  }
  let roots: FeedElement[]
  try { roots = elements(xmlParser.parse(source)) }
  catch { throw new UserFacingError(workspaceQueueValidation.feedXml) }
  const root = roots[0]
  if (!root) throw new UserFacingError(workspaceQueueValidation.feedEmpty)
  if (roots.length !== 1) throw new UserFacingError(workspaceQueueValidation.feedXml)
  const rootBase = baseOf(root, feedUrl)

  const seen = new Set<string>()
  const items: BlogFeedEntry[] = []

  if (root.name === 'feed') {
    const altLink = elements(root.children, 'link').find(node => Object.hasOwn(node.attributes, 'href')
      && (node.attributes.rel === undefined || node.attributes.rel === 'alternate'))
    const siteUrl = cleanLink(altLink?.attributes.href || '', baseOf(altLink, rootBase)) || `${feedUrl.origin}/`
    const siteBase = URL.parse(siteUrl) || rootBase
    const feedAuthor = text(elements(root.children, 'author')[0], 'name') || null

    for (const entryNode of elements(root.children, 'entry').slice(0, 60)) {
      const entryBase = baseOf(entryNode, rootBase)
      const linkNode = elements(entryNode.children, 'link').find(node => Object.hasOwn(node.attributes, 'href')
        && (node.attributes.rel === undefined || node.attributes.rel === 'alternate'))
      const link = cleanLink(linkNode?.attributes.href || '', baseOf(linkNode, entryBase))
      const rawContent = text(entryNode, 'content') || text(entryNode, 'summary')
      const summaryRaw = text(entryNode, 'summary') || rawContent
      const bodyText = readableBody(rawContent)
      const summary = stripHtml(decodeHtmlEntities(summaryRaw)).replace(/\s+/g, ' ').trim().slice(0, 360)
      const authorName = text(elements(entryNode.children, 'author')[0], 'name') || feedAuthor
      const tags = normalizeTags(elements(entryNode.children, 'category').map(c => c.attributes.term || c.attributes.label || text(c)))
      const imageUrl = firstImageFromHtml(decodeHtmlEntities(rawContent), entryBase)
      const entry = makeEntry({
        id: text(entryNode, 'id'),
        title: text(entryNode, 'title') || summary.slice(0, 120),
        url: link,
        authorName,
        summary,
        bodyText,
        imageUrl,
        tags,
        publishedAt: normalizePublishedAt(text(entryNode, 'published') || text(entryNode, 'updated')),
      })
      if (entry && !seen.has(entry.key)) {
        seen.add(entry.key)
        items.push(entry)
      }
    }

    return {
      feedUrl: feedUrl.href,
      siteUrl,
      title: stripHtml(text(root, 'title') || feedUrl.hostname).trim().slice(0, 120) || feedUrl.hostname,
      description: stripHtml(text(root, 'subtitle')).trim().slice(0, 400) || null,
      authorName: feedAuthor ? feedAuthor.slice(0, 120) : null,
      iconUrl: cleanLink(text(root, 'icon') || text(root, 'logo'), siteBase),
      items,
    }
  }

  const channel = root.name === 'rss' ? elements(root.children, 'channel')[0] : root.name === 'RDF' ? root : undefined
  if (!channel) throw new UserFacingError(workspaceQueueValidation.feedFormat)
  const channelBase = channel === root ? rootBase : baseOf(channel, rootBase)
  const siteUrl = cleanLink(text(channel, 'link'), channelBase) || `${feedUrl.origin}/`
  const siteBase = URL.parse(siteUrl) || channelBase
  const imageNode = elements(channel.children, 'image')[0]
  const iconUrl = cleanLink(text(imageNode, 'url'), siteBase)

  for (const itemNode of elements(channel.children, 'item').slice(0, 60)) {
    const itemBase = baseOf(itemNode, channelBase)
    const guid = elements(itemNode.children, 'guid')[0]
    const anchor = elements(itemNode.children, 'link')[0]
    const permalink = guid && guid.attributes.isPermaLink !== 'false' ? cleanLink(text(guid), baseOf(guid, itemBase)) : null
    const link = cleanLink(text(anchor), baseOf(anchor, itemBase)) || permalink
    const encoded = text(itemNode, 'encoded')
    const desc = text(itemNode, 'description')
    const bodySource = encoded || desc
    const bodyText = readableBody(bodySource)
    const summary = stripHtml(decodeHtmlEntities(desc || bodyText)).replace(/\s+/g, ' ').trim().slice(0, 360)
    const authorName = text(itemNode, 'creator') || text(itemNode, 'author') || null
    const enclosure = elements(itemNode.children, 'enclosure')[0]
    const mediaContent = elements(itemNode.children, 'content').find(c => c.attributes.url)
    const imageUrl = cleanLink(enclosure?.attributes.url || mediaContent?.attributes.url || '', itemBase)
      || firstImageFromHtml(decodeHtmlEntities(bodySource), itemBase)
    const tags = normalizeTags(elements(itemNode.children, 'category').map(c => text(c)))
    const entry = makeEntry({
      id: text(guid),
      title: text(itemNode, 'title') || summary.slice(0, 120),
      url: link,
      authorName,
      summary,
      bodyText,
      imageUrl,
      tags,
      publishedAt: normalizePublishedAt(text(itemNode, 'pubDate') || text(itemNode, 'date')),
    })
    if (entry && !seen.has(entry.key)) {
      seen.add(entry.key)
      items.push(entry)
    }
  }

  return {
    feedUrl: feedUrl.href,
    siteUrl,
    title: stripHtml(text(channel, 'title') || feedUrl.hostname).trim().slice(0, 120) || feedUrl.hostname,
    description: stripHtml(text(channel, 'description')).trim().slice(0, 400) || null,
    authorName: items.find(i => i.authorName)?.authorName || null,
    iconUrl,
    items,
  }
}

export function looksLikeBlogFeed(contentType: string, source: string): boolean {
  const ct = contentType.toLowerCase()
  const trimmed = source.trim()
  if (ct.includes('rss') || ct.includes('atom') || ct.includes('feed+json') || ct.includes('xml'))
    return trimmed.startsWith('<') || trimmed.startsWith('{')
  if (trimmed.startsWith('{') && trimmed.includes('"items"')) return true
  if (/^<\?xml|^<rss[\s>]|^<feed[\s>]|^<rdf:RDF[\s>]/i.test(trimmed)) return true
  return false
}

export function parseBlogFeed(bytes: Uint8Array, feedUrl: URL): ParsedBlogFeed {
  const source = new TextDecoder().decode(bytes).trim()
  if (!source) throw new UserFacingError(workspaceQueueValidation.feedEmpty)
  return source.startsWith('{') ? parseJsonBlogFeed(source, feedUrl) : parseXmlBlogFeed(source, feedUrl)
}

export function discoverBlogFeedLinks(html: string, base: URL): string[] {
  const found: Array<{ url: string, priority: number }> = []
  const seen = new Set<string>()
  for (const match of html.matchAll(/<link\b([^>]+)>/gi)) {
    const attrs = match[1] || ''
    const rel = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
    const relTokens = (rel?.[1] || rel?.[2] || '').toLowerCase().split(/\s+/)
    if (!relTokens.includes('alternate')) continue
    const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
    const type = (typeMatch?.[1] || typeMatch?.[2] || '').toLowerCase()
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
    const href = cleanLink(hrefMatch?.[1] || hrefMatch?.[2] || '', base)
    if (!href || seen.has(href)) continue
    if (type.includes('feed+json') || type.includes('json')) {
      seen.add(href)
      found.push({ url: href, priority: 1 })
    }
    else if (type.includes('rss+xml') || type.includes('atom+xml') || type.includes('xml')) {
      seen.add(href)
      found.push({ url: href, priority: 2 })
    }
  }
  return found.sort((a, b) => a.priority - b.priority).map(entry => entry.url)
}

export function buildCandidateFeedUrls(pageUrl: URL, discovered: string[]): string[] {
  const cleanPath = pageUrl.pathname.replace(/\/+$/, '')
  const raw = [
    ...discovered,
    ...(cleanPath && cleanPath !== '/' ? [`${pageUrl.origin}${cleanPath}/feed.json`, `${pageUrl.origin}${cleanPath}/feed.xml`] : []),
    `${pageUrl.origin}/blog/feed.json`,
    `${pageUrl.origin}/blog/feed.xml`,
    `${pageUrl.origin}/feed.json`,
    `${pageUrl.origin}/feed.xml`,
    `${pageUrl.origin}/rss.xml`,
    `${pageUrl.origin}/atom.xml`,
  ]
  const seen = new Set<string>()
  return raw.filter((candidate) => {
    const valid = cleanLink(candidate, pageUrl)
    if (!valid || seen.has(valid)) return false
    seen.add(valid)
    return true
  })
}

const MAX_OPML_BYTES = 512 * 1024
const MAX_OPML_DEPTH = 16

export function parseOpml(xml: string): OpmlOutline[] {
  if (Buffer.byteLength(xml, 'utf8') > MAX_OPML_BYTES)
    throw new UserFacingError(workspaceQueueValidation.feedTooLarge)
  const validation = XMLValidator(xml, { allowDoctype: false })
  if (validation !== true) throw new UserFacingError(workspaceQueueValidation.feedXml)
  let roots: FeedElement[]
  try { roots = elements(xmlParser.parse(xml)) }
  catch { throw new UserFacingError(workspaceQueueValidation.feedXml) }
  const opml = roots[0]
  if (!opml || opml.name.toLowerCase() !== 'opml') throw new UserFacingError(workspaceQueueValidation.feedFormat)
  const body = elements(opml.children, 'body')[0]
  if (!body) return []

  const results: OpmlOutline[] = []
  const seen = new Set<string>()
  const walk = (nodes: XmlNode[], category: string | null, depth: number) => {
    if (depth > MAX_OPML_DEPTH || results.length >= 100) return
    for (const el of elements(nodes, 'outline')) {
      if (results.length >= 100) return
      const feedRaw = el.attributes.xmlUrl || el.attributes.xmlurl || ''
      const label = (el.attributes.title || el.attributes.text || '').trim()
      if (feedRaw) {
        try {
          const feedUrl = normalizeBlogInputUrl(feedRaw).href
          if (!seen.has(feedUrl)) {
            seen.add(feedUrl)
            const siteRaw = el.attributes.htmlUrl || el.attributes.htmlurl || ''
            const siteUrl = siteRaw ? cleanLink(siteRaw, new URL(feedUrl)) : null
            results.push({
              name: label.slice(0, 120) || new URL(feedUrl).hostname,
              feedUrl,
              siteUrl,
              category: category ? category.slice(0, 60) : null,
            })
          }
        }
        catch {
          // Skip invalid or private URLs in OPML safely.
        }
      }
      if (el.children.length) walk(el.children, feedRaw ? category : (label || category), depth + 1)
    }
  }
  walk(body.children, null, 0)
  return results.slice(0, 100)
}

function escapeXmlAttr(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function buildOpml(blogs: Array<{ name: string, feedUrl: string, siteUrl: string, category?: string | null }>): string {
  const outlines = blogs.map(blog =>
    `      <outline type="rss" text="${escapeXmlAttr(blog.name)}" title="${escapeXmlAttr(blog.name)}" xmlUrl="${escapeXmlAttr(blog.feedUrl)}" htmlUrl="${escapeXmlAttr(blog.siteUrl)}"${blog.category ? ` category="${escapeXmlAttr(blog.category)}"` : ''}/>`,
  ).join('\n')
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>Postline Followed Blogs</title>',
    `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
    '  </head>',
    '  <body>',
    '    <outline text="Followed Blogs" title="Followed Blogs">',
    outlines,
    '    </outline>',
    '  </body>',
    '</opml>',
    '',
  ].join('\n')
}
