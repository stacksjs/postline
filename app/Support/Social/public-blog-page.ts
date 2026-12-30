import { randomBytes } from 'node:crypto'
import blogConfig from '../../../config/blog'
import { BLOG_FONT_FAMILY_CLASS, BLOG_FONT_FAMILY_STACK } from './blog-markdown'
import { publicBlogPost, publicBlogPosts } from './public-blog'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;')
}

function decodeBlogSlug(pathname: string): string | null {
  if (!pathname.startsWith('/blog/')) return null
  const raw = pathname.slice('/blog/'.length).replace(/\/$/, '')
  if (!raw || raw.includes('/')) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  }
  catch {
    return null
  }
  if (!decoded || decoded.length > 220 || decoded === '.' || decoded === '..' || /[\\/\0]/.test(decoded))
    return null
  return decoded
}

function blogStyles(): string {
  const familyRules = Object.entries(BLOG_FONT_FAMILY_CLASS)
    .map(([id, cls]) => `.${cls} { font-family: ${BLOG_FONT_FAMILY_STACK[id as keyof typeof BLOG_FONT_FAMILY_CLASS]}; }`)
    .join('\n    ')
  return `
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
      --bg: #ffffff;
      --panel-2: #f4f4f5;
      --line: #e4e4e7;
      --ink: #111113;
      --body: #292929;
      --muted: #6b6b6b;
      --font-sans: ${BLOG_FONT_FAMILY_STACK.sans};
      --font-mono: ${BLOG_FONT_FAMILY_STACK.mono};
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0c0c0e;
        --panel-2: #1e1e24;
        --line: #27272f;
        --ink: #f4f4f5;
        --body: #e4e4e7;
        --muted: #9ca3af;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: var(--font-sans); background: var(--bg); color: var(--ink); -webkit-font-smoothing: antialiased; }
    main { max-width: 48rem; width: 100%; margin: 0 auto; padding: 3.5rem 1.5rem 5rem; }
    a { color: inherit; text-decoration: underline; text-underline-offset: 0.2em; transition: color 150ms ease-in-out, opacity 150ms ease-in-out; }
    a:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; border-radius: 4px; }
    .prose a:hover, .post-heading a:hover { opacity: 0.78; }
    .back { display: inline-block; margin-bottom: 2rem; font-size: 0.875rem; color: var(--muted); }
    .back:hover { color: var(--ink); }
    @media (prefers-reduced-motion: reduce) { a { transition: none; } }
    .index-head { margin-bottom: 2.5rem; }
    .index-title { margin: 0; font-size: clamp(2rem, 4vw, 2.5rem); font-weight: 700; line-height: 1.15; letter-spacing: -0.025em; }
    .index-desc { margin: 0.875rem 0 0; color: var(--body); line-height: 1.6; }
    .post-list { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--line); }
    .post-item { display: grid; gap: 0.5rem; padding: 1.5rem 0; border-bottom: 1px solid var(--line); }
    .post-date { font-size: 0.875rem; color: var(--muted); }
    .post-heading { margin: 0; font-size: 1.25rem; font-weight: 600; line-height: 1.3; }
    .post-excerpt { margin: 0; color: var(--body); line-height: 1.6; }
    .empty { color: var(--muted); }
    .article-head { display: grid; gap: 0.75rem; margin-bottom: 2rem; }
    .article-title { margin: 0; font-size: clamp(2rem, 4vw, 2.625rem); font-weight: 700; line-height: 1.15; letter-spacing: -0.028em; overflow-wrap: anywhere; }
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
    .prose strong { font-weight: 700; color: var(--ink); }
    .prose code { padding: 0.08em 0.28em; font-family: var(--font-mono); font-size: 0.84em; background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.3rem; }
    .prose pre { margin: 0 0 1.25em; padding: 0.9em 1.1em; overflow-x: auto; font-family: var(--font-mono); font-size: 0.85em; background: var(--panel-2); border: 1px solid var(--line); border-radius: 0.625rem; }
    .prose pre code { padding: 0; background: none; border: 0; }
    .prose hr { margin: 1.75em 0; border: 0; border-top: 1px solid var(--line); }
    .prose img { display: block; max-width: 100%; height: auto; margin: 1.5em 0; border-radius: 0.625rem; }
    .text-xs { font-size: 12px; }
    .text-sm { font-size: 14px; }
    .text-base { font-size: 16px; }
    .text-xl { font-size: 20px; }
    .text-2xl { font-size: 24px; }
    .text-3xl { font-size: 30px; }
    .text-4xl { font-size: 36px; }
    ${familyRules}
  `
}

function htmlResponse(title: string, body: string, status: number, headOnly: boolean, description = ''): Response {
  const nonce = randomBytes(16).toString('base64')
  const metaDescription = description
    ? `<meta name="description" content="${escapeHtml(description)}">`
    : ''
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  ${metaDescription}
  <style nonce="${nonce}">${blogStyles()}</style>
</head>
<body>
  <main id="content">${body}</main>
</body>
</html>`
  return new Response(headOnly ? null : html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self' data: https:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  })
}

export async function renderDesktopBlogResponse(pathname: string, headOnly = false): Promise<Response> {
  const blogTitle = blogConfig.title || 'Postline Blog'
  const blogDescription = blogConfig.description || ''

  if (pathname === '/blog' || pathname === '/blog/') {
    const posts = await publicBlogPosts()
    const listHtml = posts.length
      ? `<ul class="post-list">${posts.map(post => `<li class="post-item">
          <time class="post-date" datetime="${escapeHtml(post.date)}">${escapeHtml(post.dateLabel)}</time>
          <h2 class="post-heading"><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></h2>
          ${post.excerpt ? `<p class="post-excerpt">${escapeHtml(post.excerpt)}</p>` : ''}
        </li>`).join('')}</ul>`
      : '<p class="empty">No posts have been published yet.</p>'

    const body = `<header class="index-head">
      <h1 class="index-title">${escapeHtml(blogTitle)}</h1>
      ${blogDescription ? `<p class="index-desc">${escapeHtml(blogDescription)}</p>` : ''}
    </header>
    ${listHtml}`
    return htmlResponse(blogTitle, body, 200, headOnly, blogDescription)
  }

  const slug = decodeBlogSlug(pathname)
  const post = slug ? await publicBlogPost(slug) : null
  if (!post) {
    const body = `<a class="back" href="/blog">${escapeHtml(blogTitle)}</a>
      <h1 class="article-title">Post not found</h1>`
    return htmlResponse(`Post not found · ${blogTitle}`, body, 404, headOnly)
  }

  const body = `<a class="back" href="/blog">${escapeHtml(blogTitle)}</a>
    <article>
      <header class="article-head">
        <time class="post-date" datetime="${escapeHtml(post.date)}">${escapeHtml(post.dateLabel)}</time>
        <h1 class="article-title">${escapeHtml(post.title)}</h1>
      </header>
      <div class="prose">${post.html}</div>
    </article>`
  return htmlResponse(`${post.title} · ${blogTitle}`, body, 200, headOnly, post.excerpt)
}
