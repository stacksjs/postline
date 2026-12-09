import type { ComposerPreviewImage } from '../../functions/composer-preview'
import type { ComposerTarget } from '../../functions/composer-targets'
import type { ComposerLinkPreview, ComposerSegment } from '../../functions/composer-thread'
import type { QueueEditView } from '../../../app/Services/Social/QueueService'
import { blogArticle } from '../../../app/Support/Social/blog-article'
import { countText, textWithinLimit } from '../../../app/Support/Social/count-text'
import { providerIcon, providerLabel } from '../../functions/networks'
import { formatHandle } from '../../functions/social-client'
import { requestJson } from '../../functions/postline-client'
import { firstComposerLink } from '../../functions/composer-thread'

export async function fetchBlogPreview(texts: string[], title: string | undefined, signal: AbortSignal): Promise<ReadonlyMap<string, string>> {
  const bodies = [...new Set(texts.map((text, index) => blogArticle(text.trim(), index === 0 ? title : undefined).body).filter(Boolean))]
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

export function composerPreviewCards(input: {
  networks: readonly ComposerTarget[]
  segments: readonly ComposerSegment[]
  variants: Readonly<Record<string, string>>
  images: readonly ComposerPreviewImage[]
  hasVideo?: boolean
  title: string
  spoiler: string
  blogHtml: ReadonlyMap<string, string>
}) {
  return input.networks.map((target) => {
    const { provider, characterLimit: limit } = target
    const chained = ['bluesky', 'mastodon', 'threads', 'twitter'].includes(provider)
    const blog = provider === 'blog'
    const posts = input.segments.map((segment, index) => {
      const text = (input.variants[provider] || segment.text).trim()
      const count = countText(provider, text)
      const overflow = limit > 0 ? Math.max(0, count - limit) : 0
      const shown = overflow > 0 ? textWithinLimit(provider, text, limit) : text
      const title = index === 0 ? input.title : undefined
      const article = blog && (text || title) ? blogArticle(text, title) : null
      const images = index === 0 ? input.images : []
      const card = index === 0 && images.length === 0 && !input.hasVideo && (provider === 'bluesky' || provider === 'linkedin')
        ? segment.preview
        : null
      return {
        id: segment.id,
        count: limit > 0 ? `${count} / ${limit}` : String(count),
        progress: limit > 0 ? Math.min(100, 5 * Math.ceil(20 * count / limit)) : 0,
        overflow,
        text: article?.body || shown,
        title: article?.title || '',
        html: article ? input.blogHtml.get(article.body) || '' : '',
        spoiler: provider === 'mastodon' ? input.spoiler.trim() : '',
        card,
        images,
      }
    })
    return {
      provider,
      name: providerLabel(provider),
      icon: providerIcon(provider),
      handle: blog ? '' : formatHandle(provider, target.handle),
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
  return composerLinkPreview(firstComposerLink(text) ?? external.uri, { ...external, url: external.uri })
}

export async function resolveLinkPreview(source: string): Promise<ComposerLinkPreview | null> {
  const data = await fetchLinkPreview(source).catch(() => undefined)
  return composerLinkPreview(source, data)
}
