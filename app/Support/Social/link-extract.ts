/**
 * Shared link detection and link-card caption helpers used by both Composer
 * (browser) and publishing services (server).
 *
 * Keep this module pure and free of Node/DB imports so client bundles share
 * the exact same URL detection rules as the server.
 */

const LINK_PATTERN = /\bhttps?:\/\/[^\s<>'"]+|(?<![@\w./-])(?:[a-z0-9-]+\.)+(?:(?:com|co|org|net)\.[a-z]{2}|com|org|net|io|dev|app|co|social|blog|ai|me|info|xyz|tv|fm|ph|uk|us|de|fr|jp|ca|au|nl|ch|se|no|es|it|sg|nz|eu|news|press|pub|site|tech|gg)\b(?:\/[^\s<>'"]*)?/gi

const TRAILING_PUNCTUATION = /[.,;:!?\]}'"]+$/

export interface ExtractedLink {
  /** Exact matched substring inside the source text (may omit scheme). */
  raw: string
  /** Normalized http/https URL suitable for fetching and embeds. */
  url: string
}

/**
 * Networks whose publishing API attaches a dedicated rich link card (`external`
 * / `article`) without requiring the raw URL to remain in the post caption.
 */
export const LINK_CARD_NATIVE_PROVIDERS = ['bluesky', 'linkedin'] as const

/**
 * Networks whose link card preview is scraped from a URL inside the post text
 * itself (no separate link-card API field, or awaiting upstream driver support).
 */
export const LINK_CARD_TEXT_PROVIDERS = ['twitter', 'mastodon', 'threads'] as const

export function needsLinkInBody(provider: string): boolean {
  return provider === 'twitter' || provider === 'mastodon' || provider === 'threads'
}

function stripBalancedTrailingParens(value: string): string {
  let result = value
  while (result.endsWith(')')) {
    const opens = (result.match(/\(/g) || []).length
    const closes = (result.match(/\)/g) || []).length
    if (closes > opens) result = result.slice(0, -1)
    else break
  }
  return result
}

function trimLinkMatch(match: string): string {
  let current = match
  while (true) {
    const stripped = stripBalancedTrailingParens(current.replace(TRAILING_PUNCTUATION, ''))
    if (stripped === current) return stripped
    current = stripped
  }
}

function normalizeHttpUrl(candidate: string): string | null {
  const value = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null
    return parsed.href
  }
  catch {
    return null
  }
}

/** Extract the first public-looking link from post text (full URL or bare domain). */
export function extractFirstLink(text: string): ExtractedLink | null {
  const source = String(text ?? '')
  for (const match of source.matchAll(LINK_PATTERN)) {
    const raw = trimLinkMatch(match[0])
    if (!raw) continue
    const url = normalizeHttpUrl(raw)
    if (url) return { raw, url }
  }
  return null
}

/** Normalize a URL for loose equality checks (ignore scheme case and trailing slash). */
function comparableUrl(value: string): string {
  try {
    const parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const pathname = parsed.pathname.replace(/\/+$/, '')
    return `${host}${pathname}${parsed.search}`
  }
  catch {
    return value.trim().toLowerCase().replace(/\/+$/, '')
  }
}

/** True when `text` already contains a link pointing to `uri`. */
export function textContainsLink(text: string, uri: string): boolean {
  const target = comparableUrl(uri)
  if (!target) return false
  for (const match of String(text ?? '').matchAll(LINK_PATTERN)) {
    const raw = trimLinkMatch(match[0])
    if (raw && comparableUrl(raw) === target) return true
  }
  return false
}

/**
 * Remove the raw URL from a caption while preserving clean line breaks and
 * spacing (used when keeping a rich link card without a raw URL in the body).
 */
export function stripLinkFromText(text: string, rawOrUrl: string): string {
  const source = String(text ?? '')
  if (!source) return ''
  const target = comparableUrl(rawOrUrl)
  let removed = false
  let next = source

  // Prefer replacing the exact raw match found by the link extractor so
  // bare domains and canonicalized URLs both strip cleanly.
  for (const match of source.matchAll(LINK_PATTERN)) {
    const raw = trimLinkMatch(match[0])
    if (!raw) continue
    if (raw === rawOrUrl || comparableUrl(raw) === target) {
      const start = match.index ?? 0
      next = `${source.slice(0, start)}${source.slice(start + raw.length)}`
      removed = true
      break
    }
  }

  if (!removed && rawOrUrl && source.includes(rawOrUrl))
    next = source.replace(rawOrUrl, '')

  return next
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Ensure `uri` is present in `text` for networks (X, Mastodon, Threads) that
 * generate link cards by scraping a URL from the post body.
 */
export function ensureLinkInText(text: string, uri: string): string {
  const cleanText = String(text ?? '').trim()
  const cleanUri = String(uri ?? '').trim()
  if (!cleanUri) return cleanText
  if (textContainsLink(cleanText, cleanUri)) return cleanText
  return cleanText ? `${cleanText}\n\n${cleanUri}` : cleanUri
}
