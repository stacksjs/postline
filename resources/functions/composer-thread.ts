import { ensureLinkInText, extractFirstLink, needsLinkInBody, stripLinkFromText, textContainsLink } from '../../app/Support/Social/link-extract'

export { ensureLinkInText, extractFirstLink, needsLinkInBody, stripLinkFromText, textContainsLink }

export interface ComposerLinkPreview {
  source: string
  url: string
  domain: string
  title: string
  description: string
  image: string | null
  /** Kept attached even after the author hides the raw URL from the caption. */
  pinned?: boolean
}

export interface ComposerSegment {
  id: number
  text: string
  preview: ComposerLinkPreview | null
}

export function firstComposerLink(text: string): string | null {
  return extractFirstLink(text)?.url ?? null
}
