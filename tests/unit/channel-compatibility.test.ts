import { describe, expect, test } from 'bun:test'
import {
  channelGroupFor,
  composerCompatibilityMessages,
  conflictingXHandles,
  evaluatePreflightBlockers,
  evaluateRedditTitle,
  findOverLimitTargets,
  incompatibleInstagramAspectRatios,
  incompatibleThreadProviders,
  isLongformProvider,
  isUnthreadableProvider,
  mixesLongformAndSocial,
  providerNameOf,
  requiresPrivateCrosspostConfirmation,
  textHasLink,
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
  ...composerCompatibilityMessages('en'),
  instagramImageRequired: 'Instagram requires an image.',
  redditSubredditRequired: 'Reddit requires a subreddit.',
  redditLinkUrlRequired: 'Reddit link posts require a destination URL.',
  mastodonPollWithImages: 'Mastodon cannot combine a poll with attached images.',
  xConflictingTransports: 'Choose either the X API or X browser connection for {handle}, not both.',
  xBrowserImageUrlOnly: 'The X browser session requires an uploaded image file instead of an image URL.',
  incompatibleThreadTargets: '{networks} cannot publish multi-post threads. Switch to Single post or unselect {networks}.',
  characterLimitSingle: 'Too long for {networks}. Shorten the post or customize the text per network.',
  characterLimitThreadOne: 'Post #{segment} is too long for {networks}. Shorten it before publishing.',
  characterLimitThreadMany: 'Posts {segments} are too long for {networks}. Shorten them before publishing.',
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
      { code: 'instagram_image_required', severity: 'error', blocksPublish: true, blocksDraft: false, message: compatMessages.instagramImageRequired },
    ])
    expect(evaluatePreflightBlockers({ ...basePreflight, targets, action: 'draft' }, compatMessages)).toEqual([
      { code: 'instagram_image_required', severity: 'warning', blocksPublish: true, blocksDraft: false, message: compatMessages.instagramImageRequired },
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
      { code: 'mastodon_poll_with_images', severity: 'error', blocksPublish: true, blocksDraft: true, message: compatMessages.mastodonPollWithImages },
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
      blocksPublish: true,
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

describe('channel compatibility: all-segment character limits (#304)', () => {
  const targets = [
    { key: 'twitter:1', provider: 'twitter', handle: 'alice', characterLimit: 280 },
    { key: 'bluesky:2', provider: 'bluesky', handle: 'alice.bsky.social', characterLimit: 300 },
    { key: 'linkedin:3', provider: 'linkedin', handle: 'Alice', characterLimit: 3000 },
  ]
  const label = (p: string) => p === 'twitter' ? 'X' : p === 'bluesky' ? 'Bluesky' : 'LinkedIn'
  const formatList = (items: string[]) => items.join(' and ')

  test('detects single-post overflow and honors per-network variants in both directions', () => {
    const longText = 'a'.repeat(320)
    expect(findOverLimitTargets(targets, 'single', [longText])).toEqual([
      { key: 'twitter:1', provider: 'twitter', limit: 280, segments: [1], maxCount: 320 },
      { key: 'bluesky:2', provider: 'bluesky', limit: 300, segments: [1], maxCount: 320 },
    ])

    // Short per-network variants clear X and Bluesky while LinkedIn keeps the 320-char shared post.
    expect(findOverLimitTargets(targets, 'single', [longText], {
      twitter: 'Short X summary',
      bluesky: 'Short Bluesky summary',
    })).toEqual([])

    // An over-limit Bluesky override flags even when shared text is short.
    expect(findOverLimitTargets(targets, 'single', ['Hi'], {
      bluesky: 'b'.repeat(302),
    })).toEqual([
      { key: 'bluesky:2', provider: 'bluesky', limit: 300, segments: [1], maxCount: 302 },
    ])
  })

  test('checks every segment in thread mode regardless of focus and blocks publish while allowing draft saves', () => {
    const thread = ['a'.repeat(310), 'Short second part', 'c'.repeat(290)]
    expect(findOverLimitTargets(targets, 'thread', thread)).toEqual([
      { key: 'twitter:1', provider: 'twitter', limit: 280, segments: [1, 3], maxCount: 310 },
      { key: 'bluesky:2', provider: 'bluesky', limit: 300, segments: [1], maxCount: 310 },
    ])

    const singleSegmentIssue = evaluatePreflightBlockers({
      ...basePreflight,
      targets,
      format: 'thread',
      action: 'publish',
      segments: ['a'.repeat(310), 'Short second part'],
      providerLabel: label,
      formatList,
    }, compatMessages)
    expect(singleSegmentIssue).toEqual([{
      code: 'character_limit_exceeded',
      severity: 'error',
      blocksPublish: true,
      blocksDraft: false,
      message: 'Post #1 is too long for X and Bluesky. Shorten it before publishing.',
    }])

    const multiSegmentIssue = evaluatePreflightBlockers({
      ...basePreflight,
      targets,
      format: 'thread',
      action: 'draft',
      segments: thread,
      providerLabel: label,
      formatList,
    }, compatMessages)
    expect(multiSegmentIssue).toEqual([{
      code: 'character_limit_exceeded',
      severity: 'warning',
      blocksPublish: true,
      blocksDraft: false,
      message: 'Posts #1 and #3 are too long for X and Bluesky. Shorten them before publishing.',
    }])

    const singlePostIssue = evaluatePreflightBlockers({
      ...basePreflight,
      targets,
      format: 'single',
      action: 'schedule',
      segments: ['a'.repeat(290)],
      providerLabel: label,
      formatList,
    }, compatMessages)
    expect(singlePostIssue).toEqual([{
      code: 'character_limit_exceeded',
      severity: 'error',
      blocksPublish: true,
      blocksDraft: false,
      message: 'Too long for X. Shorten the post or customize the text per network.',
    }])
  })
})

describe('channel compatibility: privacy, CW, and self-label crosspost warnings (#305)', () => {
  const mastodonAndPublic = [
    { key: 'mastodon:2', provider: 'mastodon', handle: '@alice@mastodon.social' },
    { key: 'bluesky:1', provider: 'bluesky', handle: 'alice.bsky.social' },
    { key: 'twitter:3', provider: 'twitter', handle: 'alice' },
  ]
  const label = (p: string) => p === 'twitter' ? 'X' : p === 'bluesky' ? 'Bluesky' : p === 'mastodon' ? 'Mastodon' : p
  const formatList = (items: string[]) => items.join(' and ')

  test('warns on Mastodon unlisted/private/direct visibility with public networks and requires confirmation only for private/direct', () => {
    const unlisted = evaluatePreflightBlockers({
      ...basePreflight,
      targets: mastodonAndPublic,
      mastodonVisibility: 'unlisted',
      providerLabel: label,
      formatList,
    }, composerCompatibilityMessages('en'))
    expect(unlisted).toEqual([{
      code: 'mastodon_visibility_public_crosspost',
      severity: 'warning',
      blocksPublish: false,
      blocksDraft: false,
      message: 'Mastodon is set to quiet public, while Bluesky and X will publish to normal public feeds.',
    }])
    expect(requiresPrivateCrosspostConfirmation(mastodonAndPublic, 'unlisted')).toEqual([])

    const followersOnly = evaluatePreflightBlockers({
      ...basePreflight,
      targets: mastodonAndPublic,
      mastodonVisibility: 'private',
      providerLabel: label,
      formatList,
    }, composerCompatibilityMessages('en'))
    expect(followersOnly).toEqual([{
      code: 'mastodon_visibility_public_crosspost',
      severity: 'warning',
      blocksPublish: false,
      blocksDraft: false,
      message: 'Mastodon visibility is restricted, but Bluesky and X will publish publicly.',
    }])
    expect(requiresPrivateCrosspostConfirmation(mastodonAndPublic, 'private')).toEqual(['bluesky', 'twitter'])
    expect(requiresPrivateCrosspostConfirmation(mastodonAndPublic, 'direct')).toEqual(['bluesky', 'twitter'])

    // Mastodon alone needs neither warning nor confirmation.
    const mastodonOnly = [{ key: 'mastodon:2', provider: 'mastodon', handle: '@alice@mastodon.social' }]
    expect(evaluatePreflightBlockers({
      ...basePreflight,
      targets: mastodonOnly,
      mastodonVisibility: 'direct',
      mastodonSpoiler: 'Spoiler',
    }, composerCompatibilityMessages('en'))).toEqual([])
    expect(requiresPrivateCrosspostConfirmation(mastodonOnly, 'private')).toEqual([])
  })

  test('warns when Mastodon content warnings or Bluesky self-labels will not carry to sibling networks', () => {
    const issues = evaluatePreflightBlockers({
      ...basePreflight,
      targets: mastodonAndPublic,
      mastodonVisibility: 'public',
      mastodonSpoiler: 'Movie spoilers',
      blueskyLabels: 'graphic-media',
      providerLabel: label,
      formatList,
    }, composerCompatibilityMessages('en'))

    expect(issues).toEqual([
      {
        code: 'mastodon_cw_crosspost',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message: 'Your Mastodon content warning will not hide this post on Bluesky and X.',
      },
      {
        code: 'bluesky_labels_crosspost',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message: 'Your Bluesky content labels will not be applied on Mastodon and X.',
      },
    ])

    // Spanish locale produces localized messages for all keys.
    const esIssues = evaluatePreflightBlockers({
      ...basePreflight,
      targets: mastodonAndPublic,
      mastodonVisibility: 'private',
      mastodonSpoiler: 'Spoilers',
      blueskyLabels: 'nudity',
      providerLabel: label,
      formatList: items => items.join(' y '),
    }, composerCompatibilityMessages('es'))
    expect(esIssues.map(issue => issue.code)).toEqual([
      'mastodon_visibility_public_crosspost',
      'mastodon_cw_crosspost',
      'bluesky_labels_crosspost',
    ])
    expect(esIssues[0]?.message).toContain('Bluesky y X')
  })
})

describe('channel compatibility: media hosting, aspect ratio, and Instagram links (#306)', () => {
  const label = (p: string) => p === 'instagram' ? 'Instagram' : p === 'threads' ? 'Threads' : p
  const formatList = (items: string[]) => items.join(' and ')

  test('warns with a Settings link when local files are attached for Instagram/Threads without public hosting', () => {
    const targets = [
      { key: 'instagram:1', provider: 'instagram', handle: 'alice' },
      { key: 'threads:2', provider: 'threads', handle: 'alice' },
    ]
    const issues = evaluatePreflightBlockers({
      ...basePreflight,
      targets,
      hasUploadedImages: true,
      mediaHostingReady: false,
      providerLabel: label,
      formatList,
    }, composerCompatibilityMessages('en'))

    expect(issues).toEqual([{
      code: 'media_hosting_required',
      severity: 'warning',
      blocksPublish: false,
      blocksDraft: false,
      message: 'Instagram and Threads needs a public image address. Enable Temporary image links in Settings -> General or paste a public image URL.',
      actionHref: '/settings?pane=general',
      actionLabel: 'Open Settings',
    }])

    // Ready hosting or URL-only image clears the hosting warning.
    expect(evaluatePreflightBlockers({
      ...basePreflight,
      targets,
      hasUploadedImages: true,
      mediaHostingReady: true,
    }, composerCompatibilityMessages('en'))).toEqual([])
    expect(evaluatePreflightBlockers({
      ...basePreflight,
      targets,
      hasUploadedImages: false,
      hasImageUrl: true,
      mediaHostingReady: false,
    }, composerCompatibilityMessages('en'))).toEqual([])
  })

  test('flags Instagram images outside 4:5 to 1.91:1 and non-clickable caption links', () => {
    expect(incompatibleInstagramAspectRatios([
      { width: 1080, height: 1350 }, // 4:5 exact
      { width: 1910, height: 1000 }, // 1.91:1 exact
      { width: 1080, height: 1080 }, // 1:1
    ])).toEqual([])
    expect(incompatibleInstagramAspectRatios([
      { width: 1170, height: 2532 }, // tall iPhone screenshot (0.46)
      { width: 1080, height: 1080 },
      { width: 2400, height: 800 }, // ultra-wide banner (3.0)
    ])).toEqual([1, 3])

    expect(textHasLink('Read https://postline.app/docs')).toBe(true)
    expect(textHasLink('Visit postline.app for updates')).toBe(true)
    expect(textHasLink('Plain caption with @handle')).toBe(false)

    const igTarget = [{ key: 'instagram:1', provider: 'instagram', handle: 'alice' }]
    const issues = evaluatePreflightBlockers({
      ...basePreflight,
      targets: igTarget,
      hasUploadedImages: true,
      mediaHostingReady: true,
      imageDimensions: [{ width: 1170, height: 2532 }],
      segments: ['New release at https://postline.app'],
      providerLabel: label,
      formatList,
    }, composerCompatibilityMessages('en'))

    expect(issues.map(issue => issue.code)).toEqual(['instagram_aspect_ratio', 'instagram_links_not_clickable'])

    // Removing the URL in an Instagram per-network variant clears the link warning.
    const variantCleared = evaluatePreflightBlockers({
      ...basePreflight,
      targets: igTarget,
      hasUploadedImages: true,
      mediaHostingReady: true,
      imageDimensions: [{ width: 1080, height: 1350 }],
      segments: ['New release at https://postline.app'],
      variants: { instagram: 'New release! Link in bio.' },
      providerLabel: label,
      formatList,
    }, composerCompatibilityMessages('en'))
    expect(variantCleared).toEqual([])
  })
})

describe('channel compatibility: Reddit crosspost title and link/image checks (#307)', () => {
  const redditTarget = [{ key: 'reddit:7', provider: 'reddit', handle: 'alice' }]

  test('evaluates explicit and body-derived Reddit titles against the 300-character limit', () => {
    expect(evaluateRedditTitle('Short title', 'a'.repeat(400))).toEqual({
      effectiveTitle: 'Short title',
      length: 11,
      limit: 300,
      derivedFromBody: false,
      exceedsLimit: false,
    })

    const derived = evaluateRedditTitle('', `# ${'w'.repeat(315)}\nSecond line`)
    expect(derived.derivedFromBody).toBe(true)
    expect(derived.length).toBe(315)
    expect(derived.exceedsLimit).toBe(true)

    const explicitTooLong = evaluateRedditTitle('t'.repeat(305), 'Short body')
    expect(explicitTooLong.derivedFromBody).toBe(false)
    expect(explicitTooLong.exceedsLimit).toBe(true)
  })

  test('warns on over-300 Reddit titles and Reddit link posts combined with attached images in EN and ES', () => {
    const enIssues = evaluatePreflightBlockers({
      ...basePreflight,
      targets: redditTarget,
      redditSubreddit: 'r/programming',
      redditKind: 'link',
      redditUrl: 'https://postline.app',
      hasUploadedImages: true,
      segments: ['x'.repeat(320)],
    }, composerCompatibilityMessages('en'))

    expect(enIssues).toEqual([
      {
        code: 'reddit_link_ignores_images',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message: composerCompatibilityMessages('en').redditLinkIgnoresImages,
      },
      {
        code: 'reddit_title_truncated',
        severity: 'warning',
        blocksPublish: false,
        blocksDraft: false,
        message: 'Reddit will derive its title from the first line (320 / 300 characters) and truncate it. Enter a shorter Title above.',
      },
    ])

    // Explicit short title clears truncation warning while keeping link+image warning.
    const esIssues = evaluatePreflightBlockers({
      ...basePreflight,
      targets: redditTarget,
      redditSubreddit: 'r/programming',
      redditKind: 'link',
      redditUrl: 'https://postline.app',
      hasUploadedImages: true,
      title: 'Lanzamiento de Postline 1.0',
      segments: ['x'.repeat(320)],
    }, composerCompatibilityMessages('es'))

    expect(esIssues).toEqual([{
      code: 'reddit_link_ignores_images',
      severity: 'warning',
      blocksPublish: false,
      blocksDraft: false,
      message: composerCompatibilityMessages('es').redditLinkIgnoresImages,
    }])
  })
})
