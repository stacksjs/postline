import { randomBytes } from 'node:crypto'
import blogConfig from '../../../config/blog'
import { BLOG_FONT_FAMILY_CLASS, BLOG_FONT_FAMILY_STACK, expandBlogTypography, stripBlogFontMarkers } from './blog-markdown'
import { countText } from './count-text'
import { renderSafeBlogMarkdown } from './safe-markdown'
import { providerLabel } from '../../../resources/functions/networks'

const MAX_PREVIEW_LINKS = 64
export const COMPOSER_PREVIEW_TTL_MS = 15 * 60 * 1000

export interface ComposerPreviewInputCard {
  provider: string
  displayName?: string
  handle?: string
  characterLimit?: number
  spoiler?: string
  segments: string[]
}

interface StoredPreviewCard {
  provider: string
  name: string
  displayName: string
  username: string
  handle: string
  initial: string
  spoiler: string
  blog: boolean
  hasLimit: boolean
  readMinutes: number
  posts: Array<{
    count: string
    overflow: boolean
    html: string
    text: string
  }>
}

interface StoredComposerPreview {
  title: string
  authorName: string
  locale: 'en' | 'es'
  createdAt: number
  expiresAt: number
  cards: StoredPreviewCard[]
}

const previewStore = new Map<string, StoredComposerPreview>()

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;')
}

function estimateReadMinutes(texts: readonly string[]): number {
  const combined = stripBlogFontMarkers(texts.join(' ')).trim()
  if (!combined) return 1
  const words = combined.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.ceil(words / 200))
}

function glueProseEmDashes(html: string): string {
  let depth = 0
  return html.replace(/(<\/?(?:code|pre)\b[^>]*>)|(<[^>]+>)|([^<]+)/gi, (match, codeTag?: string, otherTag?: string, text?: string) => {
    if (codeTag) {
      if (codeTag.startsWith('</')) depth = Math.max(0, depth - 1)
      else if (!codeTag.endsWith('/>')) depth++
      return codeTag
    }
    if (otherTag || depth > 0 || !text) return match
    return text.replace(/([\p{L}\p{N})'"”’])—/gu, '$1\u2060—')
  })
}

function pruneExpiredPreviews(now = Date.now()): void {
  for (const [token, entry] of previewStore) {
    if (entry.expiresAt <= now) previewStore.delete(token)
  }
  while (previewStore.size >= MAX_PREVIEW_LINKS) {
    const oldest = previewStore.keys().next().value
    if (!oldest) break
    previewStore.delete(oldest)
  }
}

export function createComposerPreviewLink(input: {
  title?: unknown
  locale?: unknown
  authorName?: unknown
  cards?: unknown
}, now = Date.now()): { token: string, expiresInSeconds: number } | null {
  if (!Array.isArray(input.cards) || input.cards.length === 0 || input.cards.length > 16)
    return null

  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 240) : ''
  const authorName = typeof input.authorName === 'string' && input.authorName.trim()
    ? input.authorName.trim().slice(0, 100)
    : (blogConfig.title || 'Postline')
  const locale: 'en' | 'es' = input.locale === 'es' ? 'es' : 'en'
  const cards: StoredPreviewCard[] = []
  let totalChars = title.length

  for (const raw of input.cards) {
    if (!raw || typeof raw !== 'object') return null
    const candidate = raw as Record<string, unknown>
    const provider = typeof candidate.provider === 'string' ? candidate.provider.trim().slice(0, 32) : ''
    if (!provider || !Array.isArray(candidate.segments) || candidate.segments.length === 0 || candidate.segments.length > 32)
      return null

    const limit = typeof candidate.characterLimit === 'number' && Number.isFinite(candidate.characterLimit) && candidate.characterLimit > 0
      ? Math.floor(candidate.characterLimit)
      : 0
    const rawHandle = typeof candidate.handle === 'string' ? candidate.handle.trim().slice(0, 120) : ''
    const rawDisplay = typeof candidate.displayName === 'string' ? candidate.displayName.trim().slice(0, 120) : ''
    const spoiler = typeof candidate.spoiler === 'string' ? candidate.spoiler.trim().slice(0, 500) : ''
    const blog = provider === 'blog' || provider === 'opentimes'
    const cleanUser = rawHandle.replace(/^@/, '').split('@')[0] || authorName.toLowerCase().replace(/\s+/g, '')
    const displayName = blog
      ? (rawDisplay || authorName)
      : (rawDisplay || (provider === 'linkedin' ? (rawHandle || authorName) : cleanUser))
    const handle = blog
      ? ''
      : provider === 'linkedin'
        ? (rawHandle && rawHandle !== displayName ? rawHandle : authorName)
        : (rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : `@${cleanUser}`)
    const posts: StoredPreviewCard['posts'] = []
    const rawSegments: string[] = []

    for (const seg of candidate.segments) {
      if (typeof seg !== 'string') return null
      totalChars += seg.length
      if (totalChars > 64_000) return null
      rawSegments.push(seg)
      const trimmed = seg.trim()
      const cleanText = blog ? trimmed : stripBlogFontMarkers(trimmed)
      const count = countText(provider, cleanText)
      posts.push({
        count: limit > 0 ? `${count} / ${limit}` : String(count),
        overflow: limit > 0 && count > limit,
        html: blog && trimmed ? glueProseEmDashes(expandBlogTypography(renderSafeBlogMarkdown(trimmed, { headingIds: false }))) : '',
        text: blog ? '' : cleanText,
      })
    }

    cards.push({
      provider,
      name: blog && limit === 0 ? (locale === 'es' ? 'Artículo' : 'Article') : providerLabel(provider),
      displayName,
      username: cleanUser,
      handle,
      initial: (displayName.charAt(0) || 'P').toUpperCase(),
      spoiler: provider === 'mastodon' ? spoiler : '',
      blog,
      hasLimit: limit > 0,
      readMinutes: blog ? estimateReadMinutes(rawSegments) : 1,
      posts,
    })
  }

  pruneExpiredPreviews(now)
  const token = randomBytes(32).toString('hex')
  previewStore.set(token, {
    title,
    authorName,
    locale,
    createdAt: now,
    expiresAt: now + COMPOSER_PREVIEW_TTL_MS,
    cards,
  })
  return { token, expiresInSeconds: Math.floor(COMPOSER_PREVIEW_TTL_MS / 1000) }
}

export function renderComposerPreviewDocument(token: unknown, now = Date.now()): { status: number, html: string, nonce: string } {
  pruneExpiredPreviews(now)
  const nonce = randomBytes(16).toString('base64')
  const entry = typeof token === 'string' && /^[0-9a-f]{64}$/.test(token) ? previewStore.get(token) : undefined

  const copy = entry?.locale === 'es'
    ? {
        banner: 'Vista previa temporal en vivo · Caduca en 15 min',
        empty: 'Tu publicación aparecerá aquí.',
        expiredTitle: 'Vista previa caducada',
        expiredBody: 'Este enlace temporal de vista previa ha caducado o no existe. Vuelve al editor y abre una nueva vista previa.',
        justNow: 'Ahora mismo',
        minRead: (m: number) => `${m} min de lectura`,
        like: 'Recomendar',
        comment: 'Comentar',
        repost: 'Compartir',
        send: 'Enviar',
        igMedia: 'La foto o el vídeo aparecerá aquí',
      }
    : {
        banner: 'Temporary live preview · Expires in 15 min',
        empty: 'Your post will appear here.',
        expiredTitle: 'Preview link expired',
        expiredBody: 'This temporary live preview link has expired or does not exist. Return to Composer and open a fresh preview.',
        justNow: 'Just now',
        minRead: (m: number) => `${m} min read`,
        like: 'Like',
        comment: 'Comment',
        repost: 'Repost',
        send: 'Send',
        igMedia: 'Photo or video will appear here',
      }

  const tabRules = entry && entry.cards.length > 1
    ? entry.cards.map((_, idx) =>
        `#tab-${idx}:checked ~ main .panel-${idx} { display: block; }\n#tab-${idx}:checked ~ .banner label[for="tab-${idx}"] { background: var(--ink); color: var(--bg); border-color: var(--ink); }`,
      ).join('\n')
    : ''

  const familyRules = Object.entries(BLOG_FONT_FAMILY_CLASS)
    .map(([id, cls]) => `.${cls} { font-family: ${BLOG_FONT_FAMILY_STACK[id as keyof typeof BLOG_FONT_FAMILY_CLASS]}; }`)
    .join('\n    ')

  const styles = `
    @font-face {
      font-family: 'Geist';
      src: url('/assets/fonts/geist/Geist-Variable.woff2') format('woff2');
      font-weight: 100 900;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'Geist Mono';
      src: url('/assets/fonts/geist/GeistMono-Variable.woff2') format('woff2');
      font-weight: 100 900;
      font-style: normal;
      font-display: swap;
    }
    :root {
      color-scheme: light dark;
      --bg: #ffffff; --surface: #fafafa; --panel: #ffffff; --panel-2: #f4f4f5; --line: #e4e4e7; --line-strong: #d4d4d8;
      --ink: #111113; --body: #292929; --muted: #6b6b6b; --brand: #f0441e; --danger: #dc2626;
      --net-x: #0f1419; --net-mastodon: #563acc; --net-bluesky: #1185fe; --net-linkedin: #0a66c2; --net-instagram: #e1306c;
      --font-sans: ${BLOG_FONT_FAMILY_STACK.sans};
      --font-mono: ${BLOG_FONT_FAMILY_STACK.mono};
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0c0c0e; --surface: #111114; --panel: #151519; --panel-2: #1e1e24; --line: #27272f; --line-strong: #3f3f46;
        --ink: #f4f4f5; --body: #e4e4e7; --muted: #9ca3af; --brand: #ff6a45; --danger: #f87171;
        --net-x: #27272a;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: var(--font-sans); background: var(--bg); color: var(--ink); -webkit-font-smoothing: antialiased; }
    .tab-radio { position: absolute; opacity: 0; pointer-events: none; }
    .banner { position: sticky; top: 0; z-index: 20; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.625rem 1.5rem; font-size: 0.75rem; color: var(--muted); background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(12px); border-bottom: 1px solid var(--line); }
    .dot { display: inline-block; width: 0.5rem; height: 0.5rem; margin-right: 0.5rem; border-radius: 999px; background: var(--brand); }
    .tabs { display: flex; flex-wrap: wrap; gap: 0.375rem; }
    .tab-pill { padding: 0.325rem 0.75rem; border-radius: 999px; border: 1px solid var(--line); font-weight: 600; font-size: 0.75rem; color: var(--ink); background: var(--panel-2); cursor: pointer; user-select: none; transition: background-color 150ms ease-in-out, color 150ms ease-in-out, border-color 150ms ease-in-out, transform 150ms ease-in-out; }
    .tab-pill:hover { border-color: var(--line-strong); }
    .tab-pill:active { transform: scale(0.98); }
    .tab-pill:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    main { max-width: 68rem; margin: 0 auto; padding: 1.75rem 1.5rem 4rem; }
    .preview-panel { display: ${entry && entry.cards.length > 1 ? 'none' : 'block'}; }
    ${tabRules}

    /* Medium.com Editorial Article */
    .medium-article { max-width: 64rem; margin: 0 auto; }
    .medium-title { margin: 0 0 1rem; font-family: var(--font-sans); font-size: clamp(2rem, 4vw, 2.625rem); font-weight: 700; line-height: 1.15; letter-spacing: -0.028em; color: var(--ink); overflow-wrap: anywhere; }
    .medium-byline { display: flex; align-items: center; gap: 0.875rem; margin-bottom: 1.125rem; }
    .ava { display: grid; place-items: center; flex-shrink: 0; width: 2.625rem; height: 2.625rem; font-weight: 600; font-size: 0.9375rem; color: #fff; background: var(--ink); border-radius: 999px; }
    .ava-ink { background: var(--ink); color: var(--bg); }
    .ava-x { background: var(--net-x); }
    .ava-masto { background: var(--net-mastodon); border-radius: 0.75rem; }
    .ava-bsky { background: var(--net-bluesky); }
    .ava-li { background: var(--net-linkedin); }
    .ava-ig { background: linear-gradient(135deg, #f58529, #dd2a7b, #8134af); width: 2.125rem; height: 2.125rem; font-size: 0.8125rem; }
    .byline-name { font-size: 0.9375rem; font-weight: 500; color: var(--ink); }
    .byline-sub { font-size: 0.8125rem; color: var(--muted); margin-top: 0.125rem; }
    .medium-bar { display: flex; align-items: center; justify-content: space-between; padding: 0.625rem 0; margin-bottom: 1.5rem; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); color: var(--muted); font-size: 0.875rem; }
    .bar-cluster { display: inline-flex; align-items: center; gap: 1.25rem; }
    .ico-item { display: inline-flex; align-items: center; gap: 0.375rem; line-height: 1; }
    .ico-chat { position: relative; display: inline-block; width: 0.875rem; height: 0.75rem; border: 1.4px solid currentColor; border-radius: 0.3rem; vertical-align: -0.1em; }
    .ico-chat::after { content: ''; position: absolute; left: 0.14rem; bottom: -0.22rem; width: 0.24rem; height: 0.24rem; background: var(--bg); border-left: 1.4px solid currentColor; border-bottom: 1.4px solid currentColor; transform: skewX(-18deg); }
    .feed-card .ico-chat::after { background: var(--panel); }
    .ico-globe { position: relative; display: inline-block; width: 0.75rem; height: 0.75rem; border: 1.25px solid currentColor; border-radius: 999px; vertical-align: -0.1em; }
    .ico-globe::before { content: ''; position: absolute; inset: 0 0.16rem; border-left: 1.1px solid currentColor; border-right: 1.1px solid currentColor; border-radius: 999px; }
    .ico-globe::after { content: ''; position: absolute; left: 0; right: 0; top: 50%; border-top: 1.1px solid currentColor; transform: translateY(-50%); }
    .ico-stats { display: inline-flex; align-items: flex-end; gap: 2px; height: 0.75rem; vertical-align: -0.08em; }
    .ico-stats > i { display: block; width: 2px; background: currentColor; border-radius: 1px; }
    .ico-stats > i:nth-child(1) { height: 45%; }
    .ico-stats > i:nth-child(2) { height: 100%; }
    .ico-stats > i:nth-child(3) { height: 70%; }
    .medium-sep { text-align: center; letter-spacing: 0.6em; color: var(--muted); margin: 2.25rem 0; }
    .prose { font-family: var(--font-sans); font-size: 1.125rem; line-height: 1.72; color: var(--body); overflow-wrap: anywhere; }
    .prose > :first-child { margin-top: 0; }
    .prose > :last-child { margin-bottom: 0; }
    .prose p, .prose li, .prose blockquote { text-wrap: pretty; }
    .prose p { margin: 0 0 1.35em; }
    .prose h1, .prose h2, .prose h3, .prose h4 { font-family: var(--font-sans); margin: 1.6em 0 0.45em; font-weight: 700; line-height: 1.22; letter-spacing: -0.02em; color: var(--ink); }
    .prose h1 { font-size: 1.75em; }
    .prose h2 { font-size: 1.4em; }
    .prose h3 { font-size: 1.18em; }
    .prose blockquote { margin: 1.5em 0; padding-left: 1.25rem; border-left: 3px solid var(--ink); font-style: italic; color: var(--ink); }
    .prose ul, .prose ol { margin: 0 0 1.25em; padding-left: 1.5em; }
    .prose li { margin: 0 0 0.4em; }
    .prose a { color: inherit; text-decoration: underline; text-underline-offset: 0.2em; transition: opacity 150ms ease-in-out; }
    .prose a:hover { opacity: 0.78; }
    @media (prefers-reduced-motion: reduce) {
      .tab-pill, .prose a { transition: none; }
      .tab-pill:active { transform: none; }
    }
    .prose strong { font-weight: 700; color: var(--ink); }
    .prose code { padding: 0.08em 0.28em; font-family: var(--font-mono); font-size: 0.84em; background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.3rem; }
    .prose pre { margin: 0 0 1.25em; padding: 0.9em 1.1em; overflow-x: auto; font-family: var(--font-mono); font-size: 0.85em; background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.625rem; }
    .prose pre code { padding: 0; background: none; border: 0; }
    .text-xs { font-size: 12px; }
    .text-sm { font-size: 14px; }
    .text-base { font-size: 16px; }
    .text-xl { font-size: 20px; }
    .text-2xl { font-size: 24px; }
    .text-3xl { font-size: 30px; }
    .text-4xl { font-size: 36px; }
    ${familyRules}

    /* Authentic Social Feed Cards */
    .feed-card { max-width: 34rem; margin: 0 auto; background: var(--panel); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; }
    .ig-card { max-width: 28rem; }
    .tweet { display: grid; grid-template-columns: 2.625rem minmax(0, 1fr); gap: 0.75rem; padding: 1rem 1.125rem; border-bottom: 1px solid var(--line); }
    .tweet:last-child { border-bottom: 0; }
    .rail { display: flex; flex-direction: column; align-items: center; gap: 0.375rem; }
    .spine { width: 2px; flex: 1; min-height: 1rem; background: var(--line-strong); border-radius: 2px; }
    .row-head { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; font-size: 0.9375rem; margin-bottom: 0.25rem; }
    .disp { font-weight: 700; color: var(--ink); }
    .muted { color: var(--muted); }
    .badge { margin-left: auto; font-size: 0.75rem; font-weight: 600; color: var(--muted); }
    .post-copy { font-size: 0.96875rem; line-height: 1.5; color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; }
    .actions { display: flex; align-items: center; justify-content: space-between; margin-top: 0.875rem; color: var(--muted); font-size: 0.8125rem; }
    .count { font-family: var(--font-mono); font-size: 0.75rem; color: var(--muted); }
    .count-over { color: var(--danger); font-weight: 600; }
    .masto-post { padding: 1.125rem; border-bottom: 1px solid var(--line); }
    .masto-post:last-child { border-bottom: 0; }
    .masto-head { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; }
    .cw { margin: 0 0 0.625rem; padding: 0.375rem 0.625rem; font-size: 0.8125rem; font-weight: 500; background: var(--panel-2); border: 1px solid var(--line); border-radius: 8px; }
    .li-head { display: flex; align-items: flex-start; gap: 0.75rem; padding: 1rem 1.125rem 0.5rem; }
    .li-body { padding: 0.25rem 1.125rem 1rem; }
    .li-foot { display: flex; align-items: center; justify-content: space-between; padding: 0.625rem 1.125rem; border-top: 1px solid var(--line); font-size: 0.8125rem; font-weight: 600; color: var(--muted); }
    .ig-head { display: flex; align-items: center; gap: 0.625rem; padding: 0.75rem 1rem; border-bottom: 1px solid var(--line); font-size: 0.875rem; font-weight: 600; }
    .ig-frame { aspect-ratio: 4 / 3; display: grid; place-items: center; background: var(--panel-2); border-bottom: 1px solid var(--line); color: var(--muted); font-size: 0.8125rem; }
    .ig-body { padding: 0.75rem 1rem 1rem; font-size: 0.9rem; line-height: 1.48; }
    .ig-actions { margin-top: 0; margin-bottom: 0.625rem; }
  `

  if (!entry) {
    return {
      status: 404,
      nonce,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(copy.expiredTitle)} · Postline</title><style nonce="${nonce}">${styles}</style></head><body><main><article class="medium-article"><h1 class="medium-title">${escapeHtml(copy.expiredTitle)}</h1><p class="muted prose">${escapeHtml(copy.expiredBody)}</p></article></main></body></html>`,
    }
  }

  const pageTitle = entry.title || blogConfig.title || 'Live preview'
  const radios = entry.cards.length > 1
    ? entry.cards.map((_, idx) => `<input class="tab-radio" type="radio" name="preview-net" id="tab-${idx}"${idx === 0 ? ' checked' : ''}>`).join('')
    : ''
  const tabLabels = entry.cards.length > 1
    ? `<div class="tabs">${entry.cards.map((card, idx) => `<label class="tab-pill" for="tab-${idx}">${escapeHtml(card.name)}</label>`).join('')}</div>`
    : `<span>${escapeHtml(entry.cards[0]?.name || 'Postline')}</span>`

  const renderCount = (count: string, overflow: boolean, show = true) =>
    show ? `<span class="count${overflow ? ' count-over' : ''}">${escapeHtml(count)}</span>` : ''

  const chatIcon = '<span class="ico-chat" aria-hidden="true"></span>'
  const globeIcon = '<span class="ico-globe" aria-hidden="true"></span>'
  const statsIcon = '<span class="ico-stats" aria-hidden="true"><i></i><i></i><i></i></span>'
  const heartIcon = '&#9825;&#xFE0E;'
  const repostIcon = '&#8644;&#xFE0E;'
  const replyIcon = '&#8617;&#xFE0E;'
  const starIcon = '&#9734;&#xFE0E;'
  const shareIcon = '&#8599;&#xFE0E;'
  const sendIcon = '&#9010;&#xFE0E;'
  const moreIcon = '&#8943;'

  const sections = entry.cards.map((card, cardIdx) => {
    let inner = ''
    if (card.blog) {
      const heading = entry.title ? `<h1 class="medium-title">${escapeHtml(entry.title)}</h1>` : ''
      const segmentsHtml = card.posts.map((post) => {
        if (!post.html) return `<p class="muted prose">${escapeHtml(copy.empty)}</p>`
        return `<div class="prose">${post.html}</div>`
      }).join('<div class="medium-sep" aria-hidden="true">···</div>')
      const countBadge = card.hasLimit && card.posts[0]?.overflow
        ? renderCount(card.posts[0].count, true)
        : ''
      inner = `<article class="medium-article" data-network-preview="blog">${heading}<div class="medium-byline"><div class="ava ava-ink" aria-hidden="true">${escapeHtml(card.initial)}</div><div><div class="byline-name">${escapeHtml(card.displayName)}</div><div class="byline-sub">${escapeHtml(copy.minRead(card.readMinutes))} · ${escapeHtml(copy.justNow)}</div></div></div><div class="medium-bar"><div class="bar-cluster"><span aria-hidden="true">${heartIcon}</span>${chatIcon}</div><div class="bar-cluster">${countBadge}<span aria-hidden="true">${shareIcon}</span><span aria-hidden="true">${moreIcon}</span></div></div>${segmentsHtml}</article>`
    }
    else if (card.provider === 'mastodon') {
      const postsHtml = card.posts.map((post) => {
        const cw = card.spoiler ? `<div class="cw">CW: ${escapeHtml(card.spoiler)}</div>` : ''
        const body = post.text ? `<div class="post-copy">${escapeHtml(post.text)}</div>` : `<div class="muted post-copy">${escapeHtml(copy.empty)}</div>`
        return `<div class="masto-post"><div class="masto-head"><div class="ava ava-masto" aria-hidden="true">${escapeHtml(card.initial)}</div><div><div class="disp">${escapeHtml(card.displayName)}</div><div class="byline-sub">${escapeHtml(card.handle)}</div></div><span class="badge">${escapeHtml(copy.justNow)} · Mastodon</span></div>${cw}${body}<div class="actions"><span aria-hidden="true">${replyIcon}</span><span aria-hidden="true">${repostIcon}</span><span aria-hidden="true">${starIcon}</span><span aria-hidden="true">${shareIcon}</span>${renderCount(post.count, post.overflow, card.hasLimit)}</div></div>`
      }).join('')
      inner = `<section class="feed-card" data-network-preview="mastodon">${postsHtml}</section>`
    }
    else if (card.provider === 'linkedin') {
      const postsHtml = card.posts.map((post) => {
        const body = post.text ? `<div class="post-copy">${escapeHtml(post.text)}</div>` : `<div class="muted post-copy">${escapeHtml(copy.empty)}</div>`
        return `<div><div class="li-head"><div class="ava ava-li" aria-hidden="true">${escapeHtml(card.initial)}</div><div><div class="disp">${escapeHtml(card.displayName)}</div><div class="byline-sub">${escapeHtml(card.handle)}</div><div class="byline-sub">${escapeHtml(copy.justNow)} · ${globeIcon}</div></div><span class="badge">LinkedIn</span></div><div class="li-body">${body}</div><div class="li-foot"><span class="ico-item"><span aria-hidden="true">${heartIcon}</span>${escapeHtml(copy.like)}</span><span class="ico-item">${chatIcon}${escapeHtml(copy.comment)}</span><span class="ico-item"><span aria-hidden="true">${repostIcon}</span>${escapeHtml(copy.repost)}</span><span class="ico-item"><span aria-hidden="true">${sendIcon}</span>${escapeHtml(copy.send)}</span>${renderCount(post.count, post.overflow, card.hasLimit)}</div></div>`
      }).join('')
      inner = `<section class="feed-card" data-network-preview="linkedin">${postsHtml}</section>`
    }
    else if (card.provider === 'instagram') {
      const post = card.posts[0]!
      const caption = post.text
        ? `<strong>${escapeHtml(card.username)}</strong> <span class="post-copy">${escapeHtml(post.text)}</span>`
        : `<span class="muted">${escapeHtml(copy.empty)}</span>`
      inner = `<section class="feed-card ig-card" data-network-preview="instagram"><div class="ig-head"><div class="ava ava-ig" aria-hidden="true">${escapeHtml(card.initial)}</div><span>${escapeHtml(card.username)}</span><span class="badge">Instagram</span></div><div class="ig-frame">${escapeHtml(copy.igMedia)}</div><div class="ig-body"><div class="actions ig-actions"><div class="bar-cluster"><span aria-hidden="true">${heartIcon}</span>${chatIcon}<span aria-hidden="true">${sendIcon}</span></div>${renderCount(post.count, post.overflow, card.hasLimit)}</div><div>${caption}</div></div></section>`
    }
    else {
      const avaClass = card.provider === 'twitter' ? 'ava-x' : card.provider === 'bluesky' ? 'ava-bsky' : 'ava-ink'
      const postsHtml = card.posts.map((post, idx) => {
        const spine = idx < card.posts.length - 1 || card.provider === 'threads' ? '<div class="spine" aria-hidden="true"></div>' : ''
        const body = post.text ? `<div class="post-copy">${escapeHtml(post.text)}</div>` : `<div class="muted post-copy">${escapeHtml(copy.empty)}</div>`
        const bar = card.provider === 'twitter'
          ? `${chatIcon}<span aria-hidden="true">${repostIcon}</span><span aria-hidden="true">${heartIcon}</span>${statsIcon}<span aria-hidden="true">${shareIcon}</span>`
          : card.provider === 'threads'
            ? `<span class="bar-cluster"><span aria-hidden="true">${heartIcon}</span>${chatIcon}<span aria-hidden="true">${repostIcon}</span><span aria-hidden="true">${sendIcon}</span></span>`
            : `${chatIcon}<span aria-hidden="true">${repostIcon}</span><span aria-hidden="true">${heartIcon}</span><span aria-hidden="true">${moreIcon}</span>`
        const who = card.provider === 'threads'
          ? `<span class="disp">${escapeHtml(card.username)}</span><span class="muted">${escapeHtml(copy.justNow)}</span>`
          : `<span class="disp">${escapeHtml(card.displayName)}</span><span class="muted">${escapeHtml(card.handle)} · ${escapeHtml(copy.justNow)}</span>`
        return `<div class="tweet"><div class="rail"><div class="ava ${avaClass}" aria-hidden="true">${escapeHtml(card.initial)}</div>${spine}</div><div><div class="row-head">${who}<span class="badge">${escapeHtml(card.name)}</span></div>${body}<div class="actions">${bar}${renderCount(post.count, post.overflow, card.hasLimit)}</div></div></div>`
      }).join('')
      inner = `<section class="feed-card" data-network-preview="${escapeHtml(card.provider)}">${postsHtml}</section>`
    }
    return `<div class="preview-panel panel-${cardIdx}">${inner}</div>`
  }).join('')

  return {
    status: 200,
    nonce,
    html: `<!doctype html><html lang="${entry.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(pageTitle)} · Postline</title><style nonce="${nonce}">${styles}</style></head><body>${radios}<div class="banner"><span><span class="dot" aria-hidden="true"></span>${escapeHtml(copy.banner)}</span>${tabLabels}</div><main>${sections}</main></body></html>`,
  }
}
