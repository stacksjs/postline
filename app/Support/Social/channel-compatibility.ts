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

export function isLongformProvider(provider: string): provider is LongformProvider {
  return provider === 'blog' || provider === 'opentimes'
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
