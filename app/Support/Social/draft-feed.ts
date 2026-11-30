import { createHash } from 'node:crypto'
import { XMLParser, XMLValidator } from '@stacksjs/ts-xml'
import { UserFacingError } from '../Http/user-error'
import { workspaceQueueValidation } from '../Localization/workspace'
import { stripHtml } from './text'
import { isPublicBase } from './uploads'

export interface DraftFeedItem {
  key: string
  title: string
  link: string | null
}

export function feedAddress(value: unknown): URL {
  const input = typeof value === 'string' ? value.trim() : ''
  const url = input.length <= 2048 ? URL.parse(input) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || !isPublicBase(url.origin))
    throw new UserFacingError(workspaceQueueValidation.feedAddress)
  url.hash = ''
  if (url.href.length > 2048) throw new UserFacingError(workspaceQueueValidation.feedAddressLength)
  return url
}

function cleanLink(value: string, base: URL): string | null {
  const url = value ? URL.parse(value, base) : null
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
    && url.href.length <= 2048 && isPublicBase(url.origin) ? url.href : null
}

function item(id: string, title: string, link: string | null): DraftFeedItem | null {
  const identity = id.trim() || link
  const name = stripHtml(title.slice(0, 2048)).replace(/\s+/g, ' ').trim().slice(0, 160)
  if (!identity || (!name && !link)) return null
  return { key: createHash('sha256').update(identity).digest('hex'), title: name || 'New feed item', link }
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

function elements(nodes: XmlNode[], name?: string): FeedElement[] {
  return nodes.flatMap((node) => {
    const entry = Object.entries(node)[0]
    if (!entry || entry[0].startsWith('#') || entry[0].startsWith('?') || !Array.isArray(entry[1])) return []
    const localName = entry[0].slice(entry[0].lastIndexOf(':') + 1)
    if (name !== undefined && name !== localName) return []
    return [{ name: localName, attributes: (node[':@'] as Record<string, string> | undefined) ?? {}, children: entry[1] }]
  })
}

function elementText(nodes: XmlNode[]): string {
  return nodes.map((node) => {
    const entry = Object.entries(node)[0]
    if (!entry) return ''
    const [name, value] = entry
    if (name === '#text' && typeof value === 'string') return value
    return Array.isArray(value) ? elementText(value) : ''
  }).join('')
}

function text(node: FeedElement | undefined, name?: string): string {
  if (!node) return ''
  if (name !== undefined) return text(elements(node.children, name)[0])
  return elementText(node.children).trim()
}

function baseOf(element: FeedElement | undefined, base: URL): URL {
  return URL.parse(element?.attributes['xml:base'] || '', base) || base
}

function xmlItems(source: string, base: URL): Array<DraftFeedItem | null> {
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
  const rootBase = baseOf(root, base)
  if (root.name === 'feed') {
    return elements(root.children, 'entry').map((entry) => {
      const link = elements(entry.children, 'link').find(node => Object.hasOwn(node.attributes, 'href')
        && (node.attributes.rel === undefined || node.attributes.rel === 'alternate'))
      return item(text(entry, 'id'), text(entry, 'title') || text(entry, 'summary'), cleanLink(link?.attributes.href || '', baseOf(link, baseOf(entry, rootBase))))
    })
  }
  const channel = root.name === 'rss' ? elements(root.children, 'channel')[0] : root.name === 'RDF' ? root : undefined
  if (!channel) throw new UserFacingError(workspaceQueueValidation.feedFormat)
  const channelBase = channel === root ? rootBase : baseOf(channel, rootBase)
  return elements(channel.children, 'item').map((entry) => {
    const guid = elements(entry.children, 'guid')[0]
    const anchor = elements(entry.children, 'link')[0]
    const guidUrl = text(guid)
    const permalink = guid?.attributes.isPermaLink !== 'false' && /^https?:\/\//i.test(guidUrl) ? guidUrl : ''
    const href = text(anchor) || permalink
    return item(guidUrl, text(entry, 'title') || text(entry, 'description'), cleanLink(href, baseOf(anchor, baseOf(entry, channelBase))))
  })
}

function jsonItems(source: string, base: URL): Array<DraftFeedItem | null> {
  let feed: { version?: unknown, items?: unknown }
  try { feed = JSON.parse(source) }
  catch { throw new UserFacingError(workspaceQueueValidation.feedJson) }
  if (typeof feed?.version !== 'string' || !/^https:\/\/jsonfeed\.org\/version\/1(?:\.1)?$/.test(feed.version) || !Array.isArray(feed.items))
    throw new UserFacingError(workspaceQueueValidation.feedFormat)
  return feed.items.map((entry) => {
    if (!entry || typeof entry !== 'object') return null
    const value = (key: string) => typeof entry[key] === 'string' ? entry[key] : ''
    return item(value('id'), value('title') || value('summary') || value('content_text'), cleanLink(value('url') || value('external_url'), base))
  })
}

export function parseDraftFeed(bytes: Uint8Array, url: URL): DraftFeedItem[] {
  const source = new TextDecoder().decode(bytes).trim()
  const items = source.startsWith('{') ? jsonItems(source, url) : xmlItems(source, url)
  const seen = new Set<string>()
  return items.filter((entry): entry is DraftFeedItem => {
    if (!entry || seen.has(entry.key)) return false
    seen.add(entry.key)
    return true
  })
}
