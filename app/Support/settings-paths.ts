export const SETTINGS_PATH = '/settings'
export const CHANNELS_PATH = '/settings?pane=channels'
export const CLEANUP_PATH = '/settings?pane=deletion'

export function channelsPath(query?: URLSearchParams): string {
  if (!query?.size) return CHANNELS_PATH
  const params = new URLSearchParams({ pane: 'channels' })
  for (const [key, value] of query) {
    if (key !== 'pane') params.append(key, value)
  }
  return `${SETTINGS_PATH}?${params}`
}
