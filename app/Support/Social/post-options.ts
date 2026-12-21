/**
 * Choices about a post beyond its text: the language it is written in, and
 * network-specific visibility, warnings, polls, quotes and content labels.
 *
 * The language goes to every network that records one (Bluesky, Mastodon),
 * where it decides who sees the post in language-filtered feeds and whether
 * it is offered for translation. Visibility and a content warning are
 * Mastodon's own and mean nothing elsewhere.
 */

import { UserFacingError } from '../Http/user-error'
import { workspaceLocale, workspacePostOptionsErrors, workspaceText } from '../Localization/workspace'

export type MastodonVisibility = 'public' | 'unlisted' | 'private' | 'direct'

export interface PostPoll {
  options: string[]
  expiresIn: number
  multiple?: boolean
  hideTotals?: boolean
}

export interface PostOptions {
  /** A BCP 47 language tag such as `en` or `pt-BR`. */
  language?: string
  mastodon?: {
    visibility?: MastodonVisibility
    /** Text shown in place of the post until the reader opens it. */
    spoilerText?: string
    poll?: PostPoll
    quote?: string
  }
  bluesky?: {
    quote?: string
    selfLabels?: string[]
  }
  blog?: {
    access?: 'free' | 'paid'
    tags?: string[]
    sendNewsletter?: boolean
  }
  reddit?: {
    subreddit?: string
    kind?: 'self' | 'link'
    url?: string
    flairId?: string
    flairText?: string
    nsfw?: boolean
    spoiler?: boolean
  }
  firstComments?: Partial<Record<FirstCommentProvider, string>>
}

export const FIRST_COMMENT_PROVIDERS = ['linkedin', 'instagram'] as const
export type FirstCommentProvider = typeof FIRST_COMMENT_PROVIDERS[number]
export const MAX_FIRST_COMMENT_LENGTH = 1250

/** Queue this write in the same update that records the published parent. */
export function pendingFirstComment(options: PostOptions | undefined, provider: FirstCommentProvider) {
  const body = options?.firstComments?.[provider]
  return body ? { first_comment_body: body, first_comment_status: 'pending' } : {}
}

const VISIBILITIES: readonly MastodonVisibility[] = ['public', 'unlisted', 'private', 'direct']
const LANGUAGE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/
export const MAX_SPOILER_LENGTH = 500
export const POST_OPTION_FIELDS = ['language', 'mastodon_visibility', 'mastodon_spoiler', 'mastodon_poll', 'mastodon_quote', 'bluesky_quote', 'bluesky_labels', 'blog_access', 'blog_tags', 'blog_send_newsletter', 'reddit_subreddit', 'reddit_kind', 'reddit_url', 'reddit_flair_id', 'reddit_flair_text', 'reddit_nsfw', 'reddit_spoiler', 'linkedin_first_comment', 'instagram_first_comment'] as const

const REDDIT_SUBREDDIT = /^[A-Za-z0-9][A-Za-z0-9_]{1,20}$/
const REDDIT_PROFILE = /^u_[A-Za-z0-9_-]{3,20}$/

function parseRedditSubreddit(raw: string): string | null {
  const cleaned = raw.trim().replace(/^\/+/, '')
  if (!cleaned) return ''
  if (/^u\//i.test(cleaned)) {
    const profile = `u_${cleaned.slice(2).trim()}`
    return REDDIT_PROFILE.test(profile) ? profile : null
  }
  if (/^u_/i.test(cleaned))
    return REDDIT_PROFILE.test(cleaned) ? cleaned : null
  const sub = cleaned.replace(/^r\//i, '').trim()
  return REDDIT_SUBREDDIT.test(sub) ? sub : null
}

function parseRedditUrl(raw: string): string | undefined {
  if (raw.length > 2048) return undefined
  const url = URL.parse(raw)
  if (!url || url.username || url.password) return undefined
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  return url.href
}

function jsonField(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? undefined
  if (!raw.trim()) return undefined
  try {
    return JSON.parse(raw)
  }
  catch {
    return null
  }
}

function pollFrom(value: unknown): PostPoll | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { options, expiresIn, multiple, hideTotals } = value as Partial<PostPoll>
  if (!Array.isArray(options) || options.length < 2 || options.length > 50
    || options.some(option => typeof option !== 'string' || !option.trim() || option.length > 1000)
    || typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0
    || (multiple !== undefined && typeof multiple !== 'boolean')
    || (hideTotals !== undefined && typeof hideTotals !== 'boolean')) return undefined
  const choices = options.map(option => option.trim())
  if (new Set(choices).size !== choices.length) return undefined
  return { options: choices, expiresIn, ...(multiple && { multiple }), ...(hideTotals && { hideTotals }) }
}

function quoteLink(value: string, bluesky: boolean): string | undefined {
  if (value.length > 2048) return undefined
  // AT URIs accept a DID as their authority, which is not a web URL host.
  if (bluesky && /^at:\/\/(?:did:[a-z]+:[a-z0-9._:%-]+|[a-z0-9.-]+)\/app\.bsky\.feed\.post\/[a-z0-9._:~-]{1,512}$/i.test(value))
    return value
  const url = URL.parse(value)
  if (!url || url.username || url.password) return undefined
  if (url.protocol !== 'https:') return undefined
  if (bluesky && (url.origin !== 'https://bsky.app' || !/^\/profile\/[^/]+\/post\/[a-z0-9._:~-]+\/?$/i.test(url.pathname)))
    return undefined
  url.hash = ''
  return url.href
}

export type PostOptionsResult = { ok: true, options: PostOptions | undefined } | { ok: false, error: string }

/**
 * Read the options a request sends. A field left out is left out: an absent
 * `language` is "not set", not an error. Returns undefined when nothing is set,
 * so a post without options stores nothing.
 */
export function readPostOptions(get: (key: string) => unknown): PostOptionsResult {
  const text = (key: string): string => String(get(key) ?? '').trim()
  const options: PostOptions = {}

  const language = text('language')
  if (language) {
    if (!LANGUAGE.test(language)) return { ok: false, error: workspaceText('workspace.postOptionsErrors.invalidLanguage', { language }) }
    options.language = language
  }

  const visibility = text('mastodon_visibility')
  const spoilerText = text('mastodon_spoiler')
  if (visibility && !VISIBILITIES.includes(visibility as MastodonVisibility))
    return { ok: false, error: workspacePostOptionsErrors.mastodonVisibility }
  if (spoilerText.length > MAX_SPOILER_LENGTH)
    return { ok: false, error: workspaceText('workspace.postOptionsErrors.warningLength', { limit: MAX_SPOILER_LENGTH }) }
  const mastodonAddress = text('mastodon_quote')
  const mastodonQuote = mastodonAddress ? quoteLink(mastodonAddress, false) : undefined
  if (mastodonAddress && !mastodonQuote) return { ok: false, error: workspacePostOptionsErrors.mastodonQuote }
  const rawPoll = jsonField(get('mastodon_poll'))
  const poll = pollFrom(rawPoll)
  if (rawPoll !== undefined && !poll)
    return { ok: false, error: workspacePostOptionsErrors.mastodonPoll }
  if (poll && mastodonQuote)
    return { ok: false, error: workspacePostOptionsErrors.mastodonPollOrQuote }

  if ((visibility && visibility !== 'public') || spoilerText || poll || mastodonQuote) {
    options.mastodon = {
      ...(visibility && visibility !== 'public' ? { visibility: visibility as MastodonVisibility } : {}),
      ...(spoilerText ? { spoilerText } : {}),
      ...(poll && { poll }),
      ...(mastodonQuote && { quote: mastodonQuote }),
    }
  }

  const blueskyAddress = text('bluesky_quote')
  const blueskyQuote = blueskyAddress ? quoteLink(blueskyAddress, true) : undefined
  if (blueskyAddress && !blueskyQuote) return { ok: false, error: workspacePostOptionsErrors.blueskyQuote }
  const labels = jsonField(get('bluesky_labels'))
  if (labels !== undefined && (!Array.isArray(labels) || labels.length > 10
    || labels.some(label => typeof label !== 'string' || label.length > 128 || !/^!?[a-z]+(?:-[a-z]+)*$/.test(label)))) {
    return { ok: false, error: workspacePostOptionsErrors.blueskyLabels }
  }
  if (blueskyQuote || labels?.length) {
    options.bluesky = {
      ...(blueskyQuote && { quote: blueskyQuote }),
      ...(labels?.length && { selfLabels: [...new Set(labels as string[])] }),
    }
  }

  const blogAccess = text('blog_access')
  if (blogAccess && blogAccess !== 'free' && blogAccess !== 'paid')
    return { ok: false, error: 'Blog audience must be free or paid.' }
  const rawBlogTags = get('blog_tags')
  let blogTags: string[] | undefined
  if (rawBlogTags !== undefined && rawBlogTags !== null && rawBlogTags !== '') {
    const parsedTags = typeof rawBlogTags === 'string'
      ? (rawBlogTags.trim().startsWith('[') ? jsonField(rawBlogTags) : rawBlogTags.split(','))
      : rawBlogTags
    if (!Array.isArray(parsedTags))
      return { ok: false, error: 'Blog tags must be a comma-separated list.' }
    blogTags = [...new Set(parsedTags.map(tag => String(tag ?? '').trim().slice(0, 50)).filter(Boolean))].slice(0, 12)
  }
  const rawNewsletter = get('blog_send_newsletter')
  const blogSendNewsletter = rawNewsletter === true || rawNewsletter === 'true' || rawNewsletter === '1' || rawNewsletter === 1
  if (blogAccess === 'paid' || blogTags?.length || blogSendNewsletter) {
    options.blog = {
      ...(blogAccess === 'paid' ? { access: 'paid' as const } : {}),
      ...(blogTags?.length ? { tags: blogTags } : {}),
      ...(blogSendNewsletter ? { sendNewsletter: true } : {}),
    }
  }

  const rawRedditSub = text('reddit_subreddit')
  const redditSubreddit = rawRedditSub ? parseRedditSubreddit(rawRedditSub) : ''
  if (rawRedditSub && !redditSubreddit)
    return { ok: false, error: 'Enter a valid subreddit (for example, r/programming) or Reddit profile (u/username).' }
  const redditKind = text('reddit_kind')
  if (redditKind && redditKind !== 'self' && redditKind !== 'link')
    return { ok: false, error: 'Reddit post type must be text or link.' }
  const rawRedditUrl = text('reddit_url')
  const redditUrl = rawRedditUrl ? parseRedditUrl(rawRedditUrl) : undefined
  if (rawRedditUrl && !redditUrl)
    return { ok: false, error: 'Enter a valid http:// or https:// URL for the Reddit link post.' }
  if (redditKind === 'link' && !redditUrl)
    return { ok: false, error: 'Enter a destination URL for a Reddit link post.' }
  const redditFlairId = text('reddit_flair_id')
  if (redditFlairId.length > 128)
    return { ok: false, error: 'Reddit flair ID is too long.' }
  const redditFlairText = text('reddit_flair_text')
  if (redditFlairText.length > 64)
    return { ok: false, error: 'Reddit flair text must be 64 characters or fewer.' }
  const rawRedditNsfw = get('reddit_nsfw')
  const redditNsfw = rawRedditNsfw === true || rawRedditNsfw === 'true' || rawRedditNsfw === '1' || rawRedditNsfw === 1
  const rawRedditSpoiler = get('reddit_spoiler')
  const redditSpoiler = rawRedditSpoiler === true || rawRedditSpoiler === 'true' || rawRedditSpoiler === '1' || rawRedditSpoiler === 1
  if (redditSubreddit || redditKind === 'link' || redditUrl || redditFlairId || redditFlairText || redditNsfw || redditSpoiler) {
    options.reddit = {
      ...(redditSubreddit ? { subreddit: redditSubreddit } : {}),
      ...(redditKind === 'link' ? { kind: 'link' as const } : {}),
      ...(redditUrl ? { url: redditUrl } : {}),
      ...(redditFlairId ? { flairId: redditFlairId } : {}),
      ...(redditFlairText ? { flairText: redditFlairText } : {}),
      ...(redditNsfw ? { nsfw: true } : {}),
      ...(redditSpoiler ? { spoiler: true } : {}),
    }
  }

  for (const provider of FIRST_COMMENT_PROVIDERS) {
    const raw = get(`${provider}_first_comment`)
    if (raw == null || raw === '') continue
    if (typeof raw !== 'string' || raw.trim().length > MAX_FIRST_COMMENT_LENGTH)
      return { ok: false, error: workspaceText('workspace.postOptionsErrors.firstCommentLength', { limit: MAX_FIRST_COMMENT_LENGTH.toLocaleString(workspaceLocale) }) }
    if (raw.trim()) (options.firstComments ??= {})[provider] = raw.trim()
  }

  return { ok: true, options: Object.keys(options).length ? options : undefined }
}

/** Options as stored: re-checked on read, since stored content is free-form JSON. */
export function sanitizePostOptions(value: unknown): PostOptions | undefined {
  if (!value || typeof value !== 'object') return undefined
  const read = readStoredPostOptions(value)
  return read.ok ? read.options : undefined
}

function readStoredPostOptions(value: unknown): PostOptionsResult {
  const raw = value as PostOptions | undefined
  if ([raw, raw?.mastodon, raw?.bluesky, raw?.blog, raw?.reddit, raw?.firstComments].some(option =>
    option != null && (typeof option !== 'object' || Array.isArray(option)),
  )) return { ok: false, error: workspacePostOptionsErrors.reviewStored }

  const fields: Record<typeof POST_OPTION_FIELDS[number], unknown> = {
    language: raw?.language,
    mastodon_visibility: raw?.mastodon?.visibility,
    mastodon_spoiler: raw?.mastodon?.spoilerText,
    mastodon_poll: raw?.mastodon?.poll,
    mastodon_quote: raw?.mastodon?.quote,
    bluesky_quote: raw?.bluesky?.quote,
    bluesky_labels: raw?.bluesky?.selfLabels,
    blog_access: raw?.blog?.access,
    blog_tags: raw?.blog?.tags,
    blog_send_newsletter: raw?.blog?.sendNewsletter,
    reddit_subreddit: raw?.reddit?.subreddit,
    reddit_kind: raw?.reddit?.kind,
    reddit_url: raw?.reddit?.url,
    reddit_flair_id: raw?.reddit?.flairId,
    reddit_flair_text: raw?.reddit?.flairText,
    reddit_nsfw: raw?.reddit?.nsfw,
    reddit_spoiler: raw?.reddit?.spoiler,
    linkedin_first_comment: raw?.firstComments?.linkedin,
    instagram_first_comment: raw?.firstComments?.instagram,
  }
  return readPostOptions(key => fields[key as keyof typeof fields])
}

/** Publishing must refuse to send a post whose stored options are invalid. */
export class InvalidStoredPostOptionsError extends UserFacingError {
  constructor(reason: string) {
    super(workspaceText('workspace.postOptionsErrors.invalidStored', { reason }))
  }
}

export function requireStoredPostOptions(value: unknown): PostOptions | undefined {
  const parsed = readStoredPostOptions(value)
  if (!parsed.ok) throw new InvalidStoredPostOptionsError(parsed.error)
  return parsed.options
}
