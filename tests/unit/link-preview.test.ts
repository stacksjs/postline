import { afterEach, describe, expect, test } from 'bun:test'
import { encode } from 'ts-images/codecs'
import type { ProviderPublisher } from '../../app/Services/Social/CrosspostService'
import { CrosspostService } from '../../app/Services/Social/CrosspostService'
import { ThreadsDriver } from '../../app/Services/Social/Drivers/ThreadsDriver'
import { findOverLimitTargets } from '../../app/Support/Social/channel-compatibility'
import { ensureLinkInText, extractFirstLink, needsLinkInBody, stripLinkFromText, textContainsLink } from '../../app/Support/Social/link-extract'
import { fetchLinkCardThumbnail, parseLinkPreview, resolveExternalLinkCard } from '../../app/Support/Social/link-preview'
import { readComposerDraft, writeComposerDraft } from '../../resources/functions/composer-draft'

function noisyPng(width: number, height: number): Promise<Uint8Array> {
  const data = new Uint8Array(width * height * 4)
  let seed = 42
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    data[i] = seed & 0xFF
    data[i + 1] = (seed >>> 8) & 0xFF
    data[i + 2] = (seed >>> 16) & 0xFF
    data[i + 3] = 255
  }
  return encode({ width, height, data, colorSpace: 'srgb', hasAlpha: true, bitDepth: 8 }, 'png')
}

describe('link extraction and clean link-card caption helpers', () => {
  test('extracts https URLs, bare domains including two-part ccTLDs, and handles punctuation', () => {
    expect(extractFirstLink('Read https://www.autodeal.com.ph/articles/ev-tips!')).toEqual({
      raw: 'https://www.autodeal.com.ph/articles/ev-tips',
      url: 'https://www.autodeal.com.ph/articles/ev-tips',
    })

    expect(extractFirstLink('Check autodeal.com.ph/articles/holiday-charging-tips for more.')).toEqual({
      raw: 'autodeal.com.ph/articles/holiday-charging-tips',
      url: 'https://autodeal.com.ph/articles/holiday-charging-tips',
    })

    expect(extractFirstLink('See (https://en.wikipedia.org/wiki/EV_(car)) now')).toEqual({
      raw: 'https://en.wikipedia.org/wiki/EV_(car)',
      url: 'https://en.wikipedia.org/wiki/EV_(car)',
    })

    expect(extractFirstLink('Reply to @alice@mastodon.social or email hi@example.com about v1.0')).toBeNull()
  })

  test('strips raw URL cleanly while preserving caption copy', () => {
    const caption = 'A bit of preparation goes a long way.\n\nhttps://www.autodeal.com.ph/articles/holiday-charging-tips'
    expect(stripLinkFromText(caption, 'https://www.autodeal.com.ph/articles/holiday-charging-tips')).toBe(
      'A bit of preparation goes a long way.',
    )

    expect(stripLinkFromText('Read autodeal.com.ph/ev-tips before driving', 'https://autodeal.com.ph/ev-tips')).toBe(
      'Read before driving',
    )
  })

  test('ensures URL presence in post body for X and Mastodon without duplicating', () => {
    expect(needsLinkInBody('twitter')).toBe(true)
    expect(needsLinkInBody('mastodon')).toBe(true)
    expect(needsLinkInBody('threads')).toBe(false)
    expect(needsLinkInBody('bluesky')).toBe(false)
    expect(needsLinkInBody('linkedin')).toBe(false)

    const uri = 'https://www.autodeal.com.ph/articles/holiday-charging-tips'
    expect(ensureLinkInText('A bit of preparation goes a long way.', uri)).toBe(
      `A bit of preparation goes a long way.\n\n${uri}`,
    )
    expect(textContainsLink('See autodeal.com.ph/articles/holiday-charging-tips/', uri)).toBe(true)
    expect(ensureLinkInText('See autodeal.com.ph/articles/holiday-charging-tips/', uri)).toBe(
      'See autodeal.com.ph/articles/holiday-charging-tips/',
    )
  })

  test('character limit checks include appended pinned link length for X and Mastodon only', () => {
    const targets = [
      { key: 'twitter:1', provider: 'twitter', characterLimit: 280 },
      { key: 'bluesky:2', provider: 'bluesky', characterLimit: 300 },
      { key: 'linkedin:3', provider: 'linkedin', characterLimit: 3000 },
    ]
    // 265 chars fits X alone, but appending "\n\n" + 23-char X link = 290 > 280.
    const caption = 'a'.repeat(265)
    expect(findOverLimitTargets(targets, 'single', [caption], {}, null)).toEqual([])
    expect(findOverLimitTargets(targets, 'single', [caption], {}, 'https://autodeal.com.ph/ev-tips')).toEqual([
      { key: 'twitter:1', provider: 'twitter', limit: 280, segments: [1], maxCount: 290 },
    ])
  })
})

describe('Open Graph link preview parsing and thumbnail fitting', () => {
  const realFetch = globalThis.fetch
  afterEach(() => { globalThis.fetch = realFetch })

  test('parses multiline meta tags, og:image:secure_url, twitter fallbacks, and HTML entities', () => {
    const html = `<!doctype html>
<html>
  <head>
    <meta
      property="og:title"
      content="Holiday charging tips &amp; tricks &#8217;27 | AutoDeal"
    />
    <meta content='Avoid queues &amp; range anxiety &#x27;27 &hellip; plan ahead.' name='twitter:description'>
    <meta property="og:image:secure_url" content="/uploads/ev-hero.jpg">
  </head>
</html>`
    const parsed = parseLinkPreview(html, new URL('https://www.autodeal.com.ph/articles/holiday-charging-tips'))
    expect(parsed).toEqual({
      url: 'https://www.autodeal.com.ph/articles/holiday-charging-tips',
      domain: 'autodeal.com.ph',
      title: 'Holiday charging tips & tricks ’27 | AutoDeal',
      description: 'Avoid queues & range anxiety \'27 ... plan ahead.',
      image: 'https://www.autodeal.com.ph/uploads/ev-hero.jpg',
    })
  })

  test('rejects private or loopback OG image URLs', () => {
    const html = '<meta property="og:title" content="Test"><meta property="og:image" content="http://127.0.0.1/secret.png">'
    const parsed = parseLinkPreview(html, new URL('https://93.184.216.34/page'))
    expect(parsed.image).toBeUndefined()
  })

  test('shrinks oversized OG thumbnails under Bluesky 1 MB limit instead of dropping them', async () => {
    const bigPng = await noisyPng(700, 700)
    expect(bigPng.length).toBeGreaterThan(1_000_000)

    const articleUrl = 'https://93.184.216.34/ev-article'
    const imageUrl = 'https://93.184.216.34/hero.png'
    globalThis.fetch = (async (input: any) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === imageUrl)
        return new Response(Uint8Array.from(bigPng), { status: 200, headers: { 'content-type': 'image/png' } })
      return realFetch(input)
    }) as typeof fetch

    const thumb = await fetchLinkCardThumbnail(articleUrl, 'bluesky', imageUrl)
    expect(thumb).not.toBeNull()
    expect(thumb!.mimeType).toBe('image/jpeg')
    expect(thumb!.bytes.length).toBeLessThanOrEqual(1_000_000)
  })

  test('auto-resolves external link cards server-side when client omitted external and skips when media is attached', async () => {
    const articleUrl = 'https://93.184.216.34/auto-card'
    globalThis.fetch = (async (input: any) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === articleUrl) {
        return new Response(
          '<head><meta property="og:title" content="Server Resolved Card"><meta property="og:image" content="/og.jpg"></head>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      return realFetch(input)
    }) as typeof fetch

    const resolved = await resolveExternalLinkCard(`Check ${articleUrl}`, undefined, false)
    expect(resolved).toEqual({
      uri: articleUrl,
      title: 'Server Resolved Card',
      description: undefined,
      image: 'https://93.184.216.34/og.jpg',
    })

    // Attached media suppresses card resolution.
    expect(await resolveExternalLinkCard(`Check ${articleUrl}`, undefined, true)).toBeUndefined()
    // Private/loopback links are ignored without network requests.
    expect(await resolveExternalLinkCard('Check http://127.0.0.1:3040/internal', undefined, false)).toBeUndefined()
  })

  test('CrosspostService keeps clean captions on Bluesky/LinkedIn/Threads and appends link URL on X/Mastodon', async () => {
    const received = new Map<string, { body: string, uri?: string }>()
    const fake = (provider: 'bluesky' | 'linkedin' | 'twitter' | 'mastodon' | 'threads'): ProviderPublisher => ({
      async publishToPost(post, content) {
        received.set(provider, { body: post.body, uri: content?.external?.uri })
        return { provider, ok: true, url: `https://${provider}.example/post/1` }
      },
    })

    const service = new CrosspostService({
      bluesky: fake('bluesky'),
      linkedin: fake('linkedin'),
      twitter: fake('twitter'),
      mastodon: fake('mastodon'),
      threads: fake('threads'),
    })

    const caption = 'A bit of preparation goes a long way in avoiding range anxiety.'
    const uri = 'https://www.autodeal.com.ph/articles/holiday-charging-tips'
    await service.publish(caption, ['bluesky', 'linkedin', 'twitter', 'mastodon', 'threads'], {
      external: { uri, title: 'Holiday charging tips every EV driver should know' },
    })

    expect(received.get('bluesky')).toEqual({ body: caption, uri })
    expect(received.get('linkedin')).toEqual({ body: caption, uri })
    expect(received.get('threads')).toEqual({ body: caption, uri })
    expect(received.get('twitter')).toEqual({ body: `${caption}\n\n${uri}`, uri })
    expect(received.get('mastodon')).toEqual({ body: `${caption}\n\n${uri}`, uri })
  })

  test('ThreadsDriver sends link_attachment on TEXT posts from stacks@0.76.54 (stacksjs/stacks#3794)', async () => {
    const bodies: Array<Record<string, string>> = []
    globalThis.fetch = (async (input: any, init: any = {}) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/threads')) {
        bodies.push(Object.fromEntries(new URLSearchParams(String(init.body || ''))))
        return Response.json({ id: 'creation-1' })
      }
      if (url.endsWith('/threads_publish'))
        return Response.json({ id: 'published-1' })
      if (url.includes('fields=permalink'))
        return Response.json({ permalink: 'https://www.threads.net/@glenn/post/1' })
      return realFetch(input, init)
    }) as typeof fetch

    const result = await new ThreadsDriver().publish(
      { handle: 'glenn', did: '12345', accessToken: 'token' },
      {
        text: 'A bit of preparation goes a long way in avoiding range anxiety.',
        external: {
          uri: 'https://www.autodeal.com.ph/articles/holiday-charging-tips',
          title: 'Holiday charging tips every EV driver should know',
        },
      },
    )

    expect(result.uri).toBe('published-1')
    expect(bodies[0]).toEqual({
      media_type: 'TEXT',
      text: 'A bit of preparation goes a long way in avoiding range anxiety.',
      link_attachment: 'https://www.autodeal.com.ph/articles/holiday-charging-tips',
    })
  })

  test('ComposerDraft persists and sanitizes pinned link cards across reloads', () => {
    const raw = writeComposerDraft({
      activeIndex: 0,
      mode: 'single',
      action: 'publish',
      scheduledIso: null,
      posts: [{ text: 'Clean caption' }],
      variants: [],
      pinnedLink: {
        source: 'https://www.autodeal.com.ph/articles/ev-tips',
        url: 'https://www.autodeal.com.ph/articles/ev-tips',
        domain: 'autodeal.com.ph',
        title: 'Holiday charging tips',
        description: 'Avoid queues.',
        image: 'https://www.autodeal.com.ph/hero.jpg',
      },
    })
    const parsed = readComposerDraft(raw)
    expect(parsed?.pinnedLink).toEqual({
      source: 'https://www.autodeal.com.ph/articles/ev-tips',
      url: 'https://www.autodeal.com.ph/articles/ev-tips',
      domain: 'autodeal.com.ph',
      title: 'Holiday charging tips',
      description: 'Avoid queues.',
      image: 'https://www.autodeal.com.ph/hero.jpg',
    })

    // Unsafe URLs in stored draft payloads are rejected.
    const unsafe = readComposerDraft(JSON.stringify({
      activeIndex: 0,
      mode: 'single',
      action: 'publish',
      scheduledIso: null,
      posts: [{ text: 'Clean caption' }],
      variants: [],
      pinnedLink: { url: 'javascript:alert(1)', title: 'Bad' },
    }))
    expect(unsafe?.pinnedLink).toBeUndefined()
  })
})
