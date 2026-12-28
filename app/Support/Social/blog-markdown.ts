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

export interface BlogFontFamilyDefinition {
  id: 'sans' | 'serif' | 'georgia' | 'palatino' | 'mono'
  label: string
  stack: string
}

export const BLOG_FONT_FAMILIES: readonly BlogFontFamilyDefinition[] = [
  { id: 'sans', label: 'Geist', stack: '\'Geist\', ui-sans-serif, system-ui, -apple-system, \'Segoe UI\', sans-serif' },
  { id: 'serif', label: 'Charter', stack: 'Charter, \'Bitstream Charter\', \'Sitka Text\', Cambria, Georgia, serif' },
  { id: 'georgia', label: 'Georgia', stack: 'Georgia, \'Times New Roman\', Times, serif' },
  { id: 'palatino', label: 'Palatino', stack: '\'Iowan Old Style\', \'Palatino Linotype\', Palatino, \'Book Antiqua\', Georgia, serif' },
  { id: 'mono', label: 'Geist Mono', stack: '\'Geist Mono\', ui-monospace, \'SF Mono\', Menlo, monospace' },
] as const

export type BlogFontFamily = BlogFontFamilyDefinition['id']
export const DEFAULT_BLOG_FONT_FAMILY: BlogFontFamily = 'sans'

export const BLOG_FONT_FAMILY_CLASS: Readonly<Record<Exclude<BlogFontFamily, 'sans'>, string>> = {
  serif: 'font-blog-serif',
  georgia: 'font-blog-georgia',
  palatino: 'font-blog-palatino',
  mono: 'font-blog-mono',
}

export const BLOG_FONT_FAMILY_STACK: Readonly<Record<BlogFontFamily, string>> = {
  sans: BLOG_FONT_FAMILIES[0]!.stack,
  serif: BLOG_FONT_FAMILIES[1]!.stack,
  georgia: BLOG_FONT_FAMILIES[2]!.stack,
  palatino: BLOG_FONT_FAMILIES[3]!.stack,
  mono: BLOG_FONT_FAMILIES[4]!.stack,
}

const FONT_SIZE_MARKER_RE = /\{size:(12|14|16|18|20|24|30|36)\}|\{\/size\}/g
const FONT_FAMILY_MARKER_RE = /\{font:(sans|serif|georgia|palatino|mono)\}|\{\/font\}/g
const INNER_FONT_SIZE_SPAN_RE = /\{size:(12|14|16|18|20|24|30|36)\}((?:(?!\{size:(?:12|14|16|18|20|24|30|36)\}|\{\/size\}|<\/(?:p|li|h[1-6]|blockquote|div|pre|ul|ol|table|tr|td|th)>)[\s\S])*?)\{\/size\}/g
const INNER_FONT_FAMILY_SPAN_RE = /\{font:(sans|serif|georgia|palatino|mono)\}((?:(?!\{font:(?:sans|serif|georgia|palatino|mono)\}|\{\/font\}|<\/(?:p|li|h[1-6]|blockquote|div|pre|ul|ol|table|tr|td|th)>)[\s\S])*?)\{\/font\}/g

export function stripBlogFontSizeMarkers(text: string): string {
  return text.replace(FONT_SIZE_MARKER_RE, '')
}

export function stripBlogFontFamilyMarkers(text: string): string {
  return text.replace(FONT_FAMILY_MARKER_RE, '')
}

export function stripBlogFontMarkers(text: string): string {
  return text.replace(FONT_SIZE_MARKER_RE, '').replace(FONT_FAMILY_MARKER_RE, '')
}

/**
 * Convert Blog WYSIWYG Markdown (including `{size:N}` / `{font:id}` spans and
 * inline/heading formatting) into clean readable plain text when switching
 * from the rich Blog editor to a plain-text composer surface.
 */
export function plainTextFromBlogMarkdown(markdown: string): string {
  if (!markdown) return ''
  return stripBlogFontMarkers(markdown)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
    .replace(/__([\s\S]+?)__/g, '$1')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/(?<!_)_([^_\n]+)_(?!_)/g, '$1')
}

/**
 * Derive a clean single-line plain-text excerpt from Blog Markdown without
 * raw headings, formatting syntax, or `{size:N}` / `{font:id}` markers.
 */
export function excerptFromBlogMarkdown(markdown: string, maxLength = 280): string {
  if (!markdown) return ''
  return stripBlogFontMarkers(markdown)
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/^---+$/gm, ' ')
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
    .replace(/__([\s\S]+?)__/g, '$1')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/(?<!_)_([^_\n]+)_(?!_)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

const BLOCK_CLOSING_TAG_RE = /^<\/(?:p|li|h[1-6]|blockquote|div|pre|ul|ol|table|tr|td|th)>$/i

/**
 * Run a typography span expander across rendered HTML outside `<pre>`, `<code>`,
 * and all HTML tag internals (such as `alt="..."` or `title="..."` attributes)
 * so `{size:...}` / `{font:...}` inside attribute text can never emit a
 * `<span class="...">` and break out of a quoted HTML attribute.
 */
function expandTypographyOutsideHtmlTags(
  html: string,
  needle: string,
  expandSegment: (segment: string) => string,
): string {
  if (!html.includes(needle)) return html
  const segments = html.split(/(<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>)/gi)
  return segments.map((segment, index) => {
    if (index % 2 === 1 || !segment.includes(needle)) return segment

    // Pick a placeholder prefix guaranteed absent from the segment.
    let sentinel = '\uE000POSTLINE_TAG_'
    while (segment.includes(sentinel)) sentinel += '_'

    const stashedTags: string[] = []
    const masked = segment.replace(/<[^>]+>/g, (tag) => {
      if (BLOCK_CLOSING_TAG_RE.test(tag)) return tag
      const id = stashedTags.length
      stashedTags.push(tag)
      return `${sentinel}${id}\uE001`
    })

    const expanded = expandSegment(masked)
    if (!stashedTags.length) return expanded
    const restoreRe = new RegExp(`${sentinel}(\\d+)\\uE001`, 'g')
    return expanded.replace(restoreRe, (_match, rawIndex: string) => stashedTags[Number(rawIndex)] ?? '')
  }).join('')
}

/**
 * Expand inline `{size:N}...{/size}` spans in rendered Markdown HTML into
 * `<span class="text-*">...</span>` outside `<code>`, `<pre>`, and HTML tags.
 */
export function expandBlogFontSizes(html: string): string {
  return expandTypographyOutsideHtmlTags(html, '{size:', (segment) => {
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
  })
}

/**
 * Expand inline `{font:id}...{/font}` spans in rendered Markdown HTML into
 * `<span class="font-blog-*">...</span>` outside `<code>`, `<pre>`, and HTML tags.
 */
export function expandBlogFontFamilies(html: string): string {
  return expandTypographyOutsideHtmlTags(html, '{font:', (segment) => {
    let current = segment
    let previous = ''
    while (current !== previous) {
      previous = current
      current = current.replace(INNER_FONT_FAMILY_SPAN_RE, (_match, rawFamily: string, inner: string) => {
        const family = rawFamily as BlogFontFamily
        if (family === 'sans') return inner
        const className = BLOG_FONT_FAMILY_CLASS[family]
        return className ? `<span class="${className}">${inner}</span>` : inner
      })
    }
    return current
  })
}

/**
 * Expand both `{size:N}` and `{font:id}` inline typography spans outside
 * `<code>` and `<pre>` blocks, preserving arbitrary nesting order.
 */
export function expandBlogTypography(html: string): string {
  if (!html.includes('{size:') && !html.includes('{font:')) return html
  let current = html
  let previous = ''
  while (current !== previous) {
    previous = current
    current = expandBlogFontFamilies(expandBlogFontSizes(current))
  }
  return current
}
