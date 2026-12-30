import process from 'node:process'
import { describe, expect, test } from 'bun:test'
import { featureTest } from '@stacksjs/testing'
import {
  workspaceAccountErrors,
  workspaceAnalyticsText,
  workspaceBlogErrors,
  workspaceCleanupErrors,
  workspaceInboxErrors,
  workspaceNetworkAppErrors,
  workspaceQueueErrors,
  workspaceQueueValidation,
  workspaceSetupErrors,
  workspaceText,
  workspaceTrackedLinkErrors,
} from '../../app/Support/Localization/workspace'
import User from '../../storage/framework/defaults/app/Models/User'

async function actingUser() {
  const existing = await User.first()
  if (existing) return existing

  return await User.create({
    name: 'Validator Feature Test',
    email: `validator-feature-${Date.now()}@postline.test`,
    password: 'not-used-actingAs-bypasses-login',
  })
}

async function authedPost(path: string, body: Record<string, unknown>) {
  const user = await actingUser()
  const csrf = 'v'.repeat(64)
  return await featureTest()
    .actingAs(user)
    .withHeaders({ 'cookie': `X-CSRF-Token=${csrf}`, 'x-csrf-token': csrf })
    .post(path, body)
}

async function authedGet(path: string) {
  const user = await actingUser()
  return await featureTest().actingAs(user).get(path)
}

describe('HTTP action validation pipeline with custom validators', () => {
  test('returns Postline 422 JSON envelope with localized error across refactored domains', async () => {
    const cases: Array<{ path: string, method: 'GET' | 'POST', body?: Record<string, unknown>, error: string }> = [
      { path: '/api/postline/accounts/default', method: 'POST', body: { id: 0 }, error: workspaceAccountErrors.idRequired },
      { path: '/api/postline/network-apps/clear', method: 'POST', body: { provider: 'bluesky' }, error: workspaceNetworkAppErrors.unsupported },
      { path: '/api/postline/blog/delete', method: 'POST', body: { id: -2 }, error: workspaceBlogErrors.idRequired },
      { path: '/api/postline/queue/undo-delete', method: 'POST', body: { token: 'not-a-uuid' }, error: workspaceQueueErrors.recentRemoval },
      { path: '/api/postline/draft-feeds/state', method: 'POST', body: { uuid: '550e8400-e29b-41d4-a716-446655440000', active: 'true' }, error: workspaceQueueValidation.feedState },
      { path: '/api/postline/analytics/links/disable', method: 'POST', body: { code: 'too-short' }, error: workspaceTrackedLinkErrors.chooseLink },
      { path: '/api/postline/inbox/thread?conversation_id=0', method: 'GET', error: workspaceInboxErrors.missingConversation },
      { path: '/api/postline/analytics?days=14', method: 'GET', error: workspaceAnalyticsText.invalidRange },
      { path: '/api/postline/queue?calendar_from=2026-02-30&calendar_to=2026-03-05', method: 'GET', error: workspaceQueueErrors.calendarRange },
      { path: '/api/postline/setup/post-status?id=abc', method: 'GET', error: workspaceSetupErrors.invalidPostId },
      { path: '/api/postline/reddit/meta?identity_id=abc', method: 'GET', error: 'A valid Reddit account ID is required.' },
      { path: '/api/postline/purge/preview?scope=invalid', method: 'GET', error: 'Cleanup scope must be "tracked" or "all".' },
      { path: '/api/postline/purge/preview?providers=myspace', method: 'GET', error: workspaceText('workspace.cleanupErrors.unknownNetworks', { providers: 'myspace' }) },
      { path: '/api/postline/purge/preview?accounts=1,abc', method: 'GET', error: 'Account IDs must be positive integers.' },
      { path: '/api/postline/purge/preview?older_than_days=0', method: 'GET', error: workspaceCleanupErrors.ageLimit },
      { path: '/api/postline/purge', method: 'POST', body: { dry_run: 'maybe' }, error: 'A boolean value is required.' },
      { path: '/api/postline/inbox/read', method: 'POST', body: { conversation_id: -1 }, error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/listening/read', method: 'POST', body: { monitor_id: 'bad' }, error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/listening/scan', method: 'POST', body: { monitor_id: -2 }, error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/listening', method: 'POST', body: { id: 'abc' }, error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/campaigns/generate', method: 'POST', body: { campaign_id: 0 }, error: 'A valid positive ID is required.' },
      { path: '/api/postline/campaigns/post', method: 'POST', body: { campaign_id: 1, position: -1 }, error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/posting-slots', method: 'POST', body: { provider: 'blog', weekday: 7, minute: 30 }, error: workspaceQueueValidation.invalidSlot },
      { path: '/api/postline/posting-slots', method: 'POST', body: { provider: 'blog', weekday: 1, minute: 1440 }, error: workspaceQueueValidation.invalidSlot },
      { path: '/api/postline/timeline/preferences', method: 'POST', body: { include_read: 'maybe' }, error: 'A boolean value is required.' },
      { path: '/api/postline/queue/delete', method: 'POST', body: { ids: [] }, error: workspaceText('workspace.queueErrors.removalCount', { max: 50 }) },
      { path: '/api/postline/queue/delete', method: 'POST', body: { ids: [4, 4] }, error: workspaceText('workspace.queueErrors.removalCount', { max: 50 }) },
      { path: '/api/postline/queue/delete', method: 'POST', body: { id: 0 }, error: workspaceText('workspace.queueErrors.removalCount', { max: 50 }) },
      { path: '/api/postline/queue/delete', method: 'POST', body: { ids: [1], undo: 'maybe' }, error: 'A boolean value is required.' },
      { path: '/api/postline/recurring-posts', method: 'POST', body: { action: 'create', id: 0 }, error: workspaceQueueValidation.choosePost },
      { path: '/api/postline/recurring-posts', method: 'POST', body: { action: 'pause', uuid: 'not-a-uuid' }, error: workspaceQueueValidation.repeatMissing },
      { path: '/api/postline/recurring-posts', method: 'POST', body: { action: 'create', withoutImages: 'maybe' }, error: 'A boolean value is required.' },
      { path: '/api/postline/metrics/sync', method: 'POST', body: { include_x: 'maybe' }, error: 'A boolean value is required.' },
      { path: '/api/postline/activity?before=-1', method: 'GET', error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/activity?limit=0', method: 'GET', error: 'A valid positive ID is required.' },
      { path: '/api/postline/inbox?offset=-1', method: 'GET', error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/inbox?identity_id=abc', method: 'GET', error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/inbox/sync', method: 'POST', body: { twitter_identity_id: 0 }, error: workspaceInboxErrors.chooseXAccount },
      { path: '/api/postline/inbox/sync', method: 'POST', body: { conversation_id: -3 }, error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/inbox/sync', method: 'POST', body: { older: 'maybe' }, error: 'A boolean value is required.' },
      { path: '/api/postline/inbox/mentions?offset=-2', method: 'GET', error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/listening?monitor_id=abc', method: 'GET', error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/listening?offset=-1', method: 'GET', error: 'A valid non-negative integer is required.' },
      { path: '/api/postline/timeline/feed?blog=not-a-uuid', method: 'GET', error: 'A valid UUID is required.' },
      { path: '/api/postline/timeline/feed?unread=maybe', method: 'GET', error: 'A boolean value is required.' },
      { path: '/api/postline/timeline/feed?limit=0', method: 'GET', error: 'A valid positive ID is required.' },
      { path: '/api/postline/bluesky/timeline?limit=0', method: 'GET', error: 'A valid positive ID is required.' },
      { path: '/api/postline/bluesky/timeline?identity_id=-5', method: 'GET', error: 'A valid non-negative integer is required.' },
    ]

    for (const entry of cases) {
      const res = entry.method === 'GET'
        ? await authedGet(entry.path)
        : await authedPost(entry.path, entry.body ?? {})
      expect(res.status).toBe(422)
      const payload = await res.json() as { ok: boolean, error: string, code: string, errors: Record<string, string[]> }
      expect(payload.ok).toBe(false)
      expect(payload.code).toBe('validation_error')
      expect(payload.error).toBe(entry.error)
      expect(Object.keys(payload.errors).length).toBeGreaterThan(0)
    }
  })

  test('WorkspaceSaveAction skips omitted optional PATCH fields and normalizes supplied TimeZone and BooleanFlag', async () => {
    const invalidTz = await authedPost('/api/postline/settings/workspace', { timezone: 'Invalid/Zone' })
    expect(invalidTz.status).toBe(422)

    // Omitting timezone skips TimeZone validation cleanly (PATCH semantics)
    const partial = await authedPost('/api/postline/settings/workspace', { publishingPaused: '0' })
    expect(partial.status).toBe(200)
    const partialBody = await partial.json() as { ok: boolean, data: { publishingPaused: boolean } }
    expect(partialBody.ok).toBe(true)
    expect(partialBody.data.publishingPaused).toBe(false)

    // Trims surrounding whitespace on timezone via TimeZone.transform()
    const normalized = await authedPost('/api/postline/settings/workspace', { timezone: '  UTC  ' })
    expect(normalized.status).toBe(200)
    const normalizedBody = await normalized.json() as { ok: boolean, data: { timezone: string } }
    expect(normalizedBody.ok).toBe(true)
    expect(normalizedBody.data.timezone).toBe('UTC')
  })

  test('AlertReadAction accepts omitted id to mark all read and rejects invalid id as 422', async () => {
    const allRead = await authedPost('/api/postline/alerts/read', {})
    expect(allRead.status).toBe(200)

    const badId = await authedPost('/api/postline/alerts/read', { id: 'not-a-number' })
    expect(badId.status).toBe(422)
  })

  test('InboxReadAction and KeywordMentionReadAction accept 0 to mark all read and normalize TimelinePreferencesSaveAction include_read', async () => {
    const inboxAll = await authedPost('/api/postline/inbox/read', { conversation_id: 0 })
    expect(inboxAll.status).toBe(200)

    const mentionsAll = await authedPost('/api/postline/listening/read', { monitor_id: 0 })
    expect(mentionsAll.status).toBe(200)

    const prefs = await authedPost('/api/postline/timeline/preferences', { include_read: '0' })
    expect(prefs.status).toBe(200)
    const body = await prefs.json() as { ok: boolean, data: { preferences: { includeRead: boolean } } }
    expect(body.ok).toBe(true)
    expect(body.data.preferences.includeRead).toBe(false)

    for (const validPath of [
      '/api/postline/activity?before=0',
      '/api/postline/inbox?status=open&provider=&identity_id=&offset=0',
      '/api/postline/inbox/mentions?offset=0',
      '/api/postline/listening?monitor_id=0&offset=0',
      '/api/postline/timeline/feed?blog=&unread=1&limit=20',
      '/api/postline/bluesky/timeline?limit=10&identity_id=0',
    ]) {
      const okRes = await authedGet(validPath)
      expect(okRes.status).toBe(200)
    }
  })

  test('DesktopPermissionsAction stays 404 off the Mac agent and strictly validates action and pane', async () => {
    const previous = process.env.POSTLINE_DESKTOP_AGENT
    delete process.env.POSTLINE_DESKTOP_AGENT
    try {
      const hidden = await authedPost('/api/postline/desktop/permissions', { action: 'app-info' })
      expect(hidden.status).toBe(404)

      if (process.platform === 'darwin') {
        process.env.POSTLINE_DESKTOP_AGENT = '1'
        const info = await authedPost('/api/postline/desktop/permissions', { action: 'app-info' })
        expect(info.status).toBe(200)
        expect(info.headers.get('cache-control')).toBe('no-store')

        const badAction = await authedPost('/api/postline/desktop/permissions', { action: 'exec' })
        expect(badAction.status).toBe(400)

        const badPane = await authedPost('/api/postline/desktop/permissions', {
          action: 'open-settings',
          pane: 'javascript:alert(1)',
        })
        expect(badPane.status).toBe(422)
      }
    }
    finally {
      if (previous === undefined) delete process.env.POSTLINE_DESKTOP_AGENT
      else process.env.POSTLINE_DESKTOP_AGENT = previous
    }
  })
})
