/**
 * Read a page's title, description and image for a link card, and fit card
 * thumbnails to each network's upload requirements.
 *
 * The page is fetched through the guarded fetch: the address comes from a
 * person, and must not be able to reach this machine's own network.
 */
import { outboundUrlProblem } from '@stacksjs/security'
import { safeFetch, UnsafeUrlError } from '../Http/safe-fetch'
import { workspaceText } from '../Localization/workspace'
import { fitImage, suits } from './image-fit'
import { fetchRemoteImage } from './image-input'
import { extractFirstLink } from './link-extract'
import { MEDIA_RULES } from './media-rules'

const META_TAG_RE = /<meta\b[^>]*>/gi
const META_ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const TITLE_RE = /<title\b[^>]*>([\s\S]*?)<\/title>/i

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  quot: '"',
  apos: '\'',
  lt: '<',
  gt: '>',
  nbsp: ' ',
  mdash: '-',
  ndash: '-',
  rsquo: '\'',
  lsquo: '\'',
  rdquo: '"',
  ldquo: '"',
  hellip: '...',
}

export interface LinkPreview {
  url: string
  domain: string
  title: string
  description: string
  image?: string
}

export interface ResolvedExternalLink {
  uri: string
  title: string
  description?: string
  image?: string
}

function decodeHtml(value: string): string {
  return value
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (full, dec, hex, name) => {
      if (dec) {
        const code = Number.parseInt(dec, 10)
        return Number.isFinite(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : full
      }
      if (hex) {
        const code = Number.parseInt(hex, 16)
        return Number.isFinite(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : full
      }
      return NAMED_ENTITIES[String(name).toLowerCase()] ?? full
    })
    .replace(/\s+/g, ' ')
    .trim()
}

function absolutize(value: string | undefined, base: URL): string | undefined {
  if (!value) return undefined
  try {
    const resolved = new URL(value, base)
    if (resolved.href.length > 2048 || outboundUrlProblem(resolved.href, { allowHttp: true }))
      return undefined
    return resolved.href
  }
  catch {
    return undefined
  }
}

/** Pull the card fields out of a page's HTML (supports multiline tags and entity decoding). */
export function parseLinkPreview(html: string, url: URL): LinkPreview {
  const meta = new Map<string, string>()
  for (const [tag] of html.matchAll(META_TAG_RE)) {
    let key = ''
    let content = ''
    for (const match of tag.matchAll(META_ATTR_RE)) {
      const attr = String(match[1] || '').toLowerCase()
      const val = String(match[2] ?? match[3] ?? match[4] ?? '')
      if (attr === 'property' || attr === 'name') key = val.trim().toLowerCase()
      else if (attr === 'content') content = decodeHtml(val)
    }
    if (key && content && !meta.has(key)) meta.set(key, content)
  }

  const rawImage = meta.get('og:image:secure_url')
    || meta.get('og:image:url')
    || meta.get('og:image')
    || meta.get('twitter:image:src')
    || meta.get('twitter:image')

  return {
    url: url.toString(),
    domain: url.hostname.replace(/^www\./, ''),
    title: meta.get('og:title') || meta.get('twitter:title') || decodeHtml(html.match(TITLE_RE)?.[1] || '') || url.hostname,
    description: meta.get('og:description') || meta.get('description') || meta.get('twitter:description') || '',
    image: absolutize(rawImage, url),
  }
}

/** Fetch a page and read its card. Throws `UnsafeUrlError` with a message for the person who pasted the link. */
export async function fetchLinkPreview(address: string): Promise<LinkPreview> {
  // Modern sites often inline styles/scripts before Open Graph tags in <head>;
  // 500 KB covers large heads while still staying tightly bounded.
  const fetched = await safeFetch(address.trim(), {
    timeoutMs: 5000,
    maxBytes: 500_000,
    headers: {
      'accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      'user-agent': 'Postline/1.0 (+https://postline.app)',
    },
  })

  if (fetched.status < 200 || fetched.status >= 300)
    throw new UnsafeUrlError(workspaceText('workspace.fetchErrors.pageStatus', { status: fetched.status }))

  return parseLinkPreview(new TextDecoder().decode(fetched.bytes), fetched.url)
}

/**
 * Download and fit a link card's OG image to `provider`'s media rules (e.g.
 * shrinking > 1 MB images for Bluesky and converting WebP to JPEG for LinkedIn).
 * Best effort: returns `null` if the page or image cannot be read or fitted.
 */
export async function fetchLinkCardThumbnail(
  uri: string,
  provider: 'bluesky' | 'linkedin',
  preloadedImageUrl?: string,
): Promise<{ bytes: Uint8Array, mimeType: string } | null> {
  try {
    const imageUrl = preloadedImageUrl || (await fetchLinkPreview(uri)).image
    if (!imageUrl) return null
    const image = await fetchRemoteImage(imageUrl)
    if (!image) return null
    const rule = MEDIA_RULES[provider]
    if (!rule || suits(image, rule)) return image
    const network = provider === 'bluesky' ? 'Bluesky' : 'LinkedIn'
    const fitted = await fitImage(image, rule, network)
    return { bytes: fitted.bytes, mimeType: fitted.mimeType }
  }
  catch {
    return null
  }
}

/**
 * Resolve an external link card for a post when the client did not supply one
 * (for example, fast submit before preview debounce, scheduled/API posts, or
 * per-network text variants containing a link). Never throws.
 */
export async function resolveExternalLinkCard(
  text: string,
  existing: ResolvedExternalLink | undefined,
  hasMedia: boolean,
): Promise<ResolvedExternalLink | undefined> {
  if (hasMedia) return undefined
  if (existing?.uri && existing.title) return existing
  const found = extractFirstLink(text)
  if (!found) return undefined
  if (outboundUrlProblem(found.url, { allowHttp: true })) return undefined
  try {
    const preview = await fetchLinkPreview(found.url)
    return {
      uri: preview.url,
      title: preview.title,
      description: preview.description || undefined,
      image: preview.image,
    }
  }
  catch {
    return undefined
  }
}
