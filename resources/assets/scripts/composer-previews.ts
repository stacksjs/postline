import type { ComposerPreviewImage } from '../../functions/composer-preview'
import type { ComposerTarget } from '../../functions/composer-targets'
import type { ComposerLinkPreview, ComposerSegment } from '../../functions/composer-thread'
import type { QueueEditView } from '../../../app/Services/Social/QueueService'
import { stripBlogFontMarkers } from '../../../app/Support/Social/blog-markdown'
import { countText, textWithinLimit } from '../../../app/Support/Social/count-text'
import { providerIcon, providerLabel } from '../../functions/networks'
import { formatHandle } from '../../functions/social-client'
import { requestJson } from '../../functions/postline-client'
import { ensureLinkInText, firstComposerLink, needsLinkInBody, textContainsLink } from '../../functions/composer-thread'

export async function fetchBlogPreview(texts: string[], signal: AbortSignal): Promise<ReadonlyMap<string, string>> {
  const bodies = [...new Set(texts.map(text => text.trim()).filter(Boolean))]
  if (!bodies.length) return new Map()
  const { data } = await requestJson('/api/postline/blog/preview', {
    method: 'POST', body: JSON.stringify({ bodies }), signal,
  }) as { data: { html: string[] } }
  return new Map(bodies.map((body, index) => [body, data.html[index]!]))
}

/** A link's preview card, asked for once however often the composer redraws it. */
async function fetchLinkPreview(url: string): Promise<Record<string, unknown>> {
  const endpoint = `/api/postline/bluesky/link-preview?url=${encodeURIComponent(url)}`
  const preview = window.stx.cachedQuery<Record<string, unknown> | null>(endpoint, {
    scope: false,
    staleTime: 30_000,
    load: async ({ signal }) => (await requestJson(endpoint, { signal }, 'Could not render link preview.')).data,
  })
  const data = await preview.load()
  if (!data) throw new Error(preview.error() || 'Could not render link preview.')
  return data
}

export type PreviewLayoutKind = 'editorial' | 'twitter' | 'mastodon' | 'bluesky' | 'linkedin' | 'instagram' | 'threads' | 'reddit'

function previewLayoutFor(provider: string): PreviewLayoutKind {
  switch (provider) {
    case 'blog':
    case 'opentimes':
      return 'editorial'
    case 'twitter':
    case 'mastodon':
    case 'bluesky':
    case 'linkedin':
    case 'instagram':
    case 'threads':
    case 'reddit':
      return provider
    default:
      return 'bluesky'
  }
}

function avatarToneFor(layout: PreviewLayoutKind): string {
  switch (layout) {
    case 'twitter': return 'bg-net-x text-on-solid rounded-full'
    case 'mastodon': return 'bg-net-mastodon text-on-solid rounded-xl'
    case 'instagram': return 'bg-net-instagram text-on-solid rounded-full'
    case 'bluesky':
    case 'linkedin': return 'bg-net-bluesky text-on-solid rounded-full'
    default: return 'bg-accent text-on-accent rounded-full'
  }
}

function estimateReadMinutes(texts: readonly string[]): number {
  const combined = stripBlogFontMarkers(texts.join(' ')).trim()
  if (!combined) return 1
  const words = combined.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.ceil(words / 200))
}

export function composerPreviewCards(input: {
  networks: readonly ComposerTarget[]
  segments: readonly ComposerSegment[]
  variants: Readonly<Record<string, string>>
  images: readonly ComposerPreviewImage[]
  hasVideo?: boolean
  title: string
  spoiler: string
  blogHtml: ReadonlyMap<string, string>
  authorName?: string
  articleLabel?: string
  reddit?: {
    subreddit?: string
    kind?: string
    url?: string
    flairText?: string
    nsfw?: boolean
    spoiler?: boolean
  }
}) {
  const fallbackEditorial = input.networks.length === 0
  const targets: readonly ComposerTarget[] = fallbackEditorial
    ? [{
        key: 'blog',
        provider: 'blog',
        connected: true,
        canPublish: true,
        handle: null,
        characterLimit: 0,
        authStatus: 'connected',
        account: null,
        multi: false,
      }]
    : input.networks
  const workspaceAuthor = input.authorName?.trim() || 'Postline'

  return targets.map((target) => {
    const { provider, characterLimit: limit } = target
    const layout = previewLayoutFor(provider)
    const chained = ['bluesky', 'mastodon', 'threads', 'twitter'].includes(provider)
    const blog = provider === 'blog' || provider === 'opentimes'
    const rawHandle = String(target.account?.handle ?? target.handle ?? '').trim()
    const cleanUser = rawHandle.replace(/^@/, '').split('@')[0] || workspaceAuthor.toLowerCase().replace(/\s+/g, '')
    const displayName = provider === 'blog'
      ? workspaceAuthor
      : provider === 'opentimes'
        ? (rawHandle || workspaceAuthor)
        : (target.account?.displayName || target.displayName || '').trim()
          || (provider === 'linkedin' ? (rawHandle || workspaceAuthor) : cleanUser)
    const formattedHandle = provider === 'blog'
      ? ''
      : provider === 'linkedin' || provider === 'opentimes'
        ? (rawHandle && rawHandle !== displayName ? rawHandle : workspaceAuthor)
        : (formatHandle(provider, rawHandle) || `@${cleanUser}`)

    const posts = input.segments.map((segment, index) => {
      const rawText = (input.variants[provider] || segment.text).trim()
      const baseText = blog ? rawText : stripBlogFontMarkers(rawText)
      const images = index === 0 ? input.images : []
      const pinnedUrl = index === 0 && images.length === 0 && !input.hasVideo && segment.preview?.pinned ? segment.preview.url : null
      const text = pinnedUrl && needsLinkInBody(provider) ? ensureLinkInText(baseText, pinnedUrl) : baseText
      const count = countText(provider, text)
      const overflow = limit > 0 ? Math.max(0, count - limit) : 0
      const shown = overflow > 0 ? textWithinLimit(provider, text, limit) : text
      const title = (blog || provider === 'reddit') && index === 0 ? input.title.trim() : ''
      const card = index === 0 && images.length === 0 && !input.hasVideo && (provider === 'bluesky' || provider === 'linkedin' || provider === 'twitter' || provider === 'mastodon' || provider === 'threads' || provider === 'reddit')
        ? segment.preview
        : null
      return {
        id: segment.id,
        count: limit > 0 ? `${count} / ${limit}` : String(count),
        progress: limit > 0 ? Math.min(100, 10 * Math.ceil(10 * count / limit)) : 0,
        overflow,
        text: shown,
        title,
        html: blog && rawText ? input.blogHtml.get(rawText) ?? input.blogHtml.get(`segment:${segment.id}`) ?? '' : '',
        spoiler: provider === 'mastodon' ? input.spoiler.trim() : '',
        card,
        images,
      }
    })
    const rawSub = String(input.reddit?.subreddit ?? '').trim().replace(/^\/+/, '')
    const redditTarget = provider === 'reddit'
      ? (rawSub
          ? (/^(?:r|u)\//i.test(rawSub) ? rawSub : /^u_/i.test(rawSub) ? `u/${rawSub.slice(2)}` : `r/${rawSub}`)
          : `u/${cleanUser}`)
      : ''
    return {
      provider,
      layout,
      blog,
      fallbackEditorial,
      hasLimit: limit > 0,
      hasOverflow: posts.some(post => post.overflow > 0),
      name: fallbackEditorial && input.articleLabel ? input.articleLabel : providerLabel(provider),
      icon: providerIcon(provider),
      displayName,
      username: cleanUser,
      handle: formattedHandle,
      redditTarget,
      redditFlair: provider === 'reddit' ? String(input.reddit?.flairText ?? '').trim() : '',
      redditLink: provider === 'reddit' && input.reddit?.kind === 'link' ? String(input.reddit?.url ?? '').trim() : '',
      redditNsfw: provider === 'reddit' && Boolean(input.reddit?.nsfw),
      redditSpoiler: provider === 'reddit' && Boolean(input.reddit?.spoiler),
      avatar: target.account?.avatar || null,
      avatarInitial: (displayName.charAt(0) || 'P').toUpperCase(),
      avatarTone: avatarToneFor(layout),
      readMinutes: blog ? estimateReadMinutes(input.segments.map(seg => input.variants.blog || seg.text)) : 1,
      chained,
      single: posts.length === 1 ? posts[0]! : null,
      posts,
    }
  })
}

function httpUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  }
  catch {
    return null
  }
}

export function composerLinkPreview(source: string, data?: Record<string, unknown>): ComposerLinkPreview | null {
  const url = httpUrl(data?.url) ?? httpUrl(source)
  if (!url) return null
  return {
    source,
    url: url.href,
    domain: url.hostname.replace(/^www\./, ''),
    title: typeof data?.title === 'string' && data.title.trim() ? data.title : url.href,
    description: typeof data?.description === 'string' ? data.description : '',
    image: httpUrl(data?.image)?.href ?? null,
  }
}

export function queuedPostLinkPreview(item: Pick<QueueEditView, 'external' | 'text' | 'thread'>): ComposerLinkPreview | null {
  const external = item.external
  if (!external?.uri) return null
  const text = item.thread?.texts[0] ?? item.text ?? ''
  const preview = composerLinkPreview(firstComposerLink(text) ?? external.uri, { ...external, url: external.uri })
  if (!preview) return null
  if (!textContainsLink(text, preview.url)) preview.pinned = true
  return preview
}

export async function resolveLinkPreview(source: string): Promise<ComposerLinkPreview | null> {
  const data = await fetchLinkPreview(source).catch(() => undefined)
  return composerLinkPreview(source, data)
}

interface PreviewExternalShell {
  shell?: { openExternal?: (url: string) => Promise<void> }
}

export async function openComposerPreviewInBrowser(input: {
  host: unknown
  title: string
  locale: string
  authorName?: string
  networks: readonly ComposerTarget[]
  segments: readonly ComposerSegment[]
  variants: Readonly<Record<string, string>>
  spoiler: string
  fallbackError: string
}): Promise<string> {
  const shell = (input.host as PreviewExternalShell | null)?.shell
  const hasNativeShell = typeof shell?.openExternal === 'function'
  const pendingTab = hasNativeShell ? null : window.open('about:blank', '_blank')
  if (pendingTab) pendingTab.opener = null

  try {
    const author = input.authorName?.trim() || 'Postline'
    const cards = input.networks.length
      ? input.networks.map((target) => {
          const rawHandle = String(target.account?.handle ?? target.handle ?? '').trim()
          const displayName = (target.account?.displayName || target.displayName || '').trim()
          return {
            provider: target.provider,
            displayName: target.provider === 'blog' ? author : displayName,
            handle: target.provider === 'blog' ? '' : formatHandle(target.provider, rawHandle),
            characterLimit: target.characterLimit,
            spoiler: target.provider === 'mastodon' ? input.spoiler : '',
            segments: input.segments.map(seg => input.variants[target.provider] || seg.text),
          }
        })
      : [{
          provider: 'blog',
          displayName: author,
          handle: '',
          characterLimit: 0,
          spoiler: '',
          segments: input.segments.map(seg => input.variants.blog || seg.text),
        }]
    const { data } = await requestJson(
      '/api/postline/composer/preview-link',
      { method: 'POST', body: JSON.stringify({ title: input.title, locale: input.locale, authorName: author, cards }) },
      input.fallbackError,
    ) as { data: { url: string, expiresInSeconds: number } }
    const targetUrl = new URL(data.url, window.location.origin)
    if (targetUrl.origin !== window.location.origin)
      throw new Error(input.fallbackError)

    if (hasNativeShell)
      await shell!.openExternal!(targetUrl.href)
    else if (pendingTab)
      pendingTab.location.replace(targetUrl.href)
    else
      window.location.assign(targetUrl.href)

    return targetUrl.href
  }
  catch (error) {
    pendingTab?.close()
    throw error
  }
}
