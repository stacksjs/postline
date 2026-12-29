import { describe, expect, test } from 'bun:test'
import {
  mastodonSearchCandidates,
  normalizeKeywords,
  normalizeListeningProviders,
  safeMastodonOrigin,
  safeMentionUrl,
} from '../../app/Services/KeywordMonitoringService'

describe('keyword monitoring helpers', () => {
  test('normalizes and deduplicates comma-separated keywords', () => {
    expect(normalizeKeywords(' Postline, stacks.js, Postline, x ')).toEqual(['Postline', 'stacks.js'])
  })

  test('accepts JSON and array keyword payloads', () => {
    expect(normalizeKeywords('["Postline", "Campaign Builder"]')).toEqual(['Postline', 'Campaign Builder'])
    expect(normalizeKeywords(['mentions', 'launch week'])).toEqual(['mentions', 'launch week'])
  })

  test('only keeps supported listening providers', () => {
    expect(normalizeListeningProviders(['bluesky', 'TWITTER', 'instagram', 'mastodon', 'bluesky']))
      .toEqual(['bluesky', 'twitter', 'mastodon'])
  })

  test('safeMentionUrl accepts only credential-free HTTPS URLs', () => {
    expect(safeMentionUrl('https://mastodon.social/@alice/123')).toBe('https://mastodon.social/@alice/123')
    expect(safeMentionUrl('http://mastodon.social/@alice/123')).toBeNull()
    expect(safeMentionUrl('javascript:alert(1)')).toBeNull()
    expect(safeMentionUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(safeMentionUrl('https://user:pass@mastodon.social/@alice/123')).toBeNull()
    expect(safeMentionUrl('https://mastodon.social/\n123')).toBeNull()
    expect(safeMentionUrl(`https://mastodon.social/${'a'.repeat(1000)}`)).toBeNull()
  })

  test('safeMastodonOrigin blocks non-HTTPS, credentialed, and local/private hosts', () => {
    expect(safeMastodonOrigin('https://mastodon.social/users/alice')?.origin).toBe('https://mastodon.social')
    expect(safeMastodonOrigin('http://mastodon.social')).toBeNull()
    expect(safeMastodonOrigin('https://user:pass@mastodon.social')).toBeNull()
    expect(safeMastodonOrigin('https://localhost:3000')).toBeNull()
    expect(safeMastodonOrigin('https://127.0.0.1')).toBeNull()
    expect(safeMastodonOrigin('https://169.254.169.254')).toBeNull()
    expect(safeMastodonOrigin('https://10.0.0.1')).toBeNull()
    expect(safeMastodonOrigin('https://[::1]')).toBeNull()
    expect(safeMastodonOrigin('https://mastodon.internal')).toBeNull()
  })

  test('mastodonSearchCandidates drops statuses with unsafe mention URLs', () => {
    const found = mastodonSearchCandidates([
      {
        id: '1',
        content: '<p>Testing Postline today</p>',
        url: 'javascript:alert(1)',
        account: { acct: 'attacker@evil.example' },
      },
      {
        id: '2',
        content: '<p>Testing Postline safely</p>',
        url: 'https://mastodon.social/@alice/2',
        account: { acct: 'alice@mastodon.social', display_name: 'Alice' },
      },
    ], ['postline'], 'any')

    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      provider: 'mastodon',
      remoteUri: '2',
      url: 'https://mastodon.social/@alice/2',
      authorHandle: 'alice@mastodon.social',
    })
  })
})
