import type { IdentityLike } from '../../app/Support/Social/accounts'
import type { CrosspostTargetResult, PublishContent, SocialProvider } from '../../app/Support/Social/types'
import { describe, expect, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { CrosspostService } from '../../app/Services/Social/CrosspostService'
import { workspaceXBrowserErrors } from '../../app/Support/Localization/workspace'
import { matchArchivedTargetAccount, matchIdentity, pickDefaultIdentity, toPublicAccount } from '../../app/Support/Social/accounts'
import { dedupeTargets, parseTarget, parseTargets, resolveTargets, targetKey, targetProviders } from '../../app/Support/Social/targets'
import { composerKeyForSpec, composerSelectAllKeys, composerSelection, composerTargetRows, composerTargets } from '../../resources/functions/composer-targets'

/**
 * Several accounts per network. Three rules carry the feature, and each is
 * pinned here without a database or a network:
 *
 * - a target names a network or one account on it, and de-dup is per account;
 * - a fresh login refreshes the row for the same account and adds a row for a
 *   different one (the decision `saveSession` makes through `matchIdentity`);
 * - publishing fans out to every selected account, with results kept per
 *   account.
 *
 * The thread chaining those results feed is pinned in threads.test.ts, not
 * here: it lives in `publishThread`, which writes a `posts` row per segment.
 */

const AVAILABLE = ['bluesky', 'twitter', 'linkedin', 'instagram', 'threads', 'mastodon', 'blog']

describe('target specs', () => {
  test('a bare network name means the default account', () => {
    expect(parseTarget('bluesky', AVAILABLE)).toEqual({ provider: 'bluesky', identityId: null })
  })

  test('provider:id names one account', () => {
    expect(parseTarget('bluesky:12', AVAILABLE)).toEqual({ provider: 'bluesky', identityId: 12 })
    expect(parseTarget('  Mastodon:7 ', AVAILABLE)).toEqual({ provider: 'mastodon', identityId: 7 })
  })

  test('rejects a malformed account id instead of falling back to the default', () => {
    // Posting through a different account than the one picked is worse than
    // not posting there at all.
    for (const raw of ['bluesky:', 'bluesky:abc', 'bluesky:0', 'bluesky:-3', 'bluesky:1.5', 'bluesky:12:13'])
      expect(parseTarget(raw, AVAILABLE)).toBeNull()
  })

  test('rejects unknown or unavailable networks', () => {
    expect(parseTarget('myspace', AVAILABLE)).toBeNull()
    expect(parseTarget('myspace:3', AVAILABLE)).toBeNull()
    expect(parseTarget('facebook', AVAILABLE)).toBeNull()
    expect(parseTarget('', AVAILABLE)).toBeNull()
    expect(parseTarget(42, AVAILABLE)).toBeNull()
  })

  test('the blog has no accounts, so an id on it is dropped', () => {
    expect(parseTarget('blog:4', AVAILABLE)).toEqual({ provider: 'blog', identityId: null })
  })

  test('accepts parsed objects as well as strings', () => {
    expect(parseTarget({ provider: 'twitter', identityId: 3 }, AVAILABLE)).toEqual({ provider: 'twitter', identityId: 3 })
  })

  test('parses the comma-joined form field, dropping junk and exact duplicates', () => {
    expect(parseTargets('bluesky:1, bluesky:2,blog,nope,bluesky:1,twitter', AVAILABLE)).toEqual([
      { provider: 'bluesky', identityId: 1 },
      { provider: 'bluesky', identityId: 2 },
      { provider: 'blog', identityId: null },
      { provider: 'twitter', identityId: null },
    ])
  })

  test('campaign-style bare network arrays still parse', () => {
    expect(parseTargets(['bluesky', 'linkedin'], AVAILABLE).map(targetKey)).toEqual(['bluesky', 'linkedin'])
  })

  test('targetKey round-trips through parseTarget', () => {
    for (const raw of ['bluesky', 'bluesky:12', 'blog', 'mastodon:3'])
      expect(targetKey(parseTarget(raw, AVAILABLE)!)).toBe(raw)
  })
})

describe('same-network de-dup', () => {
  test('two accounts on one network are two targets', () => {
    const targets = dedupeTargets([
      { provider: 'bluesky', identityId: 1 },
      { provider: 'bluesky', identityId: 2 },
    ])
    expect(targets).toHaveLength(2)
    expect(targetProviders(targets)).toEqual(['bluesky'])
  })

  test('the same account twice is one target', () => {
    expect(dedupeTargets([
      { provider: 'twitter', identityId: 5 },
      { provider: 'twitter', identityId: 5 },
    ])).toEqual([{ provider: 'twitter', identityId: 5 }])
  })

  test('a bare target collapses into the explicit default account once resolved', () => {
    const resolved = resolveTargets(
      [{ provider: 'bluesky', identityId: null }, { provider: 'bluesky', identityId: 12 }],
      { bluesky: 12 },
    )
    expect(resolved).toEqual([{ provider: 'bluesky', identityId: 12 }])
  })

  test('a bare target alongside a non-default account keeps both', () => {
    const resolved = resolveTargets(
      [{ provider: 'bluesky', identityId: null }, { provider: 'bluesky', identityId: 13 }],
      { bluesky: 12 },
    )
    expect(resolved.map(targetKey)).toEqual(['bluesky:12', 'bluesky:13'])
  })

  test('a network with nothing connected stays bare, so the env fallback can still run', () => {
    expect(resolveTargets([{ provider: 'twitter', identityId: null }], { twitter: null }))
      .toEqual([{ provider: 'twitter', identityId: null }])
  })
})

function row(overrides: Partial<IdentityLike> & { id: number }): IdentityLike {
  return {
    provider: 'bluesky',
    handle: `user${overrides.id}.bsky.social`,
    external_id: `did:plc:${overrides.id}`,
    auth_status: 'connected',
    access_token: 'token',
    ...overrides,
  }
}

describe('saveSession: refresh the same account, add a different one', () => {
  const alice = row({ id: 1, handle: 'alice.bsky.social', external_id: 'did:plc:alice' })
  const bob = row({ id: 2, handle: 'bob.bsky.social', external_id: 'did:plc:bob' })

  test('reconnecting the same account updates its row', () => {
    expect(matchIdentity([alice, bob], { externalId: 'did:plc:bob', handle: 'bob.bsky.social' })).toBe(bob)
  })

  test('connecting a different account inserts a new row instead of overwriting', () => {
    // The old single-account code updated the newest row whatever the login
    // was — connecting a second account replaced the first.
    expect(matchIdentity([alice, bob], { externalId: 'did:plc:carol', handle: 'carol.bsky.social' })).toBeUndefined()
  })

  test('the stable id wins over a renamed handle', () => {
    expect(matchIdentity([alice], { externalId: 'did:plc:alice', handle: 'alice.example.com' })).toBe(alice)
  })

  test('a re-registered handle on a different id is a different account', () => {
    expect(matchIdentity([alice], { externalId: 'did:plc:someone-else', handle: 'alice.bsky.social' })).toBeUndefined()
  })

  test('a legacy row saved without an id is matched by handle, case and @ insensitive', () => {
    const legacy = row({ id: 3, handle: '@Alice.bsky.social', external_id: null })
    expect(matchIdentity([legacy], { externalId: 'did:plc:alice', handle: 'alice.bsky.social' })).toBe(legacy)
  })

  test('mastodon keys on @user@instance, so one instance can hold two accounts', () => {
    // external_id is the instance URL for every Mastodon row, so it cannot
    // tell accounts apart; the handle carries both user and instance.
    const social = row({ id: 4, provider: 'mastodon', handle: '@chris@mastodon.social', external_id: 'https://mastodon.social' })
    const work = row({ id: 5, provider: 'mastodon', handle: '@work@mastodon.social', external_id: 'https://mastodon.social' })
    expect(matchIdentity([social, work], { handle: '@work@mastodon.social' })).toBe(work)
    expect(matchIdentity([social, work], { handle: '@chris@hachyderm.io' })).toBeUndefined()
  })

  test('a disconnected account still matches, so reconnecting revives its row', () => {
    const revoked = row({ id: 6, auth_status: 'revoked', access_token: null, external_id: 'did:plc:gone' })
    expect(matchIdentity([revoked], { externalId: 'did:plc:gone' })).toBe(revoked)
  })
})

describe('default account', () => {
  test('prefers the newest usable account over a newer expired one', () => {
    const expired = row({ id: 1, auth_status: 'expired' })
    const live = row({ id: 2 })
    expect(pickDefaultIdentity([expired, live])).toBe(live)
  })

  test('the account the owner marked wins, whatever order the rows arrive in', () => {
    const first = row({ id: 1 })
    const marked = row({ id: 2, is_default: 1 })
    const third = row({ id: 3 })
    expect(pickDefaultIdentity([third, marked, first])).toBe(marked)
    expect(pickDefaultIdentity([first, third, marked])).toBe(marked)
  })

  test('refreshing a token never moves the default: row order is ignored', () => {
    // The rows come newest-updated first. A refresh bumps a row to the top,
    // and that used to make it the default.
    const refreshed = row({ id: 7 })
    const original = row({ id: 3 })
    expect(pickDefaultIdentity([refreshed, original])).toBe(original)
    expect(pickDefaultIdentity([original, refreshed])).toBe(original)
  })

  test('a marked account that cannot publish gives way to one that can', () => {
    const marked = row({ id: 1, is_default: 1, auth_status: 'expired' })
    const live = row({ id: 2 })
    expect(pickDefaultIdentity([marked, live])).toBe(live)
    expect(pickDefaultIdentity([marked])).toBe(marked)
  })

  test('never picks a disconnected account', () => {
    const revoked = row({ id: 1, auth_status: 'revoked', access_token: null })
    const expired = row({ id: 2, auth_status: 'expired' })
    expect(pickDefaultIdentity([revoked, expired])).toBe(expired)
    expect(pickDefaultIdentity([revoked])).toBeUndefined()
  })

  test('the public shape never carries tokens', () => {
    const account = toPublicAccount(row({ id: 9, access_token: 'secret', display_name: 'Nine' }), { isDefault: true })
    expect(JSON.stringify(account)).not.toContain('secret')
    expect(account).toMatchObject({ id: 9, handle: 'user9.bsky.social', displayName: 'Nine', connected: true, isDefault: true })
  })
})

/** A publisher that records what it was asked to publish, per account. */
function fakePublisher(provider: SocialProvider, defaultId: number | null) {
  const calls: Array<{ body: string, identityId: number | null | undefined, content?: PublishContent }> = []
  let sequence = 0
  return {
    calls,
    defaultIdentityId: async () => defaultId,
    publishToPost: async (post: { id: number, body: string }, content?: PublishContent, identityId?: number | null): Promise<CrosspostTargetResult> => {
      calls.push({ body: post.body, identityId, content })
      sequence += 1
      const account = identityId ?? defaultId ?? undefined
      return { provider, ok: true, uri: `at://${account}/${sequence}`, cid: `cid-${account}-${sequence}`, identityId: account }
    },
  }
}

describe('crossposting to several accounts on one network', () => {
  test('requires one transport when the same X account is selected twice', async () => {
    const handle = `p${crypto.randomUUID().slice(0, 8)}`
    const accounts: number[] = []
    let postId: number | undefined
    const addAccount = async (transport: 'api' | 'browser') => {
      const [row] = await db.unsafe(
        'INSERT INTO social_identities (uuid, provider, handle, auth_status, auth_transport) VALUES (?, ?, ?, ?, ?) RETURNING id',
        [crypto.randomUUID(), 'twitter', handle, 'connected', transport],
      ) as Array<{ id: number }>
      accounts.push(row!.id)
      return row!.id
    }
    try {
      const api = await addAccount('api')
      const browser = await addAccount('browser')
      const publisher = fakePublisher('twitter', api)
      const result = await new CrosspostService({ twitter: publisher })
        .publish('An isolated X transport selection fixture.', ['twitter', `twitter:${browser}`])
      postId = result.postId
      expect(publisher.calls).toEqual([])
      expect(result.results.map(row => row.identityId)).toEqual([api, browser])
      expect(result.results.every(row => !row.ok && row.error === workspaceXBrowserErrors.conflictingConnections)).toBe(true)
    }
    finally {
      if (postId) {
        await db.unsafe('DELETE FROM post_targets WHERE post_id = ?', [postId])
        await db.unsafe('DELETE FROM posts WHERE id = ?', [postId])
      }
      for (const id of accounts) await db.unsafe('DELETE FROM social_identities WHERE id = ?', [id])
    }
  })

  test('keeps X browser selection and archive matching explicit', () => {
    const api = row({ id: 1, provider: 'twitter', handle: 'account', auth_transport: 'api' })
    const browser = row({ ...api, id: 2, auth_transport: 'browser', access_token: null })
    const apiView = toPublicAccount(api, { isDefault: true })
    const browserView = { ...toPublicAccount(browser), id: 2, connected: true, canPublish: true, transport: 'browser' as const }
    const [onlyBrowser] = composerTargets([{
      provider: 'twitter', connected: false, canPublish: false, handle: null, characterLimit: 280,
      authStatus: 'missing', accounts: [browserView],
    }])
    expect(onlyBrowser?.canPublish).toBe(true)
    expect(composerSelection([onlyBrowser!], [])).toEqual([])
    expect(composerKeyForSpec([onlyBrowser!], 'twitter')).toBeNull()
    const apiTargets = composerTargets([{
      provider: 'twitter', connected: true, canPublish: true, handle: 'account', characterLimit: 280,
      authStatus: 'connected', accounts: [apiView],
    }])
    expect(composerKeyForSpec(apiTargets, 'twitter:2')).toBeNull()
    expect(matchArchivedTargetAccount([api, browser], { provider: 'twitter', handle: 'account' })).toBe(api)
    expect(matchArchivedTargetAccount([api], { provider: 'twitter', handle: 'account', transport: 'browser' })).toBeUndefined()
  })

  test('publishes once per selected account, through that account', async () => {
    const bsky = fakePublisher('bluesky', 1)
    const service = new CrosspostService({ bluesky: bsky })

    const results = await service.publishExisting({ id: 1, body: 'hello' }, ['bluesky:1', 'bluesky:2'])

    expect(bsky.calls.map(call => call.identityId)).toEqual([1, 2])
    expect(results.map(result => result.target)).toEqual(['bluesky:1', 'bluesky:2'])
  })

  test('a bare network plus its default account publishes once', async () => {
    const bsky = fakePublisher('bluesky', 1)
    const service = new CrosspostService({ bluesky: bsky })

    await service.publishExisting({ id: 1, body: 'hello' }, ['bluesky', 'bluesky:1'])
    expect(bsky.calls.map(call => call.identityId)).toEqual([1])
  })

  test('bare network names keep working (campaigns, old queued posts)', async () => {
    const bsky = fakePublisher('bluesky', 7)
    const blog = fakePublisher('blog', null)
    const service = new CrosspostService({ bluesky: bsky, blog })

    const results = await service.publishExisting({ id: 1, body: 'hello' }, ['bluesky', 'blog'])
    expect(bsky.calls.map(call => call.identityId)).toEqual([7])
    expect(blog.calls.map(call => call.identityId)).toEqual([null])
    expect(results.map(result => result.target)).toEqual(['bluesky:7', 'blog'])
  })

  test('a network variant applies to every account on that network', async () => {
    const bsky = fakePublisher('bluesky', 1)
    const service = new CrosspostService({ bluesky: bsky })

    await service.publishExisting({ id: 1, body: 'the long shared text' }, ['bluesky:1', 'bluesky:2'], { variants: { bluesky: 'short' } })
    expect(bsky.calls.map(call => call.body)).toEqual(['short', 'short'])
  })

  test('a failure on one account does not stop the other', async () => {
    const calls: Array<number | null | undefined> = []
    const service = new CrosspostService({
      bluesky: {
        defaultIdentityId: async () => 1,
        publishToPost: async (_post, _content, identityId) => {
          calls.push(identityId)
          return identityId === 1
            ? { provider: 'bluesky', ok: false, error: 'session expired' }
            : { provider: 'bluesky', ok: true, identityId: identityId ?? undefined }
        },
      },
    })

    const results = await service.publishExisting({ id: 1, body: 'hi' }, ['bluesky:1', 'bluesky:2'])
    expect(calls).toEqual([1, 2])
    // The failed result is still labelled with the account it was meant for.
    expect(results.map(result => [result.ok, result.identityId, result.target])).toEqual([
      [false, 1, 'bluesky:1'],
      [true, 2, 'bluesky:2'],
    ])
  })

  test('resolve drops unknown networks and malformed accounts', async () => {
    const service = new CrosspostService({ bluesky: fakePublisher('bluesky', null) })
    expect(await service.resolve(['bluesky', 'twitter:1', 'bluesky:nope'])).toEqual([{ provider: 'bluesky', identityId: null }])
  })

  test('toPublicAccount marks LinkedIn Company Pages with accountKind organization', () => {
    const person = toPublicAccount({ id: 1, provider: 'linkedin', handle: 'chris', external_id: 'urn:li:person:ABC', auth_status: 'connected' }, { isDefault: true })
    const org = toPublicAccount({ id: 2, provider: 'linkedin', handle: 'Stacks', external_id: 'urn:li:organization:999', auth_status: 'connected' }, { isDefault: false })
    expect(person.accountKind).toBeUndefined()
    expect(org.accountKind).toBe('organization')
  })

  test('composerSelectAllKeys selects multiple accounts per network and avoids X API + browser duplicates for the same handle', () => {
    const base = { displayName: null, avatar: null, expiresAt: null, expiresSoon: false }
    const targets = composerTargets([
      {
        provider: 'bluesky',
        connected: true,
        canPublish: true,
        handle: 'chris.bsky.social',
        characterLimit: 300,
        authStatus: 'connected',
        accounts: [
          { ...base, id: 1, provider: 'bluesky', handle: 'chris.bsky.social', connected: true, canPublish: true, isDefault: true, authStatus: 'connected' },
          { ...base, id: 2, provider: 'bluesky', handle: 'stacks.bsky.social', connected: true, canPublish: true, isDefault: false, authStatus: 'connected' },
        ],
      },
      {
        provider: 'twitter',
        connected: true,
        canPublish: true,
        handle: 'chrisbbreuer',
        characterLimit: 280,
        authStatus: 'connected',
        accounts: [
          { ...base, id: 3, provider: 'twitter', handle: 'chrisbbreuer', connected: true, canPublish: true, isDefault: true, authStatus: 'connected' },
          { ...base, id: 4, provider: 'twitter', handle: 'chrisbbreuer', connected: true, canPublish: true, isDefault: false, authStatus: 'connected', transport: 'browser' },
          { ...base, id: 5, provider: 'twitter', handle: 'stacksjs', connected: true, canPublish: true, isDefault: false, authStatus: 'connected', transport: 'browser' },
        ],
      },
      {
        provider: 'linkedin',
        connected: true,
        canPublish: true,
        handle: 'Chris Breuer',
        characterLimit: 3000,
        authStatus: 'connected',
        accounts: [
          { ...base, id: 6, provider: 'linkedin', handle: 'Chris Breuer', connected: true, canPublish: true, isDefault: true, authStatus: 'connected' },
          { ...base, id: 7, provider: 'linkedin', handle: 'Stacks', connected: true, canPublish: true, isDefault: false, authStatus: 'connected', accountKind: 'organization' },
        ],
      },
    ])
    expect(composerSelectAllKeys(targets)).toEqual([
      'bluesky:1',
      'bluesky:2',
      'twitter:3',
      'twitter:5',
      'linkedin:6',
      'linkedin:7',
    ])
  })

  test('composerTargetRows omits unconnected networks and only shows ready or connected channels', () => {
    const base = { displayName: null, avatar: null, expiresAt: null, expiresSoon: false }
    const targets = composerTargets([
      { provider: 'bluesky', connected: false, canPublish: false, handle: null, characterLimit: 300, authStatus: 'disconnected', accounts: [] },
      { provider: 'instagram', connected: false, canPublish: false, handle: null, characterLimit: 2200, authStatus: 'disconnected', accounts: [] },
      { provider: 'blog', connected: true, canPublish: true, handle: 'Blog', characterLimit: 10000, authStatus: 'connected', accounts: [] },
      {
        provider: 'mastodon',
        connected: true,
        canPublish: true,
        handle: '@glenn@mastodon.social',
        characterLimit: 500,
        authStatus: 'connected',
        accounts: [{ ...base, id: 9, provider: 'mastodon', handle: '@glenn@mastodon.social', connected: true, canPublish: true, isDefault: true, authStatus: 'connected' }],
      },
    ])
    const rows = composerTargetRows(targets, ['blog'], [], {
      overlongNetworkHint: 'Too long for {network}',
      xBrowserAccount: 'X browser {handle}',
    })
    expect(rows.map(row => row.key)).toEqual(['blog', 'mastodon:9'])
    expect(rows.map(row => row.label)).toEqual(['Blog', 'Mastodon'])
  })

  test('publishExisting fans out independent API targets concurrently while preserving target order', async () => {
    const started: string[] = []
    let inFlight = 0
    let maxInFlight = 0
    const delayed = (provider: 'bluesky' | 'linkedin' | 'mastodon', delayMs: number) => ({
      defaultIdentityId: async () => 1,
      publishToPost: async (_post: { id: number, body: string }, _content?: PublishContent, identityId?: number | null): Promise<CrosspostTargetResult> => {
        started.push(provider)
        inFlight++
        if (inFlight > maxInFlight) maxInFlight = inFlight
        await Bun.sleep(delayMs)
        inFlight--
        return { provider, ok: true, identityId: identityId ?? 1 }
      },
    })
    const service = new CrosspostService({
      bluesky: delayed('bluesky', 80),
      linkedin: delayed('linkedin', 80),
      mastodon: delayed('mastodon', 80),
    })

    const results = await service.publishExisting({ id: 1, body: 'parallel fanout' }, ['bluesky:1', 'linkedin:2', 'mastodon:3'])

    expect(started).toEqual(['bluesky', 'linkedin', 'mastodon'])
    expect(results.map(r => r.target)).toEqual(['bluesky:1', 'linkedin:2', 'mastodon:3'])
    expect(maxInFlight).toBe(3)
  })
})
