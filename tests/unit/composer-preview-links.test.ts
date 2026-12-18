import { describe, expect, test } from 'bun:test'
import { createComposerPreviewLink, renderComposerPreviewDocument } from '../../app/Support/Social/composer-preview-links'

describe('composer-preview-links', () => {
  test('renders monochrome action icons across all preview layouts without color emojis', () => {
    const created = createComposerPreviewLink({
      title: 'Why Matcha Took Over Every Corner Cafe',
      authorName: 'Postline',
      locale: 'en',
      cards: [
        {
          provider: 'blog',
          segments: ['1. **First harvest (`Ichibancha`) happens once a year** in late April and May—producers cannot scale overnight.\n\n```ts\nconst dash = "a—b"\n```'],
        },
        { provider: 'mastodon', segments: ['Mastodon post'] },
        { provider: 'linkedin', segments: ['LinkedIn post'] },
        { provider: 'instagram', segments: ['Instagram post'] },
        { provider: 'twitter', segments: ['X post'] },
        { provider: 'threads', segments: ['Threads post'] },
        { provider: 'bluesky', segments: ['Bluesky post'] },
      ],
    })
    expect(created).not.toBeNull()

    const { status, html } = renderComposerPreviewDocument(created!.token)
    expect(status).toBe(200)
    expect(html).not.toMatch(/[💬🔁🌐📊]/u)
    expect(html).toContain('class="ico-chat"')
    expect(html).toContain('.medium-article { max-width: 64rem; margin: 0 auto; }')
    expect(html).toContain('main { max-width: 68rem; margin: 0 auto; padding: 1.75rem 1.5rem 4rem; }')
    expect(html).toContain('border: 1px solid var(--line)')
    expect(html).toContain('May\u2060—producers')
    expect(html).toContain('&quot;a—b&quot;')
    expect(html).not.toContain('a\u2060—b')
    expect(html).toContain("font-family: 'Geist'")
    expect(html).toContain('.prose { font-family: var(--font-sans);')
  })

  test('expands Blog font families while stripping font markers on social network previews', () => {
    const created = createComposerPreviewLink({
      title: 'Typography Check',
      authorName: 'Postline',
      locale: 'en',
      cards: [
        { provider: 'blog', segments: ['{font:serif}Charter quote{/font} and {font:mono}mono{/font}'] },
        { provider: 'twitter', segments: ['{font:serif}Charter quote{/font}'] },
      ],
    })
    expect(created).not.toBeNull()
    const { status, html } = renderComposerPreviewDocument(created!.token)
    expect(status).toBe(200)
    expect(html).toContain('<span class="font-blog-serif">Charter quote</span>')
    expect(html).toContain('<span class="font-blog-mono">mono</span>')
    expect(html).not.toContain('{font:')
  })
})
