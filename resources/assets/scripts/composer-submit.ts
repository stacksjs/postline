import type { ComposerNetworkFields } from './composer-network-options'
import type { QueueEditView } from '../../../app/Services/Social/QueueService'
import type { ComposerImage } from '../../functions/composer-media'
import type { ComposerPreviewImage } from '../../functions/composer-preview'
import type { ComposerSegment } from '../../functions/composer-thread'
import type { ComposerTarget } from '../../functions/composer-targets'
import { instantFromWallTime } from '../../../app/Support/time'
import type { ComposerVariants } from '../../functions/composer-variants'
import { previewImageUrl } from '../../functions/composer-preview'
import { composerKeyForSpec } from '../../functions/composer-targets'
import type { POST_OPTION_FIELDS } from '../../../app/Support/Social/post-options'
import { stripBlogFontMarkers } from '../../../app/Support/Social/blog-markdown'
import { isLongformProvider } from '../../../app/Support/Social/channel-compatibility'
import en from '../../../locales/composer-submit/en.json'
import es from '../../../locales/composer-submit/es.json'
import { clearPrefetchedJson } from '../../functions/splash-prefetch'
import { readNetworkOptions, restoreNetworkOptions } from './composer-network-options'

type ComposerSubmitCopy = typeof en

export function composerSubmitCopy(locale: string): ComposerSubmitCopy {
  return locale === 'es' ? es : en
}

function channelsNotice(template: string, count: number, channels: string): string {
  return template.replace('{count}', () => String(count)).replace('{channels}', () => channels)
}

export function publishingNotice(count: number, channels: string, copy: ComposerSubmitCopy): string {
  return channelsNotice(count > 1 ? copy.publishingMany : copy.publishingOne, count, channels)
}

export interface CrosspostResultItem {
  provider: string
  ok: boolean
  url?: string
  uri?: string
  error?: string
  targetId?: number
  /** Which account it went out through, for telling two on one network apart. */
  identityId?: number
  handle?: string
  target?: string
  firstComment?: { status: 'pending' | 'sending' | 'sent' | 'failed' | 'uncertain', error?: string }
}

export type PostOptionFields = Partial<Record<typeof POST_OPTION_FIELDS[number], string>>

function appendPostOptions(form: FormData, options?: PostOptionFields): void {
  for (const [key, value] of Object.entries(options ?? {})) form.set(key, value)
}

export interface CrosspostInput {
  text: string
  /**
   * Targets: network names (`bluesky`, its default account) and/or account
   * specs (`bluesky:12`). Two accounts on one network are two targets.
   */
  providers: string[]
  /** Explicit title for long-form targets (blog). */
  title?: string
  external?: { uri: string, title: string, description?: string }
  image?: { url: string, altText?: string }
  /** Attached image file — uploaded to providers that accept bytes (Bluesky). */
  imageFile?: File
  /** Several attached images, in order, each with its alt text. */
  imageFiles?: Array<{ file: File, alt?: string }>
  video?: { file: File, alt?: string }
  options?: PostOptionFields
  /** Multi-segment thread; reply-chained on providers that support it. */
  thread?: string[]
  /**
   * Per-provider body overrides, keyed by provider. Providers absent here
   * publish `text`. Ignored for threads, which always use their shared segments.
   */
  variants?: Record<string, string>
}

function composerImageFiles(images: readonly ComposerImage[]): Array<{ file: File, alt: string }> {
  return images.flatMap(image => image.file && !image.video ? [{ file: image.file, alt: image.alt.trim() }] : [])
}

export function composeSubmission(input: {
  posts: readonly ComposerSegment[]
  providers: string[]
  title: string | undefined
  imageUrl: string
  attachments: readonly ComposerImage[]
  networks: readonly string[]
  networkFields: ComposerNetworkFields
  language: string
  mastodonVisibility: string
  mastodonSpoiler: string
  linkedinFirstComment: string
  instagramFirstComment: string
  variants: Record<string, string>
}): CrosspostInput {
  const lead = input.posts[0]!
  const { preview } = lead
  const video = input.attachments[0]?.video ? input.attachments[0] : undefined
  const url = input.imageUrl.trim()
  const includesLongform = input.networks.some(isLongformProvider)
  const cleanSegment = (value: string) => includesLongform ? value.trim() : stripBlogFontMarkers(value.trim())
  const leadText = cleanSegment(lead.text)
  const thread = input.posts.length > 1 ? input.posts.map(post => cleanSegment(post.text)) : undefined
  const variants = thread
    ? undefined
    : (() => {
        const next = { ...input.variants }
        if (includesLongform && (leadText.includes('{size:') || leadText.includes('{font:'))) {
          const stripped = stripBlogFontMarkers(leadText)
          for (const network of input.networks) {
            if (!isLongformProvider(network) && !next[network]) next[network] = stripped
          }
        }
        return next
      })()
  const mastodon = input.networks.includes('mastodon')
  const bluesky = input.networks.includes('bluesky')
  const reddit = input.networks.includes('reddit')
  const openTimes = input.networks.includes('opentimes')
  return {
    text: leadText,
    providers: input.providers,
    title: input.title,
    thread,
    external: preview ? { uri: preview.url, title: preview.title, description: preview.description } : undefined,
    image: url ? { url } : undefined,
    imageFiles: composerImageFiles(input.attachments),
    video: video?.file ? { file: video.file, alt: video.alt.trim() } : undefined,
    options: {
      language: mastodon || bluesky ? input.language : '',
      mastodon_visibility: mastodon ? input.mastodonVisibility : '',
      mastodon_spoiler: mastodon ? input.mastodonSpoiler.trim() : '',
      linkedin_first_comment: input.networks.includes('linkedin') ? input.linkedinFirstComment.trim() : '',
      instagram_first_comment: input.networks.includes('instagram') ? input.instagramFirstComment.trim() : '',
      ...(mastodon || bluesky || openTimes || reddit ? readNetworkOptions(input.networkFields, { mastodon, bluesky, blog: openTimes, reddit }) : {}),
    },
    variants,
  }
}

interface QueueDestination {
  id: number | null
  scheduledAt?: string
  nextSlot: boolean
  removeMedia: boolean
}

export function postForm(input: CrosspostInput, queue?: QueueDestination): FormData {
  const body = new FormData()
  body.set('text', input.text)
  body.set('providers', input.providers.join(','))
  if (input.title) body.set('title', input.title)
  if (input.thread && input.thread.length > 1)
    body.set('thread', JSON.stringify(input.thread))
  if (input.external?.uri && input.external?.title) {
    body.set('external_uri', input.external.uri)
    body.set('external_title', input.external.title)
    body.set('external_description', input.external.description || '')
  }
  if (input.image?.url) {
    body.set('image_url', input.image.url)
    if (input.image.altText) body.set('image_alt', input.image.altText)
  }
  if (input.imageFile)
    body.set('image', input.imageFile, input.imageFile.name)
  if (input.imageFiles?.length) {
    for (const entry of input.imageFiles) body.append('images', entry.file, entry.file.name)
    body.set('image_alts', JSON.stringify(input.imageFiles.map(entry => entry.alt || '')))
  }
  if (input.video) {
    body.set('video', input.video.file, input.video.file.name)
    if (input.video.alt) body.set('video_alt', input.video.alt)
  }
  if (queue?.id) {
    body.set('id', String(queue.id))
    if (queue.removeMedia && !input.imageFiles?.length && !input.imageFile && !input.image?.url && !input.video) body.set('remove_media', '1')
  }
  if (queue?.nextSlot) body.set('next_slot', '1')
  else if (queue?.scheduledAt) body.set('scheduled_at', queue.scheduledAt)
  // A queued edit must be able to clear all previously saved overrides.
  const variants = input.variants ?? {}
  if (queue?.id || Object.keys(variants).length) body.set('variants', JSON.stringify(variants))
  appendPostOptions(body, input.options)

  return body
}

export async function publishCrosspost(input: CrosspostInput, copy = en): Promise<{ postId?: number, postIds?: number[], results: CrosspostResultItem[] }> {
  const response = await fetch('/api/postline/publish', { method: 'POST', body: postForm(input) })
  const payload = await response.json()
  if (!payload?.data) {
    throw new Error(payload?.error || copy.publishError)
  }
  clearPrefetchedJson()
  return payload.data as { postId: number, results: CrosspostResultItem[] }
}


export async function saveQueuedPost(input: CrosspostInput, destination: QueueDestination, copy = en): Promise<{ postId?: number, postIds?: number[], status: 'draft' | 'scheduled' }> {
  const endpoint = destination.id ? '/api/postline/queue/update' : '/api/postline/queue'
  const response = await fetch(endpoint, { method: 'POST', body: postForm(input, destination) })
  const payload = await response.json()
  if (!response.ok || !payload.ok)
    throw new Error(payload.error || (destination.id ? copy.updateError : copy.queueError))
  clearPrefetchedJson()
  return payload.data
}

export function summarizePublish(
  results: readonly CrosspostResultItem[],
  count: number,
  providerNames: string,
  label: (provider: string, handle?: string) => string,
  copy = en,
) {
  const succeeded = results.filter(result => result.ok)
  const lastUrl = succeeded.findLast(result => result.url)?.url
  const failures = results.filter(result => !result.ok)
    .map(result => `${label(result.provider, result.handle)}: ${result.error || copy.failed}`)
  const failureText = failures.join('; ')
  const notice = failures.length
    ? succeeded.length
      ? { text: copy.partialNotice.replace('{errors}', () => failureText), tone: 'info' as const, title: copy.partiallyPublished }
      : { text: copy.publishFailureNotice.replace('{errors}', () => failureText), tone: 'error' as const, title: copy.publishFailed }
    : {
        text: channelsNotice(count > 1 ? copy.publishedMany : copy.publishedOne, count, providerNames),
        tone: 'success' as const,
        title: copy.published,
      }
  return {
    notice,
    lastUrl,
    anySucceeded: succeeded.length > 0,
    firstCommentNeedsAttention: succeeded.some(result => result.firstComment?.status === 'failed' || result.firstComment?.status === 'uncertain'),
  }
}


/** Seed the saved body so a variant only becomes stale after a new edit. */
export function readQueuedVariants(item: Pick<QueueEditView, 'variants' | 'text'>): ComposerVariants {
  return Object.fromEntries(Object.entries(item.variants || {}).flatMap(([provider, text]) =>
    typeof text === 'string' && text.trim() ? [[provider, { text, shared: item.text || '' }]] : []))
}

export function readQueuedAttachments(item: Pick<QueueEditView, 'image' | 'images' | 'video'>, locale = 'en'): {
  images: ComposerImage[]
  previews: ComposerPreviewImage[]
} {
  const copy = composerSubmitCopy(locale)
  const saved = item.images?.length || (item.image ? 1 : 0)
  return {
    images: item.video
      ? [{ id: 'saved-video', file: null, name: copy.savedVideo, alt: item.video.altText || '', preview: item.video.previewUrl, video: true, kept: true }]
      : saved ? [{ id: 'saved', file: null, name: saved === 1 ? copy.savedImage : copy.savedImages.replace('{count}', String(saved)), alt: '', kept: true }] : [],
    previews: (item.images || []).flatMap((image, index) => {
      const src = image.previewUrl || previewImageUrl(image.url || '')
      return src ? [{ id: `saved-${index}`, src, alt: image.altText || '' }] : []
    }),
  }
}

export function composerCalendarTime(date: string, zone: string): string | null {
  return instantFromWallTime(`${date} 09:00:00`, zone)?.toISOString() ?? null
}

export function composerScheduleIso(timestamp: string | null): string | null {
  if (!timestamp) return null
  const date = new Date(`${timestamp.replace(' ', 'T')}Z`)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

export function composerQueueTimestamp(iso: string): string {
  return new Date(iso).toISOString().slice(0, 19).replace('T', ' ')
}

/** Normalize saved targets, options and content before restoring the editor. */
export function prepareQueuedEdit(item: QueueEditView, targets: readonly ComposerTarget[], emptyFields: ComposerNetworkFields, locale: string) {
  const selected = (item.targets || item.providers || [])
    .map(spec => composerKeyForSpec(targets, String(spec)))
    .filter((key): key is string => Boolean(key))
  const options = item.options
  return {
    ...readQueuedAttachments(item, locale),
    selected: [...new Set(selected)],
    variants: readQueuedVariants(item),
    schedule: composerScheduleIso(item.scheduledAt),
    networkFields: options?.mastodon || options?.bluesky || options?.blog || options?.reddit ? restoreNetworkOptions(options, emptyFields) : emptyFields,
    language: options?.language || '',
    visibility: options?.mastodon?.visibility || 'public',
    spoiler: options?.mastodon?.spoilerText || '',
    linkedinComment: options?.firstComments?.linkedin || '',
    instagramComment: options?.firstComments?.instagram || '',
  }
}

export { composerVariantRows } from '../../functions/composer-variants'

export async function fetchQueuedPost(id: string): Promise<{ item: QueueEditView, error?: never } | { item?: never, error?: string }> {
  const response = await fetch(`/api/postline/queue/item?id=${encodeURIComponent(id)}`)
  const payload = await response.json()
  if (response.ok && payload?.ok) return { item: payload.data }
  const error = payload?.code !== 'internal_error' && typeof payload?.error === 'string' ? payload.error : undefined
  return { error }
}
