import { describe, expect, test } from 'bun:test'
import {
  buildCandidateFeedUrls,
  buildOpml,
  discoverBlogFeedLinks,
  normalizeBlogInputUrl,
  parseBlogFeed,
  parseOpml,
} from '../../app/Support/Social/blog-feed'
import { safeTimelineUrl } from '../../app/Services/FollowedBlogService'
import { buildAffinitySignals, rankTimelineItems } from '../../app/Support/Social/timeline-ranking'

describe('blog feed discovery, parsing, and OPML', () => {
  test('auto-discovers JSON Feed 1.1 ahead of RSS 2.0 from blog HTML', () => {
    const html = `<!doctype html><html><head>
      <link rel="alternate" type="application/rss+xml" title="SystemCleaner Blog" href="/blog/feed.xml">
      <link rel="alternate" type="application/feed+json" title="SystemCleaner Blog (JSON)" href="/blog/feed.json">
    </head><body></body></html>`
    const base = new URL('https://system-cleaner.app/blog')
    const discovered = discoverBlogFeedLinks(html, base)
    expect(discovered).toEqual([
      'https://system-cleaner.app/blog/feed.json',
      'https://system-cleaner.app/blog/feed.xml',
    ])
    const candidates = buildCandidateFeedUrls(base, discovered)
    expect(candidates[0]).toBe('https://system-cleaner.app/blog/feed.json')
    expect(candidates[1]).toBe('https://system-cleaner.app/blog/feed.xml')
  })

  test('parses JSON Feed 1.1 with tags, author, image, full text, and reading time', () => {
    const raw = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'SystemCleaner Blog',
      home_page_url: 'https://system-cleaner.app/blog',
      feed_url: 'https://system-cleaner.app/blog/feed.json',
      description: 'Release notes for SystemCleaner.',
      icon: 'https://system-cleaner.app/images/systemcleaner-mark.svg',
      authors: [{ name: 'Chris Breuer' }],
      items: [{
        id: 'https://system-cleaner.app/blog/introducing-system-cleaner',
        url: 'https://system-cleaner.app/blog/introducing-system-cleaner',
        title: 'SystemCleaner 1.0: Opening up our Mac cleaner',
        summary: 'Opening SystemCleaner to the public.',
        content_html: '<p>Built for macOS developers.</p><p>Cleans Zig, Rust, and Bun caches safely.</p>',
        date_published: '2026-12-03T00:00:00.000Z',
        tags: ['macOS', 'Developer Tools', 'Open Source'],
        image: 'https://system-cleaner.app/images/showcase/overview.jpg',
      }],
    })
    const feed = parseBlogFeed(new TextEncoder().encode(raw), new URL('https://system-cleaner.app/blog/feed.json'))
    expect(feed.title).toBe('SystemCleaner Blog')
    expect(feed.iconUrl).toBe('https://system-cleaner.app/images/systemcleaner-mark.svg')
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]?.tags).toEqual(['macOS', 'Developer Tools', 'Open Source'])
    expect(feed.items[0]?.imageUrl).toBe('https://system-cleaner.app/images/showcase/overview.jpg')
    expect(feed.items[0]?.bodyText).toContain('Cleans Zig, Rust, and Bun caches safely.')
    expect(feed.items[0]?.readingMinutes).toBeGreaterThanOrEqual(1)
  })

  test('parses RSS 2.0 with content:encoded, dc:creator, category, and enclosure', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Scout Blog</title>
    <link>https://scout.stacksjs.com/blog</link>
    <description>Scout keyboard launcher dispatches.</description>
    <item>
      <title>Scout 1.0: Opening up our Mac launcher</title>
      <link>https://scout.stacksjs.com/blog/introducing-scout</link>
      <guid>https://scout.stacksjs.com/blog/introducing-scout</guid>
      <pubDate>Thu, 03 Dec 2026 00:00:00 GMT</pubDate>
      <description>Opening Scout to the public.</description>
      <dc:creator>Chris Breuer</dc:creator>
      <category>macOS</category>
      <category>Pantry</category>
      <enclosure url="https://scout.stacksjs.com/images/applications-light.jpg" length="0" type="image/jpeg"/>
      <content:encoded><![CDATA[<p>Built around Pantry for fast Mac search.</p>]]></content:encoded>
    </item>
  </channel>
</rss>`
    const feed = parseBlogFeed(new TextEncoder().encode(xml), new URL('https://scout.stacksjs.com/blog/feed.xml'))
    expect(feed.title).toBe('Scout Blog')
    expect(feed.items[0]?.authorName).toBe('Chris Breuer')
    expect(feed.items[0]?.tags).toEqual(['macOS', 'Pantry'])
    expect(feed.items[0]?.imageUrl).toBe('https://scout.stacksjs.com/images/applications-light.jpg')
    expect(feed.items[0]?.bodyText).toContain('Built around Pantry for fast Mac search.')
  })

  test('rejects private/loopback URLs and round-trips OPML 2.0 safely', () => {
    expect(() => normalizeBlogInputUrl('http://127.0.0.1/feed.xml')).toThrow()
    expect(() => normalizeBlogInputUrl('http://169.254.169.254/latest')).toThrow()
    expect(normalizeBlogInputUrl('system-cleaner.app/blog').href).toBe('https://system-cleaner.app/blog')

    const xml = buildOpml([
      { name: 'SystemCleaner Blog', feedUrl: 'https://system-cleaner.app/blog/feed.json', siteUrl: 'https://system-cleaner.app/blog', category: 'macOS' },
      { name: 'Scout Blog', feedUrl: 'https://scout.stacksjs.com/blog/feed.json', siteUrl: 'https://scout.stacksjs.com/blog', category: 'macOS' },
    ])
    const outlines = parseOpml(xml)
    expect(outlines).toHaveLength(2)
    expect(outlines[0]?.feedUrl).toBe('https://system-cleaner.app/blog/feed.json')
    expect(outlines[1]?.name).toBe('Scout Blog')
  })

  test('drops out-of-range and surrogate numeric HTML entities instead of throwing (#299)', () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Entity Test</title><link>https://example.org</link><item>
  <title>Entity Post</title>
  <link>https://example.org/post-1</link>
  <guid>https://example.org/post-1</guid>
  <description><![CDATA[<p>Safe &#x41; &#x110000; &#xD800; &#999999999; &#66; end</p>]]></description>
</item></channel></rss>`
    const feed = parseBlogFeed(new TextEncoder().encode(rss), new URL('https://example.org/feed.xml'))
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]?.bodyText).toContain('Safe A B end')

    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'JSON Entity Test',
      home_page_url: 'https://example.org',
      items: [{
        id: '1',
        url: 'https://example.org/post-2',
        title: 'JSON Post',
        content_html: '<p>Start &#x110000; &#55296; &#x43; finish</p>',
      }],
    })
    const jsonFeed = parseBlogFeed(new TextEncoder().encode(json), new URL('https://example.org/feed.json'))
    expect(jsonFeed.items[0]?.bodyText).toContain('Start C finish')
  })

  test('enforces OPML payload size and nesting depth limits (#299)', () => {
    const huge = `<?xml version="1.0"?><opml version="2.0"><body>${'a'.repeat(530_000)}</body></opml>`
    expect(() => parseOpml(huge)).toThrow()

    const open = '<outline text="Group">'.repeat(24)
    const close = '</outline>'.repeat(24)
    const deep = `<?xml version="1.0"?><opml version="2.0"><body>${open}<outline text="Deep" xmlUrl="https://example.org/feed.xml"/>${close}<outline text="Top" xmlUrl="https://example.org/top.xml"/></body></opml>`
    const outlines = parseOpml(deep)
    expect(outlines.map(item => item.feedUrl)).toEqual(['https://example.org/top.xml'])
  })
})

describe('personalized timeline ranking', () => {
  const nowMs = Date.parse('2026-12-03T18:00:00Z')
  const baseItems = [
    {
      id: 'blog:1',
      kind: 'blog' as const,
      sourceId: 'blog:sc',
      priority: 'normal' as const,
      title: 'SystemCleaner 1.0',
      text: 'Native Mac disk cleaner.',
      tags: ['macOS', 'Developer Tools'],
      publishedAt: '2026-12-03 16:00:00',
      read: false,
      bookmarked: false,
      feedback: 0 as const,
    },
    {
      id: 'blog:2',
      kind: 'blog' as const,
      sourceId: 'blog:scout',
      priority: 'favorite' as const,
      title: 'Scout 1.0',
      text: 'Native keyboard launcher with Pantry.',
      tags: ['macOS', 'Pantry'],
      publishedAt: '2026-12-03 15:00:00',
      read: false,
      bookmarked: true,
      feedback: 0 as const,
    },
    {
      id: 'blog:3',
      kind: 'blog' as const,
      sourceId: 'blog:crypto',
      priority: 'normal' as const,
      title: 'Weekly Crypto Pump',
      text: 'Speculative tokens.',
      tags: ['Crypto'],
      publishedAt: '2026-12-03 17:30:00',
      read: false,
      bookmarked: false,
      feedback: 0 as const,
    },
  ]

  test('boosts favorite blogs and preferred topics while hiding muted topics in For You', () => {
    const affinity = buildAffinitySignals([
      { sourceId: 'blog:scout', tags: ['macOS', 'Pantry'], bookmarked: true, feedback: 1, openedCount: 2 },
    ])
    const ranked = rankTimelineItems(baseItems, {
      mode: 'for_you',
      preferences: { preferredTopics: ['Pantry'], mutedTopics: ['Crypto'] },
      affinity,
      nowMs,
    })
    expect(ranked.map(r => r.item.id)).toEqual(['blog:2', 'blog:1'])
    expect(ranked[0]?.reasons).toContain('favorite')
    expect(ranked[0]?.reasons).toContain('topic:Pantry')
  })

  test('saved mode returns only bookmarked entries and latest sorts chronologically', () => {
    const saved = rankTimelineItems(baseItems, {
      mode: 'saved',
      preferences: { preferredTopics: [], mutedTopics: [] },
      affinity: { blogScores: {}, topicScores: {} },
      nowMs,
    })
    expect(saved.map(r => r.item.id)).toEqual(['blog:2'])

    const latest = rankTimelineItems(baseItems, {
      mode: 'latest',
      preferences: { preferredTopics: [], mutedTopics: [] },
      affinity: { blogScores: {}, topicScores: {} },
      nowMs,
    })
    expect(latest.map(r => r.item.id)).toEqual(['blog:3', 'blog:1', 'blog:2'])
  })

  test('diversity damping prevents one high-volume feed from crowding out other blogs', () => {
    const noisy = [
      { ...baseItems[0]!, id: 'blog:a1', sourceId: 'blog:noisy', publishedAt: '2026-12-03 17:50:00' },
      { ...baseItems[0]!, id: 'blog:a2', sourceId: 'blog:noisy', publishedAt: '2026-12-03 17:45:00' },
      { ...baseItems[0]!, id: 'blog:a3', sourceId: 'blog:noisy', publishedAt: '2026-12-03 17:40:00' },
      { ...baseItems[0]!, id: 'blog:b1', sourceId: 'blog:other', publishedAt: '2026-12-03 17:30:00' },
    ]
    const ranked = rankTimelineItems(noisy, {
      mode: 'for_you',
      preferences: { preferredTopics: [], mutedTopics: [] },
      affinity: { blogScores: {}, topicScores: {} },
      nowMs,
    })
    expect(ranked.slice(0, 2).map(r => r.item.sourceId)).toContain('blog:other')
  })

  test('safeTimelineUrl blocks javascript:, data:, credentialed, and private/loopback timeline URLs (#237)', () => {
    expect(safeTimelineUrl('https://cdn.bsky.app/img/avatar/plain/did:plc:123/cid@jpeg')).toBe('https://cdn.bsky.app/img/avatar/plain/did:plc:123/cid@jpeg')
    expect(safeTimelineUrl('http://example.org/post', { allowHttp: true })).toBe('http://example.org/post')
    expect(safeTimelineUrl('http://example.org/post')).toBeNull()
    for (const unsafe of [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      'https://user:pass@bsky.app/avatar.png',
      'https://127.0.0.1:8080/secret',
      'https://localhost/admin',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.1/internal',
      'https://[::1]/loopback',
    ]) {
      expect(safeTimelineUrl(unsafe, { allowHttp: true }), unsafe).toBeNull()
    }
  })
})
