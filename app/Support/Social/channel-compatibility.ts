/**
 * Shared multi-channel publishing compatibility rules used by both Composer
 * (pre-flight in the browser) and the server publish/queue/API endpoints.
 *
 * Keep this module pure and free of Node/DB imports so client bundles import
 * the exact same rules the server enforces.
 */

import en from '../../../locales/composer-compatibility/en.json'
import es from '../../../locales/composer-compatibility/es.json'
import { stripBlogFontMarkers } from './blog-markdown'
import { countText } from './count-text'
import { ensureLinkInText, needsLinkInBody } from './link-extract'

export type ChannelGroup = 'longform' | 'social'

/** Channels that publish long-form Markdown articles with titles and typography. */
export const LONGFORM_PROVIDERS = ['blog', 'opentimes'] as const
export type LongformProvider = (typeof LONGFORM_PROVIDERS)[number]

/** Channels that cannot publish multi-post threads (no reply chain or per-post media required). */
export const UNTHREADABLE_PROVIDERS = ['instagram', 'blog', 'opentimes', 'reddit'] as const
export type UnthreadableProvider = (typeof UNTHREADABLE_PROVIDERS)[number]

export function isLongformProvider(provider: string): provider is LongformProvider {
  return provider === 'blog' || provider === 'opentimes'
}

export function isUnthreadableProvider(provider: string): provider is UnthreadableProvider {
  return provider === 'instagram' || provider === 'blog' || provider === 'opentimes' || provider === 'reddit'
}

export function incompatibleThreadProviders(targets: readonly (string | { provider: string })[]): UnthreadableProvider[] {
  const found: UnthreadableProvider[] = []
  for (const target of targets) {
    const provider = providerNameOf(target)
    if (isUnthreadableProvider(provider) && !found.includes(provider))
      found.push(provider)
  }
  return found
}

export function channelGroupFor(provider: string): ChannelGroup {
  return isLongformProvider(provider) ? 'longform' : 'social'
}

/** Extract the normalized provider name from a PublishTarget, provider name, or `provider:id` spec. */
export function providerNameOf(target: string | { provider: string }): string {
  const raw = typeof target === 'string' ? target : target.provider
  const colon = raw.indexOf(':')
  return (colon === -1 ? raw : raw.slice(0, colon)).trim().toLowerCase()
}

/**
 * True when a target list combines long-form article targets (`blog`,
 * `opentimes`) with short-form social networks. Long-form channels can publish
 * together (`blog` + `opentimes`), and social channels can publish together,
 * but mixing the two groups leaks Markdown formatting and drops article titles.
 */
export function mixesLongformAndSocial(targets: readonly (string | { provider: string })[]): boolean {
  let hasLongform = false
  let hasSocial = false
  for (const target of targets) {
    const provider = providerNameOf(target)
    if (!provider) continue
    if (isLongformProvider(provider)) hasLongform = true
    else hasSocial = true
    if (hasLongform && hasSocial) return true
  }
  return false
}

export interface CompatibilityTarget {
  key: string
  provider: string
  handle?: string | null
  characterLimit?: number
  transport?: 'api' | 'browser'
}

export type CompatibilityCode =
  | 'instagram_image_required'
  | 'reddit_subreddit_required'
  | 'reddit_link_url_required'
  | 'mastodon_poll_with_images'
  | 'x_conflicting_transports'
  | 'x_browser_image_url_only'
  | 'incompatible_thread_targets'
  | 'character_limit_exceeded'
  | 'mastodon_visibility_public_crosspost'
  | 'mastodon_cw_crosspost'
  | 'bluesky_labels_crosspost'
  | 'media_hosting_required'
  | 'instagram_aspect_ratio'
  | 'instagram_links_not_clickable'
  | 'reddit_title_truncated'
  | 'reddit_link_ignores_images'

export interface CompatibilityIssue {
  code: CompatibilityCode
  /** `error` blocks submission; `warning` informs without blocking. */
  severity: 'error' | 'warning'
  /** True when the issue blocks publishing, scheduling, or queueing into the next slot. */
  blocksPublish: boolean
  /** Structural blockers block drafts too; publish blockers still allow saving an unfinished draft. */
  blocksDraft: boolean
  message: string
  /** Optional internal link shown after the notice (for example, Settings -> General). */
  actionHref?: string
  actionLabel?: string
}

export interface CompatibilityMessages {
  instagramImageRequired: string
  redditSubredditRequired: string
  redditLinkUrlRequired: string
  mastodonPollWithImages: string
  xConflictingTransports: string
  xBrowserImageUrlOnly: string
  incompatibleThreadTargets: string
  characterLimitSingle: string
  characterLimitThreadOne: string
  characterLimitThreadMany: string
  mastodonPrivateCrosspost: string
  mastodonUnlistedCrosspost: string
  mastodonCwCrosspost: string
  blueskyLabelsCrosspost: string
  confirmPrivateCrosspostTitle: string
  confirmPrivateCrosspostBody: string
  confirmPrivateCrosspostAction: string
  confirmPrivateCrosspostCancel: string
  mediaHostingRequired: string
  openGeneralSettings: string
  instagramAspectRatioSingle: string
  instagramAspectRatioNumbered: string
  instagramLinksNotClickable: string
  redditSubredditBadge: string
  redditTitleCounter: string
  redditTitleCounterDerived: string
  redditTitleTooLong: string
  redditTitleDerivedTooLong: string
  redditLinkIgnoresImages: string
  linkCardLabel: string
  hideLinkInText: string
  removeLinkCard: string
  pinnedLinkTextNetworks: string
}

const enMessages: CompatibilityMessages = en
const esMessages: CompatibilityMessages = es

export function composerCompatibilityMessages(locale: string): CompatibilityMessages {
  return locale === 'es' ? esMessages : enMessages
}

export interface OverLimitTarget {
  key: string
  provider: string
  limit: number
  /** 1-based segment numbers that exceed `limit`. */
  segments: number[]
  /** Highest counted length among overflowing segments. */
  maxCount: number
}

/**
 * Find every selected target whose effective text exceeds its character limit.
 *
 * - In Single mode (`format === 'single'`), measures segment 1, using
 *   `variants[provider]` when a per-network override is present.
 * - In Thread mode (`format === 'thread'`), measures every segment `1..N`
 *   individually (per-network variants apply to single posts only).
 */
export function findOverLimitTargets(
  targets: readonly CompatibilityTarget[],
  format: 'single' | 'thread',
  segmentTexts: readonly string[],
  variants?: Readonly<Record<string, string>>,
  pinnedLinkUrl?: string | null,
): OverLimitTarget[] {
  const results: OverLimitTarget[] = []
  const activeSegments = format === 'thread' ? segmentTexts : segmentTexts.slice(0, 1)

  for (const target of targets) {
    const limit = Number(target.characterLimit || 0)
    if (!limit) continue

    const overSegments: number[] = []
    let maxCount = 0
    const appendLink = Boolean(pinnedLinkUrl && needsLinkInBody(target.provider))

    if (format === 'single') {
      const override = variants?.[target.provider]
      const raw = override || activeSegments[0] || ''
      const text = appendLink ? ensureLinkInText(raw, pinnedLinkUrl!) : raw
      const length = countText(target.provider, text)
      if (length > limit) {
        overSegments.push(1)
        maxCount = length
      }
    }
    else {
      activeSegments.forEach((segment, index) => {
        const raw = segment || ''
        const text = index === 0 && appendLink ? ensureLinkInText(raw, pinnedLinkUrl!) : raw
        const length = countText(target.provider, text)
        if (length > limit) {
          overSegments.push(index + 1)
          if (length > maxCount) maxCount = length
        }
      })
    }

    if (overSegments.length > 0) {
      results.push({
        key: target.key,
        provider: target.provider,
        limit,
        segments: overSegments,
        maxCount,
      })
    }
  }

  return results
}

const normalizeHandle = (handle?: string | null): string =>
  String(handle || '').trim().replace(/^@/, '').toLowerCase()

/**
 * True when both an X API account and an X browser-session account for the
 * same handle are selected together.
 */
export function conflictingXHandles(targets: readonly CompatibilityTarget[]): string[] {
  const apiHandles = new Set(
    targets
      .filter(target => target.provider === 'twitter' && target.transport !== 'browser')
      .map(target => normalizeHandle(target.handle))
      .filter(Boolean),
  )
  const conflicts = new Set<string>()
  for (const target of targets) {
    if (target.provider !== 'twitter' || target.transport !== 'browser') continue
    const handle = normalizeHandle(target.handle)
    if (handle && apiHandles.has(handle)) conflicts.add(handle)
  }
  return [...conflicts]
}

function uniqueOtherProviders(targets: readonly CompatibilityTarget[], excluded: string): string[] {
  const others: string[] = []
  for (const target of targets) {
    const provider = providerNameOf(target)
    if (provider && provider !== excluded && !others.includes(provider))
      others.push(provider)
  }
  return others
}

/**
 * Returns the public sibling networks that would publish publicly when
 * Mastodon is set to followers-only (`private`) or mentioned-only (`direct`),
 * requiring explicit user confirmation before publishing or scheduling (#305).
 */
export function requiresPrivateCrosspostConfirmation(
  targets: readonly CompatibilityTarget[],
  mastodonVisibility?: string,
): string[] {
  if (mastodonVisibility !== 'private' && mastodonVisibility !== 'direct') return []
  const hasMastodon = targets.some(target => providerNameOf(target) === 'mastodon')
  if (!hasMastodon) return []
  return uniqueOtherProviders(targets, 'mastodon')
}

export const INSTAGRAM_MIN_ASPECT_RATIO = 4 / 5
export const INSTAGRAM_MAX_ASPECT_RATIO = 1.91

export interface ImageDimension {
  width?: number
  height?: number
  name?: string
}

const CAPTION_LINK_PATTERN = /\bhttps?:\/\/[^\s<>]+|(?<![@\w.-])(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|app|co|social|blog|ai|me|info|xyz|tv|fm|us|uk|de|fr|jp|ca|au|nl|ch|se|no|es|it)\b(?:\/[^\s<>]*)?/i

/**
 * Returns 1-based image numbers whose aspect ratio falls outside Instagram's
 * accepted feed range (`4:5` portrait to `1.91:1` landscape) (#306).
 */
export function incompatibleInstagramAspectRatios(images: readonly ImageDimension[]): number[] {
  const invalid: number[] = []
  images.forEach((image, index) => {
    const width = Number(image.width || 0)
    const height = Number(image.height || 0)
    if (width <= 0 || height <= 0) return
    const ratio = width / height
    if (ratio < INSTAGRAM_MIN_ASPECT_RATIO - 1e-4 || ratio > INSTAGRAM_MAX_ASPECT_RATIO + 1e-4)
      invalid.push(index + 1)
  })
  return invalid
}

export function textHasLink(text: string): boolean {
  return CAPTION_LINK_PATTERN.test(String(text || ''))
}

export const REDDIT_TITLE_LIMIT = 300

export interface RedditTitleAssessment {
  /** Whitespace-collapsed title Reddit will receive before truncation. */
  effectiveTitle: string
  length: number
  limit: number
  /** True when derived from the post body because the explicit Title field is empty. */
  derivedFromBody: boolean
  /** True when RedditDriver will truncate the title to 300 characters. */
  exceedsLimit: boolean
}

/**
 * Evaluate the effective Reddit title (explicit Title field or derived first
 * line of the post body) against Reddit's 300-character limit (#307).
 */
export function evaluateRedditTitle(explicitTitle: string | undefined, body: string): RedditTitleAssessment {
  const trimmedTitle = String(explicitTitle || '').replace(/\s+/g, ' ').trim()
  if (trimmedTitle) {
    return {
      effectiveTitle: trimmedTitle,
      length: trimmedTitle.length,
      limit: REDDIT_TITLE_LIMIT,
      derivedFromBody: false,
      exceedsLimit: trimmedTitle.length > REDDIT_TITLE_LIMIT,
    }
  }
  const rawBody = stripBlogFontMarkers(String(body || '')).trim()
  const firstLine = rawBody.split(/\r?\n/, 1)[0]?.replace(/^#{1,6}\s+/, '').replace(/\s+/g, ' ').trim() ?? ''
  const normalized = firstLine || rawBody.replace(/\s+/g, ' ').trim()
  return {
    effectiveTitle: normalized,
    length: normalized.length,
    limit: REDDIT_TITLE_LIMIT,
    derivedFromBody: true,
    exceedsLimit: normalized.length > REDDIT_TITLE_LIMIT,
  }
}

export interface PreflightCompatibilityInput {
  targets: readonly CompatibilityTarget[]
  action: 'publish' | 'schedule' | 'draft'
  format?: 'single' | 'thread'
  title?: string
  segments?: readonly string[]
  variants?: Readonly<Record<string, string>>
  pinnedLinkUrl?: string | null
  hasUploadedImages: boolean
  hasImageUrl: boolean
  hasVideo: boolean
  mediaHostingReady?: boolean
  imageDimensions?: readonly ImageDimension[]
  hasMastodonPoll: boolean
  mastodonVisibility?: 'public' | 'unlisted' | 'private' | 'direct' | string
  mastodonSpoiler?: string
  blueskyLabels?: string
  redditSubreddit: string
  redditKind: 'self' | 'link'
  redditUrl: string
  providerLabel?: (provider: string) => string
  formatList?: (values: string[]) => string
}

/**
 * Evaluate guaranteed-failure multi-channel combinations before submitting
 * from Composer (#302, #303, #304).
 */
export function evaluatePreflightBlockers(
  input: PreflightCompatibilityInput,
  messages: CompatibilityMessages,
): CompatibilityIssue[] {
  const issues: CompatibilityIssue[] = []
  const providers = new Set(input.targets.map(target => target.provider))
  const isDraft = input.action === 'draft'
  const format = input.format ?? 'single'
  const hasAnyImage = input.hasUploadedImages || input.hasImageUrl
  const label = input.providerLabel ?? ((p: string) => p)
  const list = input.formatList ?? ((items: string[]) => items.join(', '))

  if (providers.has('instagram') && !hasAnyImage && !input.hasVideo) {
    issues.push({
      code: 'instagram_image_required',
      severity: isDraft ? 'warning' : 'error',
      blocksPublish: true,
      blocksDraft: false,
      message: messages.instagramImageRequired,
    })
  }

  if (providers.has('reddit')) {
    if (!input.redditSubreddit.trim()) {
      issues.push({
        code: 'reddit_subreddit_required',
        severity: isDraft ? 'warning' : 'error',
        blocksPublish: true,
        blocksDraft: false,
        message: messages.redditSubredditRequired,
      })
    }
    if (input.redditKind === 'link' && !input.redditUrl.trim()) {
      issues.push({
        code: 'reddit_link_url_required',
        severity: 'error',
        blocksPublish: true,
        blocksDraft: true,
        message: messages.redditLinkUrlRequired,
      })
    }
    if (input.redditKind === 'link' && hasAnyImage) {
      issues.push({
        code: 'reddit_link_ignores_images',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message: messages.redditLinkIgnoresImages,
      })
    }
    if (input.segments || input.title) {
      const redditBody = format === 'single'
        ? (input.variants?.reddit || input.segments?.[0] || '')
        : (input.segments?.[0] || '')
      const titleCheck = evaluateRedditTitle(input.title, redditBody)
      if (titleCheck.exceedsLimit) {
        const template = titleCheck.derivedFromBody
          ? messages.redditTitleDerivedTooLong
          : messages.redditTitleTooLong
        issues.push({
          code: 'reddit_title_truncated',
          severity: 'warning',
          blocksPublish: false,
          blocksDraft: false,
          message: template
            .replaceAll('{length}', () => String(titleCheck.length))
            .replaceAll('{limit}', () => String(titleCheck.limit)),
        })
      }
    }
  }

  if (providers.has('mastodon') && input.hasMastodonPoll && hasAnyImage) {
    issues.push({
      code: 'mastodon_poll_with_images',
      severity: 'error',
      blocksPublish: true,
      blocksDraft: true,
      message: messages.mastodonPollWithImages,
    })
  }

  const xConflicts = conflictingXHandles(input.targets)
  if (xConflicts.length > 0) {
    issues.push({
      code: 'x_conflicting_transports',
      severity: 'error',
      blocksPublish: true,
      blocksDraft: true,
      message: messages.xConflictingTransports.replace('{handle}', () => `@${xConflicts[0]}`),
    })
  }

  const hasXBrowser = input.targets.some(target => target.provider === 'twitter' && target.transport === 'browser')
  if (hasXBrowser && input.hasImageUrl && !input.hasUploadedImages) {
    issues.push({
      code: 'x_browser_image_url_only',
      severity: 'error',
      blocksPublish: true,
      blocksDraft: true,
      message: messages.xBrowserImageUrlOnly,
    })
  }

  if (format === 'thread') {
    const unthreadable = incompatibleThreadProviders(input.targets)
    if (unthreadable.length > 0) {
      const names = list(unthreadable.map(label))
      issues.push({
        code: 'incompatible_thread_targets',
        severity: 'error',
        blocksPublish: true,
        blocksDraft: true,
        message: messages.incompatibleThreadTargets.replaceAll('{networks}', () => names),
      })
    }
  }

  if (input.segments) {
    const effectivePinnedLink = !hasAnyImage && !input.hasVideo ? input.pinnedLinkUrl : null
    const overLimit = findOverLimitTargets(input.targets, format, input.segments, input.variants, effectivePinnedLink)
    if (overLimit.length > 0) {
      const uniqueProviders: string[] = []
      const segmentSet = new Set<number>()
      for (const item of overLimit) {
        if (!uniqueProviders.includes(item.provider)) uniqueProviders.push(item.provider)
        for (const segment of item.segments) segmentSet.add(segment)
      }
      const names = list(uniqueProviders.map(label))
      const segmentNumbers = [...segmentSet].sort((a, b) => a - b)
      let message: string
      if (format === 'thread') {
        if (segmentNumbers.length === 1) {
          message = messages.characterLimitThreadOne
            .replaceAll('{segment}', () => String(segmentNumbers[0]))
            .replaceAll('{networks}', () => names)
        }
        else {
          const segmentList = list(segmentNumbers.map(n => `#${n}`))
          message = messages.characterLimitThreadMany
            .replaceAll('{segments}', () => segmentList)
            .replaceAll('{networks}', () => names)
        }
      }
      else {
        message = messages.characterLimitSingle.replaceAll('{networks}', () => names)
      }
      issues.push({
        code: 'character_limit_exceeded',
        severity: isDraft ? 'warning' : 'error',
        blocksPublish: true,
        blocksDraft: false,
        message,
      })
    }
  }

  // Advisory privacy / content-warning / self-label crosspost notices (#305).
  if (providers.has('mastodon')) {
    const otherNetworks = uniqueOtherProviders(input.targets, 'mastodon')
    if (otherNetworks.length > 0) {
      const names = list(otherNetworks.map(label))
      const visibility = input.mastodonVisibility
      if (visibility === 'private' || visibility === 'direct') {
        issues.push({
          code: 'mastodon_visibility_public_crosspost',
          severity: 'warning',
          blocksPublish: false,
          blocksDraft: false,
          message: messages.mastodonPrivateCrosspost.replaceAll('{networks}', () => names),
        })
      }
      else if (visibility === 'unlisted') {
        issues.push({
          code: 'mastodon_visibility_public_crosspost',
          severity: 'warning',
          blocksPublish: false,
          blocksDraft: false,
          message: messages.mastodonUnlistedCrosspost.replaceAll('{networks}', () => names),
        })
      }
      if (String(input.mastodonSpoiler || '').trim()) {
        issues.push({
          code: 'mastodon_cw_crosspost',
          severity: 'warning',
          blocksPublish: false,
          blocksDraft: false,
          message: messages.mastodonCwCrosspost.replaceAll('{networks}', () => names),
        })
      }
    }
  }

  if (providers.has('bluesky') && String(input.blueskyLabels || '').trim()) {
    const otherNetworks = uniqueOtherProviders(input.targets, 'bluesky')
    if (otherNetworks.length > 0) {
      const names = list(otherNetworks.map(label))
      issues.push({
        code: 'bluesky_labels_crosspost',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message: messages.blueskyLabelsCrosspost.replaceAll('{networks}', () => names),
      })
    }
  }

  // Media hosting, Instagram aspect ratio, and non-clickable link checks (#306).
  if (input.hasUploadedImages && input.mediaHostingReady === false) {
    const urlFetched = (['instagram', 'threads'] as const).filter(provider => providers.has(provider))
    if (urlFetched.length > 0) {
      const names = list(urlFetched.map(label))
      issues.push({
        code: 'media_hosting_required',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message: messages.mediaHostingRequired.replaceAll('{networks}', () => names),
        actionHref: '/settings?pane=general',
        actionLabel: messages.openGeneralSettings,
      })
    }
  }

  if (providers.has('instagram')) {
    const dimensions = input.imageDimensions ?? []
    const badAspect = incompatibleInstagramAspectRatios(dimensions)
    if (badAspect.length > 0) {
      const message = dimensions.length === 1 && badAspect.length === 1
        ? messages.instagramAspectRatioSingle
        : messages.instagramAspectRatioNumbered.replaceAll('{images}', () => list(badAspect.map(n => `#${n}`)))
      issues.push({
        code: 'instagram_aspect_ratio',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message,
      })
    }

    if (input.segments) {
      const caption = format === 'single'
        ? (input.variants?.instagram || input.segments[0] || '')
        : input.segments.join('\n')
      if (textHasLink(caption)) {
        issues.push({
          code: 'instagram_links_not_clickable',
          severity: 'warning',
          blocksPublish: false,
          blocksDraft: false,
          message: messages.instagramLinksNotClickable,
        })
      }
    }
  }

  return issues
}
