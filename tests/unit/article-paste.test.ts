import { describe, expect, test } from 'bun:test'
import {
  extractMarkdownLeadingTitle,
  looksLikeMarkdownArticle,
  sanitizeLinkHref,
  snapCssFontSize,
} from '../../resources/assets/scripts/lib/article-paste'

describe('article-paste helpers', () => {
  test('snaps non-body CSS font sizes to BLOG_FONT_SIZES and ignores standard body sizes', () => {
    expect(snapCssFontSize('16px')).toBeNull()
    expect(snapCssFontSize('18px')).toBeNull()
    expect(snapCssFontSize('11pt')).toBeNull()
    expect(snapCssFontSize('12pt')).toBeNull()
    expect(snapCssFontSize('24px')).toBe(24)
    expect(snapCssFontSize('22.5pt')).toBe(30)
    expect(snapCssFontSize('27pt')).toBe(36)
    expect(snapCssFontSize('9pt')).toBe(12)
  })

  test('detects structured Markdown articles and extracts leading H1 titles', () => {
    const md = '# Designing Local-First Tools\n\nFirst paragraph with **bold** and [a link](https://example.com).\n\n## Key Takeaways\n\n- Fast local SQLite\n- Zero vendor lock-in'
    expect(looksLikeMarkdownArticle(md)).toBe(true)
    expect(looksLikeMarkdownArticle('Just a casual plain sentence with nothing formatted.')).toBe(false)

    const extracted = extractMarkdownLeadingTitle(md)
    expect(extracted.title).toBe('Designing Local-First Tools')
    expect(extracted.body.startsWith('First paragraph')).toBe(true)
    expect(extracted.leadingRule).toBe(false)

    const withRule = extractMarkdownLeadingTitle(`---\n\n${md}`)
    expect(withRule.title).toBe('Designing Local-First Tools')
    expect(withRule.body.startsWith('First paragraph')).toBe(true)
    expect(withRule.leadingRule).toBe(true)
  })

  test('sanitizes link href schemes against unsafe and protocol-relative URLs', () => {
    expect(sanitizeLinkHref('https://stacksjs.com/docs')).toBe('https://stacksjs.com/docs')
    expect(sanitizeLinkHref('mailto:hello@example.com')).toBe('mailto:hello@example.com')
    expect(sanitizeLinkHref('/blog/first-post')).toBe('/blog/first-post')
    expect(sanitizeLinkHref('#section')).toBe('#section')
    expect(sanitizeLinkHref('hello@example.com')).toBe('mailto:hello@example.com')
    expect(sanitizeLinkHref('javascript:alert(1)')).toBe('')
    expect(sanitizeLinkHref('data:text/html,<script>alert(1)</script>')).toBe('')
    expect(sanitizeLinkHref('//evil.example/phish')).toBe('')
    expect(sanitizeLinkHref('/\\evil.example/phish')).toBe('')
    expect(sanitizeLinkHref('https://example.com/\r\nSet-Cookie:a=b')).toBe('')
  })
})
