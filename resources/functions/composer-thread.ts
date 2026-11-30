export interface ComposerLinkPreview {
  source: string
  url: string
  domain: string
  title: string
  description: string
  image: string | null
}

export interface ComposerSegment {
  id: number
  text: string
  preview: ComposerLinkPreview | null
}

function httpUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  }
  catch {
    return null
  }
}

export function firstComposerLink(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"']+/i)?.[0]?.replace(/[),.;]+$/, '')
  return httpUrl(match)?.href ?? null
}
