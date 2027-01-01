import { describe, expect, test } from 'bun:test'
import {
  channelGroupFor,
  conflictingXHandles,
  evaluatePreflightBlockers,
  incompatibleThreadProviders,
  isLongformProvider,
  isUnthreadableProvider,
  mixesLongformAndSocial,
  providerNameOf,
} from '../../app/Support/Social/channel-compatibility'
import { composeSubmission } from '../../resources/assets/scripts/composer-submit'
import {
  composerSelectAllKeys,
  composerSelection,
  composerTargets,
  composerToggleTarget,
} from '../../resources/functions/composer-targets'

const baseAccount = { displayName: null, avatar: null, expiresAt: null, expiresSoon: false }

const sampleTargets = composerTargets([
  {
    provider: 'bluesky',
    connected: true,
    canPublish: true,
    handle: 'alice.bsky.social',
    characterLimit: 300,
    authStatus: 'connected',
    accounts: [
      { ...baseAccount, id: 1, provider: 'bluesky', handle: 'alice.bsky.social', connected: true, canPublish: true, isDefault: true, authStatus: 'connected' },
    ],
  },
  {
    provider: 'mastodon',
    connected: true,
    canPublish: true,
    handle: '@alice@mastodon.social',
    characterLimit: 500,
    authStatus: 'connected',
    accounts: [
      { ...baseAccount, id: 2, provider: 'mastodon', handle: '@alice@mastodon.social', connected: true, canPublish: true, isDefault: true, authStatus: 'connected' },
    ],
  },
  {
    provider: 'opentimes',
    connected: true,
    canPublish: true,
    handle: 'Kyoto Journal',
    characterLimit: 10000,
    authStatus: 'connected',
    accounts: [
      { ...baseAccount, id: 3, provider: 'opentimes', handle: 'Kyoto Journal', connected: true, canPublish: true, isDefault: true, authStatus: 'connected' },
      { ...baseAccount, id: 4, provider: 'opentimes', handle: 'Osaka Notes', connected: true, canPublish: true, isDefault: false, authStatus: 'connected' },
    ],
  },
  {
    provider: 'blog',
    connected: true,
    canPublish: true,
    handle: 'Postline Blog',
    characterLimit: 10000,
    authStatus: 'connected',
    accounts: [],
  },
])

describe('channel compatibility: long-form vs social (#301)', () => {
  test('classifies blog and opentimes as long-form and all other networks as social', () => {
    expect(isLongformProvider('blog')).toBe(true)
    expect(isLongformProvider('opentimes')).toBe(true)
    expect(isLongformProvider('bluesky')).toBe(false)
    expect(isLongformProvider('reddit')).toBe(false)
    expect(channelGroupFor('blog')).toBe('longform')
    expect(channelGroupFor('opentimes')).toBe('longform')
    expect(channelGroupFor('twitter')).toBe('social')
    expect(providerNameOf('OpenTimes:4')).toBe('opentimes')
    expect(providerNameOf({ provider: 'bluesky' })).toBe('bluesky')
  })

  test('detects mixed long-form and social target lists while allowing compatible groups', () => {
    expect(mixesLongformAndSocial(['blog', 'opentimes:3'])).toBe(false)
    expect(mixesLongformAndSocial(['bluesky:1', 'mastodon:2', 'linkedin'])).toBe(false)
    expect(mixesLongformAndSocial(['blog', 'bluesky:1'])).toBe(true)
    expect(mixesLongformAndSocial(['opentimes:3', 'twitter'])).toBe(true)
    expect(mixesLongformAndSocial([{ provider: 'blog' }, { provider: 'instagram' }])).toBe(true)
  })

  test('composerSelection defaults to social channels when available and falls back to long-form otherwise', () => {
    expect(composerSelection(sampleTargets, [])).toEqual(['bluesky:1', 'mastodon:2'])

    const longformOnly = sampleTargets.filter(target => isLongformProvider(target.provider))
    expect(composerSelection(longformOnly, [])).toEqual(['opentimes:3', 'blog'])

    // Sanitizes any legacy mixed selection to the first valid group.
    expect(composerSelection(sampleTargets, ['bluesky:1', 'blog', 'mastodon:2'])).toEqual(['bluesky:1', 'mastodon:2'])
    expect(composerSelection(sampleTargets, ['blog', 'bluesky:1', 'opentimes:3'])).toEqual(['blog', 'opentimes:3'])
  })

  test('composerToggleTarget switches groups cleanly and keeps blog + opentimes compatible', () => {
    expect(composerToggleTarget(sampleTargets, ['bluesky:1', 'mastodon:2'], 'blog')).toEqual({
      selected: ['blog'],
      switchedTo: 'longform',
    })

    expect(composerToggleTarget(sampleTargets, ['blog'], 'opentimes:3')).toEqual({
      selected: ['blog', 'opentimes:3'],
      switchedTo: null,
    })

    expect(composerToggleTarget(sampleTargets, ['blog', 'opentimes:3'], 'bluesky:1')).toEqual({
      selected: ['bluesky:1'],
      switchedTo: 'social',
    })

    expect(composerToggleTarget(sampleTargets, ['bluesky:1', 'mastodon:2'], 'bluesky:1')).toEqual({
      selected: ['mastodon:2'],
      switchedTo: null,
    })
  })

  test('composerSelectAllKeys scopes Select all to the active channel group', () => {
    expect(composerSelectAllKeys(sampleTargets)).toEqual(['bluesky:1', 'mastodon:2'])
    expect(composerSelectAllKeys(sampleTargets, ['bluesky:1'])).toEqual(['bluesky:1', 'mastodon:2'])
    expect(composerSelectAllKeys(sampleTargets, ['blog'])).toEqual(['opentimes:3', 'opentimes:4', 'blog'])
    expect(composerSelectAllKeys(sampleTargets, ['opentimes:3'])).toEqual(['opentimes:3', 'opentimes:4', 'blog'])
  })

  test('composeSubmission preserves long-form typography markers for Open Times alone and strips them for social targets', () => {
    const emptyFields = {
      pollChoices: '',
      pollMinutes: '1440',
      pollMultiple: false,
      pollHideTotals: false,
      mastodonQuote: '',
      blueskyQuote: '',
      blueskyLabels: '',
      blogAccess: 'free' as const,
      blogTags: '',
      blogSendNewsletter: false,
      redditSubreddit: '',
      redditKind: 'self' as const,
      redditUrl: '',
      redditFlairId: '',
      redditFlairText: '',
      redditNsfw: false,
      redditSpoiler: false,
    }
    const richBody = '{font:serif}{size:24}Opening heading{/size}{/font}\n\nParagraph text.'

    const openTimesOnly = composeSubmission({
      posts: [{ id: 1, text: richBody, preview: null }],
      providers: ['opentimes:3'],
      title: 'Issue 1',
      imageUrl: '',
      attachments: [],
      networks: ['opentimes'],
      networkFields: emptyFields,
      language: '',
      mastodonVisibility: 'public',
      mastodonSpoiler: '',
      linkedinFirstComment: '',
      instagramFirstComment: '',
      variants: {},
    })
    expect(openTimesOnly.text).toBe(richBody)

    const socialOnly = composeSubmission({
      posts: [{ id: 1, text: richBody, preview: null }],
      providers: ['bluesky:1'],
      title: undefined,
      imageUrl: '',
      attachments: [],
      networks: ['bluesky'],
      networkFields: emptyFields,
      language: '',
      mastodonVisibility: 'public',
      mastodonSpoiler: '',
      linkedinFirstComment: '',
      instagramFirstComment: '',
      variants: {},
    })
    expect(socialOnly.text).toBe('Opening heading\n\nParagraph text.')
  })
})

const compatMessages = {
  instagramImageRequired: 'Instagram requires an image.',
  redditSubredditRequired: 'Reddit requires a subreddit.',
  redditLinkUrlRequired: 'Reddit link posts require a destination URL.',
  mastodonPollWithImages: 'Mastodon cannot combine a poll with attached images.',
  xConflictingTransports: 'Choose either the X API or X browser connection for {handle}, not both.',
  xBrowserImageUrlOnly: 'The X browser session requires an uploaded image file instead of an image URL.',
  incompatibleThreadTargets: '{networks} cannot publish multi-post threads. Switch to Single post or unselect {networks}.',
}

const basePreflight = {
  targets: [{ key: 'bluesky:1', provider: 'bluesky', handle: 'alice.bsky.social' }],
  action: 'publish' as const,
  hasUploadedImages: false,
  hasImageUrl: false,
  hasVideo: false,
  hasMastodonPoll: false,
  redditSubreddit: '',
  redditKind: 'self' as const,
  redditUrl: '',
}

describe('channel compatibility: pre-flight blockers (#302)', () => {
  test('blocks Instagram without an image on publish/schedule and warns on draft', () => {
    const targets = [{ key: 'instagram:5', provider: 'instagram', handle: 'alice' }]
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, action: 'publish' }, compatMessages)).toEqual([
      { code: 'instagram_image_required', severity: 'error', blocksDraft: false, message: compatMessages.instagramImageRequired },
    ])
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, action: 'draft' }, compatMessages)).toEqual([
      { code: 'instagram_image_required', severity: 'warning', blocksDraft: false, message: compatMessages.instagramImageRequired },
    ])
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, hasUploadedImages: true }, compatMessages)).toEqual([])
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, hasImageUrl: true }, compatMessages)).toEqual([])
  })

  test('blocks Reddit without a subreddit on publish/schedule and requires URL for link posts', () => {
    const targets = [{ key: 'reddit:7', provider: 'reddit', handle: 'alice' }]
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, action: 'schedule' }, compatMessages).map(issue => [issue.code, issue.severity])).toEqual([
      ['reddit_subreddit_required', 'error'],
    ])
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, action: 'draft', redditKind: 'link' }, compatMessages).map(issue => [issue.code, issue.severity])).toEqual([
      ['reddit_subreddit_required', 'warning'],
      ['reddit_link_url_required', 'error'],
    ])
    expect(evaluatePreflightBlockers({
      ...basePreflight,
      targets,
      redditSubreddit: 'r/programming',
      redditKind: 'link',
      redditUrl: 'https://example.com',
    }, compatMessages)).toEqual([])
  })

  test('blocks Mastodon polls combined with attached images or image URLs', () => {
    const targets = [{ key: 'mastodon:2', provider: 'mastodon', handle: '@alice@mastodon.social' }]
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, hasMastodonPoll: true, hasUploadedImages: true }, compatMessages)).toEqual([
      { code: 'mastodon_poll_with_images', severity: 'error', blocksDraft: true, message: compatMessages.mastodonPollWithImages },
    ])
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, hasMastodonPoll: true, hasUploadedImages: false }, compatMessages)).toEqual([])
  })

  test('blocks conflicting X API + browser transports for the same handle and X browser with URL-only images', () => {
    const targets = [
      { key: 'twitter:10', provider: 'twitter', handle: '@PostlineApp', transport: 'api' as const },
      { key: 'twitter:11', provider: 'twitter', handle: 'postlineapp', transport: 'browser' as const },
    ]
    expect(conflictingXHandles(targets)).toEqual(['postlineapp'])
    const issues = evaluatePreflightBlockers({ ...basePreflight, targets, hasImageUrl: true }, compatMessages)
    expect(issues.map(issue => issue.code)).toEqual(['x_conflicting_transports', 'x_browser_image_url_only'])
    expect(issues[0]?.message).toContain('@postlineapp')

    // Distinct X handles across API and browser are allowed.
    const distinct = [
      { key: 'twitter:10', provider: 'twitter', handle: '@brand', transport: 'api' as const },
      { key: 'twitter:12', provider: 'twitter', handle: '@founder', transport: 'browser' as const },
    ]
    expect(evaluatePreflightBlockers({ ...basePreflight, targets: distinct, hasUploadedImages: true }, compatMessages)).toEqual([])
  })
})

describe('channel compatibility: multi-post thread guards (#303)', () => {
  test('flags instagram, blog, opentimes, and reddit as unthreadable while allowing bluesky, x, mastodon, threads, and linkedin', () => {
    for (const provider of ['instagram', 'blog', 'opentimes', 'reddit'])
      expect(isUnthreadableProvider(provider)).toBe(true)
    for (const provider of ['bluesky', 'twitter', 'mastodon', 'threads', 'linkedin'])
      expect(isUnthreadableProvider(provider)).toBe(false)

    expect(incompatibleThreadProviders(['bluesky:1', 'instagram:2', 'reddit:3', 'instagram:4'])).toEqual(['instagram', 'reddit'])
    expect(incompatibleThreadProviders(['bluesky:1', 'twitter:2', 'linkedin:3', 'mastodon:4', 'threads:5'])).toEqual([])
  })

  test('blocks incompatible networks in thread mode while keeping LinkedIn non-blocking', () => {
    const issues = evaluatePreflightBlockers({
      ...basePreflight,
      format: 'thread',
      hasUploadedImages: true,
      redditSubreddit: 'r/programming',
      targets: [
        { key: 'bluesky:1', provider: 'bluesky', handle: 'alice.bsky.social' },
        { key: 'instagram:5', provider: 'instagram', handle: 'alice' },
        { key: 'reddit:7', provider: 'reddit', handle: 'alice' },
      ],
      providerLabel: p => p === 'instagram' ? 'Instagram' : p === 'reddit' ? 'Reddit' : p,
      formatList: items => items.join(' and '),
    }, compatMessages)

    expect(issues).toEqual([{
      code: 'incompatible_thread_targets',
      severity: 'error',
      blocksDraft: true,
      message: 'Instagram and Reddit cannot publish multi-post threads. Switch to Single post or unselect Instagram and Reddit.',
    }])

    expect(evaluatePreflightBlockers({
      ...basePreflight,
      format: 'thread',
      targets: [
        { key: 'bluesky:1', provider: 'bluesky', handle: 'alice.bsky.social' },
        { key: 'linkedin:4', provider: 'linkedin', handle: 'Alice' },
      ],
    }, compatMessages)).toEqual([])
  })
})
