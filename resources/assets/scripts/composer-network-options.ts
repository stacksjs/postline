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
}

/** Network-specific fields are read only when this post is saved or published. */
export function readNetworkOptions(fields: ComposerNetworkFields, networks: { mastodon: boolean, bluesky: boolean, blog?: boolean }) {
  const choices = networks.mastodon ? fields.pollChoices.trim() : ''
  const labels = networks.bluesky ? fields.blueskyLabels.trim() : ''
  const blog = Boolean(networks.blog)
  const blogTags = blog ? fields.blogTags.trim() : ''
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
  }
}

/** Restore a saved poll, quote, or Open Times blog option before Composer controls mount. */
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
  }
}
