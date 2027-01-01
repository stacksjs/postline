/**
 * Shared multi-channel publishing compatibility rules used by both Composer
 * (pre-flight in the browser) and the server publish/queue/API endpoints.
 *
 * Keep this module pure and free of Node/DB imports so client bundles import
 * the exact same rules the server enforces.
 */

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

export interface CompatibilityIssue {
  code: CompatibilityCode
  /** `error` blocks submission; `warning` informs without blocking draft save. */
  severity: 'error' | 'warning'
  /** Structural blockers block drafts too; publish blockers still allow saving an unfinished draft. */
  blocksDraft: boolean
  message: string
}

export interface CompatibilityMessages {
  instagramImageRequired: string
  redditSubredditRequired: string
  redditLinkUrlRequired: string
  mastodonPollWithImages: string
  xConflictingTransports: string
  xBrowserImageUrlOnly: string
  incompatibleThreadTargets: string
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

export interface PreflightCompatibilityInput {
  targets: readonly CompatibilityTarget[]
  action: 'publish' | 'schedule' | 'draft'
  format?: 'single' | 'thread'
  hasUploadedImages: boolean
  hasImageUrl: boolean
  hasVideo: boolean
  hasMastodonPoll: boolean
  redditSubreddit: string
  redditKind: 'self' | 'link'
  redditUrl: string
  providerLabel?: (provider: string) => string
  formatList?: (values: string[]) => string
}

/**
 * Evaluate guaranteed-failure multi-channel combinations before submitting
 * from Composer (#302).
 */
export function evaluatePreflightBlockers(
  input: PreflightCompatibilityInput,
  messages: CompatibilityMessages,
): CompatibilityIssue[] {
  const issues: CompatibilityIssue[] = []
  const providers = new Set(input.targets.map(target => target.provider))
  const isDraft = input.action === 'draft'
  const hasAnyImage = input.hasUploadedImages || input.hasImageUrl

  if (providers.has('instagram') && !hasAnyImage && !input.hasVideo) {
    issues.push({
      code: 'instagram_image_required',
      severity: isDraft ? 'warning' : 'error',
      blocksDraft: false,
      message: messages.instagramImageRequired,
    })
  }

  if (providers.has('reddit')) {
    if (!input.redditSubreddit.trim()) {
      issues.push({
        code: 'reddit_subreddit_required',
        severity: isDraft ? 'warning' : 'error',
        blocksDraft: false,
        message: messages.redditSubredditRequired,
      })
    }
    if (input.redditKind === 'link' && !input.redditUrl.trim()) {
      issues.push({
        code: 'reddit_link_url_required',
        severity: 'error',
        blocksDraft: true,
        message: messages.redditLinkUrlRequired,
      })
    }
  }

  if (providers.has('mastodon') && input.hasMastodonPoll && hasAnyImage) {
    issues.push({
      code: 'mastodon_poll_with_images',
      severity: 'error',
      blocksDraft: true,
      message: messages.mastodonPollWithImages,
    })
  }

  const xConflicts = conflictingXHandles(input.targets)
  if (xConflicts.length > 0) {
    issues.push({
      code: 'x_conflicting_transports',
      severity: 'error',
      blocksDraft: true,
      message: messages.xConflictingTransports.replace('{handle}', () => `@${xConflicts[0]}`),
    })
  }

  const hasXBrowser = input.targets.some(target => target.provider === 'twitter' && target.transport === 'browser')
  if (hasXBrowser && input.hasImageUrl && !input.hasUploadedImages) {
    issues.push({
      code: 'x_browser_image_url_only',
      severity: 'error',
      blocksDraft: true,
      message: messages.xBrowserImageUrlOnly,
    })
  }

  if (input.format === 'thread') {
    const unthreadable = incompatibleThreadProviders(input.targets)
    if (unthreadable.length > 0) {
      const label = input.providerLabel ?? ((p: string) => p)
      const list = input.formatList ?? ((items: string[]) => items.join(', '))
      const names = list(unthreadable.map(label))
      issues.push({
        code: 'incompatible_thread_targets',
        severity: 'error',
        blocksDraft: true,
        message: messages.incompatibleThreadTargets.replaceAll('{networks}', () => names),
      })
    }
  }

  return issues
}
