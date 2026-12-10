import { stripBlogFontSizeMarkers } from './blog-markdown'

/** Strip Markdown block and inline syntax when deriving a plain-text fallback title. */
export function plainMarkdownTitle(line: string): string {
  let value = stripBlogFontSizeMarkers(line).trim()
    .replace(/^(?:>\s*)+/, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/^(?:[-*+]\s+|\d+\.\s+)/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')

  let previous = ''
  while (value !== previous) {
    previous = value
    value = value
      .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
      .replace(/(\*|_)(.+?)\1/g, '$2')
  }
  return value.replace(/\s+/g, ' ').trim()
}

/** Separate the title and Markdown body the same way for previews and publication. */
export function blogArticle(text: string, title?: string): { title: string, body: string } {
  const explicitTitle = title?.trim()
  const lines = text.split('\n')
  const first = lines.findIndex(line => line.trim())
  const fallbackTitle = first >= 0 ? plainMarkdownTitle(lines[first]!) : ''
  return {
    title: (explicitTitle || fallbackTitle || 'Untitled post').slice(0, 200),
    body: explicitTitle ? text.trim() : lines.slice(first + 1).join('\n').trim() || text.trim(),
  }
}
