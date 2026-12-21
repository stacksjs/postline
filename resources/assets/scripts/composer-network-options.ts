import type { PostOptions } from '../../../app/Support/Social/post-options'

export interface ComposerNetworkFields {
  pollChoices: string
  pollMinutes: string
  pollMultiple: boolean
  pollHideTotals: boolean
  mastodonQuote: string
  blueskyQuote: string
  blueskyLabels: string
  blogAccess: 'free' | 'paid'
  blogTags: string
  blogSendNewsletter: boolean
  redditSubreddit: string
  redditKind: 'self' | 'link'
  redditUrl: string
  redditFlairId: string
  redditFlairText: string
  redditNsfw: boolean
  redditSpoiler: boolean
}

/** Network-specific fields are read only when this post is saved or published. */
export function readNetworkOptions(fields: ComposerNetworkFields, networks: { mastodon: boolean, bluesky: boolean, blog?: boolean, reddit?: boolean }) {
  const choices = networks.mastodon ? fields.pollChoices.trim() : ''
  const labels = networks.bluesky ? fields.blueskyLabels.trim() : ''
  const blog = Boolean(networks.blog)
  const blogTags = blog ? fields.blogTags.trim() : ''
  const reddit = Boolean(networks.reddit)
  return {
    mastodon_poll: choices ? JSON.stringify({
      options: choices.split('\n').map(choice => choice.trim()).filter(Boolean),
      expiresIn: Number(fields.pollMinutes) * 60,
      multiple: fields.pollMultiple,
      hideTotals: fields.pollHideTotals,
    }) : '',
    mastodon_quote: networks.mastodon ? fields.mastodonQuote.trim() : '',
    bluesky_quote: networks.bluesky ? fields.blueskyQuote.trim() : '',
    bluesky_labels: labels ? JSON.stringify(labels.split(',').map(label => label.trim()).filter(Boolean)) : '',
    blog_access: blog && fields.blogAccess === 'paid' ? 'paid' : '',
    blog_tags: blogTags ? JSON.stringify(blogTags.split(',').map(tag => tag.trim()).filter(Boolean)) : '',
    blog_send_newsletter: blog && fields.blogSendNewsletter ? '1' : '',
    reddit_subreddit: reddit ? fields.redditSubreddit.trim() : '',
    reddit_kind: reddit && fields.redditKind === 'link' ? 'link' : '',
    reddit_url: reddit && fields.redditKind === 'link' ? fields.redditUrl.trim() : '',
    reddit_flair_id: reddit ? fields.redditFlairId.trim() : '',
    reddit_flair_text: reddit ? fields.redditFlairText.trim() : '',
    reddit_nsfw: reddit && fields.redditNsfw ? '1' : '',
    reddit_spoiler: reddit && fields.redditSpoiler ? '1' : '',
  }
}

/** Restore a saved poll, quote, Reddit, or Open Times blog option before Composer controls mount. */
export function restoreNetworkOptions(options: PostOptions, defaults: ComposerNetworkFields): ComposerNetworkFields {
  const poll = options.mastodon?.poll
  return {
    ...defaults,
    pollChoices: poll?.options.join('\n') ?? defaults.pollChoices,
    pollMinutes: poll ? String(poll.expiresIn / 60) : defaults.pollMinutes,
    pollMultiple: Boolean(poll?.multiple),
    pollHideTotals: Boolean(poll?.hideTotals),
    mastodonQuote: options.mastodon?.quote ?? defaults.mastodonQuote,
    blueskyQuote: options.bluesky?.quote ?? defaults.blueskyQuote,
    blueskyLabels: options.bluesky?.selfLabels?.join(', ') ?? defaults.blueskyLabels,
    blogAccess: options.blog?.access === 'paid' ? 'paid' : defaults.blogAccess,
    blogTags: options.blog?.tags?.join(', ') ?? defaults.blogTags,
    blogSendNewsletter: Boolean(options.blog?.sendNewsletter),
    redditSubreddit: options.reddit?.subreddit ?? defaults.redditSubreddit,
    redditKind: options.reddit?.kind === 'link' ? 'link' : defaults.redditKind,
    redditUrl: options.reddit?.url ?? defaults.redditUrl,
    redditFlairId: options.reddit?.flairId ?? defaults.redditFlairId,
    redditFlairText: options.reddit?.flairText ?? defaults.redditFlairText,
    redditNsfw: Boolean(options.reddit?.nsfw),
    redditSpoiler: Boolean(options.reddit?.spoiler),
  }
}

export interface RedditSubredditChoice {
  name: string
  title: string
}

export interface RedditFlairChoice {
  id: string
  text: string
}

export async function fetchRedditSubreddits(signal?: AbortSignal): Promise<RedditSubredditChoice[]> {
  const res = await fetch('/api/postline/reddit/meta', { signal })
  const payload = await res.json().catch(() => null)
  return Array.isArray(payload?.data?.subreddits) ? payload.data.subreddits : []
}

export async function fetchRedditFlairs(subreddit: string, signal?: AbortSignal): Promise<RedditFlairChoice[]> {
  const sr = subreddit.trim().replace(/^\/?r\//i, '')
  if (!sr || /^u[/_]/i.test(sr)) return []
  const res = await fetch(`/api/postline/reddit/meta?subreddit=${encodeURIComponent(sr)}`, { signal })
  const payload = await res.json().catch(() => null)
  return Array.isArray(payload?.data?.flairs) ? payload.data.flairs : []
}
