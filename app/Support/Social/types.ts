/**
 * Postline's social types.
 *
 * Eight of these used to be hand-copied from `@stacksjs/socials`, byte for
 * byte, and were drifting silently - `PublishPostInput` had already forked. The
 * framework is where the crossposting contract lives (it ships drivers for
 * Bluesky, Mastodon, X, Threads, LinkedIn, Instagram and Facebook), so the
 * shared ones are re-exported from there rather than restated.
 *
 * Re-exported through this module rather than imported directly by the twenty
 * consumers, so `import { ... } from '../../Support/Social/types'` keeps
 * working and the app keeps one place to see its own social surface.
 *
 * What stays local, and why, is below. The rule: if it is identical to core,
 * it is a re-export; if it genuinely differs, it is declared here with the
 * reason.
 */

import type { PostVideo, SocialPublishingProvider } from '@stacksjs/socials'

export type {
  /** One page of an account's own posts, for a purge. */
  AuthoredPost,
  AuthoredPostPage,
  BlueskySession,
  BlueskySessionCredentials,
  RemotePostRef,
  SocialIdentityCredentials,
  TimelineQuery,
  TimelineResult,
} from '@stacksjs/socials'

/**
 * One timeline post.
 *
 * Core names this `TimelineItem` as of stacksjs/stacks#2207, but Postline
 * installs `@stacksjs/socials` from the registry, so it cannot re-export the
 * name until a release carries it. Derived from `TimelineResult` in the
 * meantime, which is the same type by construction - swap this for a
 * re-export once the version lands.
 */
export type TimelineItem = import('@stacksjs/socials').TimelineResult['items'][number]

/**
 * Core's publishing providers plus Postline's own one.
 *
 * `blog` is the long-form target: publishing to it writes a post on your own
 * blog.
 *
 * It is deliberately modelled as a provider rather than as a separate concept.
 * A place you publish to is a place you publish to, and making ours the
 * exception would mean every scheduling, variant, queue and metrics path
 * needing to know about it. The framework does not know about it, so the union
 * extends rather than replaces, and a provider added upstream still arrives
 * here for free.
 */
export type SocialProvider = SocialPublishingProvider | 'blog' | 'reddit' | 'opentimes'

/**
 * Kept local, but only just: core's `PublishPostInput` is a strict superset.
 *
 * It carries everything here plus `langs`, `reply` and `facets`, and the one
 * thing stopping a straight re-export is optionality - this requires
 * `media[].url`, core allows `url` OR `bytes` because Bluesky uploads a blob.
 * Verified both directions: a value of this type is assignable to core's, and
 * core's is not assignable to this.
 *
 * So adopting core's means auditing every `media` consumer for a missing
 * `url`. Worth doing, but it is a behaviour change rather than a type move.
 */
export interface PublishPostInput {
  text: string
  scheduledAt?: string
  external?: {
    uri: string
    title: string
    description?: string
  }
  media?: Array<{
    url: string
    altText?: string
  }>
}

/**
 * Kept local: structurally core's `PublishedPost`, but `provider` is the
 * extended union above, so a blog crosspost can be represented.
 */
export interface PublishedPost {
  provider: SocialProvider
  uri: string
  cid?: string
  url?: string
}

/** Optional content attached to a post: a link card and/or media. */
export interface PublishContent {
  /** Explicit post title — used by long-form targets (blog); ignored by social providers. */
  title?: string
  external?: {
    uri: string
    title: string
    description?: string
  }
  /**
   * Attached media. Instagram needs a public `url`; Bluesky uploads
   * `bytes` (or fetches `url`) as a blob.
   */
  media?: Array<{
    url?: string
    bytes?: Uint8Array
    mimeType?: string
    altText?: string
  }>
  video?: PostVideo
  /** The post's language, and Mastodon's visibility and content warning. */
  options?: import('./post-options').PostOptions
  /** Conversation references for a public reply or a chained thread segment. */
  reply?: {
    root: { uri: string, cid: string }
    parent: { uri: string, cid: string }
  }
  /** A persisted public reply can only be sent through this original target. */
  replyTarget?: string
  /**
   * Per-provider body overrides. A provider listed here publishes its own text
   * instead of the shared body; every other provider inherits. Resolved once in
   * `CrosspostService.publishExisting` via `resolveVariantBody`, so drivers
   * never see this field.
   *
   * Exists because networks have wildly different limits (Twitter 280 through
   * blog 10000) and a single body forces the tightest one on all of them.
   */
  variants?: Partial<Record<SocialProvider, string>>
}

export interface FirstCommentOutcome {
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'uncertain'
  remoteId?: string | null
  error?: string
}

/** Outcome of publishing one post to a single target during a crosspost. */
export interface CrosspostTargetResult {
  provider: SocialProvider
  ok: boolean
  url?: string
  uri?: string
  cid?: string
  targetId?: number
  firstComment?: FirstCommentOutcome
  error?: string
  /**
   * The `social_identities` row it went out through, when the network has
   * accounts. With several accounts on one network, `provider` alone no longer
   * says which result is which.
   */
  identityId?: number
  /** That account's handle, so a failure can say which account it was. */
  handle?: string
  /** The target spec this result answers (`bluesky:12`, or `blog`). */
  target?: string
  /**
   * On a failure: whether sending again could work, and how long the network
   * asked us to wait. Absent means do not retry.
   */
  retry?: import('./retry').RetryHint
}

/**
 * The narrow surface a bulk purge needs from a provider. Each social service
 * builds one of these so token refresh and identity lookup stay owned by the
 * service that already knows how to do them.
 */
export interface ProviderPurgeAdapter {
  provider: SocialProvider
  identityId: number
  handle: string
  transport?: 'api' | 'browser'
  /** One page of the account's own posts. Browser adapters can stop without a cursor. */
  listPage: (cursor?: string) => Promise<import('@stacksjs/socials').AuthoredPostPage & { truncated?: boolean }>
  deletePost: (ref: import('@stacksjs/socials').RemotePostRef) => Promise<void>
  /** Optional native bulk-delete batch endpoint (e.g. Bluesky applyWrites). */
  deletePosts?: (refs: import('@stacksjs/socials').RemotePostRef[]) => Promise<void>
}

/**
 * Postline's driver contract. Core's `SocialPublishingDriver` is the same
 * shape minus the two Bluesky session hooks and with core's narrower provider
 * union, so this stays local until session handling moves upstream.
 */
export interface SocialDriver {
  provider: SocialProvider
  characterLimit: number
  createSession?: (credentials: import('@stacksjs/socials').BlueskySessionCredentials) => Promise<import('@stacksjs/socials').BlueskySession>
  refreshSession?: (refreshToken: string) => Promise<import('@stacksjs/socials').BlueskySession>
  publish: (identity: import('@stacksjs/socials').SocialIdentityCredentials, post: PublishPostInput) => Promise<PublishedPost>
  timeline: (identity: import('@stacksjs/socials').SocialIdentityCredentials, query?: import('@stacksjs/socials').TimelineQuery) => Promise<import('@stacksjs/socials').TimelineResult>
}
