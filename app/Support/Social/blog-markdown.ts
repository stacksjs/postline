export const BLOG_FONT_SIZES = [12, 14, 16, 18, 20, 24, 30, 36] as const
export type BlogFontSize = (typeof BLOG_FONT_SIZES)[number]
export const DEFAULT_BLOG_FONT_SIZE: BlogFontSize = 18

export const BLOG_FONT_SIZE_CLASS: Readonly<Record<Exclude<BlogFontSize, 18>, string>> = {
  12: 'text-xs',
  14: 'text-sm',
  16: 'text-base',
  20: 'text-xl',
  24: 'text-2xl',
  30: 'text-3xl',
  36: 'text-4xl',
}

export const BLOG_CLASS_TO_FONT_SIZE: Readonly<Record<string, BlogFontSize>> = {
  'text-xs': 12,
  'text-sm': 14,
  'text-base': 16,
  'text-lg': 18,
  'text-xl': 20,
  'text-2xl': 24,
  'text-3xl': 30,
  'text-4xl': 36,
}

const FONT_SIZE_MARKER_RE = /\{size:(12|14|16|18|20|24|30|36)\}|\{\/size\}/g
const INNER_FONT_SIZE_SPAN_RE = /\{size:(12|14|16|18|20|24|30|36)\}((?:(?!\{size:(?:12|14|16|18|20|24|30|36)\}|\{\/size\}|<\/(?:p|li|h[1-6]|blockquote|div|pre|ul|ol|table|tr|td|th)>)[\s\S])*?)\{\/size\}/g

export function stripBlogFontSizeMarkers(text: string): string {
  return text.replace(FONT_SIZE_MARKER_RE, '')
}

/**
 * Convert Blog WYSIWYG Markdown (including `{size:N}...{/size}` spans and
 * inline/heading formatting) into clean readable plain text when switching
 * from the rich Blog editor to a plain-text composer surface.
 */
export function plainTextFromBlogMarkdown(markdown: string): string {
  if (!markdown) return ''
  return stripBlogFontSizeMarkers(markdown)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
    .replace(/__([\s\S]+?)__/g, '$1')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/(?<!_)_([^_\n]+)_(?!_)/g, '$1')
}

/**
 * Expand inline `{size:N}...{/size}` spans in rendered Markdown HTML into
 * `<span class="text-*">...</span>` outside `<code>` and `<pre>` blocks.
 */
export function expandBlogFontSizes(html: string): string {
  if (!html.includes('{size:')) return html
  const segments = html.split(/(<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>)/gi)
  return segments.map((segment, index) => {
    if (index % 2 === 1) return segment
    let current = segment
    let previous = ''
    while (current !== previous) {
      previous = current
      current = current.replace(INNER_FONT_SIZE_SPAN_RE, (_match, rawSize: string, inner: string) => {
        const size = Number(rawSize) as BlogFontSize
        if (size === 18) return inner
        const className = BLOG_FONT_SIZE_CLASS[size]
        return className ? `<span class="${className}">${inner}</span>` : inner
      })
    }
    return current
  }).join('')
}
