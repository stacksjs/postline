import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { db } from '@stacksjs/database'
import * as security from '@stacksjs/security'
import { alerts } from '../../app/Services/AlertService'
import { BlueskyService } from '../../app/Services/Social/BlueskyService'
import { findIdentityRow, revokeIdentityRow, upsertIdentityRow } from '../../app/Services/Social/identities'
import { workspaceFetchErrors, workspaceLocale } from '../../app/Support/Localization/workspace'
import * as blueskyServer from '../../app/Support/Social/bluesky-server'
import { BlueskyApiError, BlueskyDriver } from '../../app/Services/Social/Drivers/BlueskyDriver'
import { describeNetworkError } from '../../app/Support/Social/network-errors'

const apiError = (status: number, body = '') =>
  new BlueskyApiError(`Bluesky API failed (${status})`, status, body)

/** Bluesky failures go through the same explainer as every network (#134). */
describe('Bluesky errors', () => {
  test('each status reads as what happened and what to do', () => {
    expect(describeNetworkError('bluesky', apiError(429))).toMatch(/limiting how often/)
    expect(describeNetworkError('bluesky', apiError(401))).toMatch(/Connect the account again/)
    // A 403 is a refusal of this action, not a dead session.
    expect(describeNetworkError('bluesky', apiError(403))).toMatch(/did not allow this/)
    expect(describeNetworkError('bluesky', apiError(413))).toMatch(/would not take the image/)
    expect(describeNetworkError('bluesky', apiError(503))).toMatch(/having trouble/)
  })

  test('the network\'s own reason is quoted, never its raw body', () => {
    const message = describeNetworkError('bluesky', apiError(400, '{"error":"InvalidRequest","message":"Record too long"}'))
    expect(message).toContain('Record too long')
    expect(message).not.toContain('{')
  })

  test('an unreachable network and Postline\'s own sentences', () => {
    expect(describeNetworkError('bluesky', new TypeError('fetch failed'))).toBe('Postline could not reach Bluesky. It will try again shortly.')
    expect(describeNetworkError('bluesky', new Error('Write something before publishing.'))).toBe('Write something before publishing.')
  })
})


describe('renewing a Bluesky session', () => {
  const service = new BlueskyService()
  const handle = 'fixture.bsky.social'
  const did = 'did:plc:refresh-fixture'
  const expired = apiError(400, '{"error":"ExpiredToken"}')
  let identityId: number

  async function saveConnection(accessToken: string, refreshToken: string) {
    return await upsertIdentityRow('bluesky', { externalId: did }, {
      handle, external_id: did, auth_status: 'connected', access_token: accessToken, refresh_token: refreshToken,
    })
  }

  beforeEach(async () => {
    identityId = Number((await saveConnection('expired-access', 'saved-refresh')).id)
    spyOn(blueskyServer, 'resolveBlueskyServer').mockResolvedValue(blueskyServer.DEFAULT_BLUESKY_SERVER)
    spyOn(alerts, 'raise').mockResolvedValue(true)
  })

  afterEach(async () => {
    mock.restore()
    await db.deleteFrom('social_identities').where('id', '=', identityId).execute()
  })

  function read() {
    return service.withSession(async ({ accessToken }) => {
      if (accessToken === 'expired-access') throw expired
      return accessToken
    }, identityId)
  }

  test.each([503, 429, 400])('refresh status %i keeps the account connected and preserves the provider error', async (status) => {
    const unavailable = apiError(status, status === 400 ? '{"error":"InvalidRequest"}' : '')
    const refresh = spyOn(BlueskyDriver.prototype, 'refreshSession').mockRejectedValue(unavailable)
    await expect(read()).rejects.toBe(unavailable)
    expect(refresh).toHaveBeenCalledWith('saved-refresh')
    expect(await findIdentityRow('bluesky', identityId)).toMatchObject({
      auth_status: 'connected', access_token: 'expired-access', refresh_token: 'saved-refresh',
    })
    expect(alerts.raise).not.toHaveBeenCalled()
  })

  test('server discovery failure prevents the refresh request and leaves saved credentials intact', async () => {
    const unavailable = apiError(503)
    spyOn(blueskyServer, 'resolveBlueskyServer').mockRejectedValue(unavailable)
    const refresh = spyOn(BlueskyDriver.prototype, 'refreshSession')

    await expect(read()).rejects.toBe(unavailable)
    expect(blueskyServer.resolveBlueskyServer).toHaveBeenCalledWith(did)
    expect(refresh).not.toHaveBeenCalled()
    expect((await findIdentityRow('bluesky', identityId))?.auth_status).toBe('connected')
    expect(alerts.raise).not.toHaveBeenCalled()
  })

  test('connect sends credentials only after discovering the account server', async () => {
    const unavailable = apiError(503)
    const resolve = spyOn(blueskyServer, 'resolveBlueskyServer').mockRejectedValue(unavailable)
    const create = spyOn(BlueskyDriver.prototype, 'createSession').mockResolvedValue({
      did, handle, accessJwt: 'fresh-access', refreshJwt: 'fresh-refresh',
    })

    await expect(service.connect(handle, 'fixture-password')).rejects.toBe(unavailable)
    expect(resolve).toHaveBeenCalledWith(handle)
    expect(create).not.toHaveBeenCalled()

    // Supported Bluesky-hosted accounts can also sign in by email.
    await expect(service.connect('fixture@example.com', 'fixture-password')).resolves.toMatchObject({ id: identityId })
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith({ identifier: 'fixture@example.com', password: 'fixture-password' })
  })

  test('sign-in rejects a local-only account server before sending credentials', async () => {
    spyOn(blueskyServer, 'resolveBlueskyServer').mockResolvedValue('https://pds.example.internal')
    const request = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'))

    await expect(service.connect(handle, 'fixture-password')).rejects.toThrow(workspaceFetchErrors.publicAddress)
    expect(request).not.toHaveBeenCalled()
  })

  test('an account server lookup outage is retryable and preserves the existing session', async () => {
    spyOn(security, 'fetchPublicUrl').mockRejectedValue(new security.OutboundUrlError('Lookup unavailable', 'unresolvable'))
    await expect(service.connect(handle, 'fixture-password')).rejects.toMatchObject({
      code: 'bluesky_server_unavailable',
      status: 503,
    })
    expect(await findIdentityRow('bluesky', identityId)).toMatchObject({ auth_status: 'connected', access_token: 'expired-access' })
  })

  test('sign-in stays on the server selected for the account when the provider refuses it', async () => {
    const connectUrl = blueskyServer.DEFAULT_BLUESKY_SERVER + '/xrpc/com.atproto.server.createSession'
    const request = spyOn(security, 'fetchPublicUrl').mockImplementation(async (url) => {
      const status = url === connectUrl ? 401 : 404
      return Response.json({ error: 'AuthenticationRequired' }, { status })
    })

    await expect(service.connect(handle, 'fixture-password')).rejects.toMatchObject({ status: 401 })
    expect(request.mock.calls.map(([url]) => url)).toEqual([connectUrl])
    expect(request.mock.calls[0]?.[2]).toMatchObject({ maxRedirects: 0 })
  })

  test('a rejected refresh asks the owner to reconnect in the workspace language', async () => {
    spyOn(BlueskyDriver.prototype, 'refreshSession').mockRejectedValue(expired)
    await expect(read()).rejects.toThrow(workspaceLocale === 'es'
      ? 'Vuelve a conectar la cuenta @fixture.bsky.social de Bluesky en Configuración > Canales.'
      : 'Bluesky account @fixture.bsky.social needs reconnecting under Settings, Channels.')
    expect((await findIdentityRow('bluesky', identityId))?.auth_status).toBe('expired')
    expect(alerts.raise).toHaveBeenCalledTimes(1)
  })

  test('a rejected stale refresh uses a meanwhile reconnected account', async () => {
    spyOn(BlueskyDriver.prototype, 'refreshSession').mockImplementation(async () => {
      await saveConnection('current-access', 'current-refresh')
      throw expired
    })
    expect(await read()).toBe('current-access')
    expect((await findIdentityRow('bluesky', identityId))?.refresh_token).toBe('current-refresh')
    expect(alerts.raise).not.toHaveBeenCalled()
  })

  test('a timeline retry uses the reconnected account server', async () => {
    const firstServer = 'https://first.example.org'
    const newServer = 'https://current.example.org'
    let server = firstServer
    spyOn(blueskyServer, 'resolveBlueskyServer').mockImplementation(async () => server)
    spyOn(BlueskyDriver.prototype, 'refreshSession').mockImplementation(async () => {
      await saveConnection('current-access', 'current-refresh')
      server = newServer
      throw expired
    })

    const requests: Array<[string, string | null]> = []
    spyOn(security, 'fetchPublicUrl').mockImplementation(async (input, init) => {
      const url = new URL(input)
      requests.push([url.origin, new Headers(init?.headers).get('authorization')])
      if (requests.length === 1) return Response.json({ error: 'ExpiredToken' }, { status: 400 })
      return Response.json({ feed: [] })
    })

    await expect(service.syncTimeline(10, identityId)).resolves.toMatchObject({ saved: 0 })
    expect(requests).toEqual([
      [firstServer, 'Bearer expired-access'],
      [newServer, 'Bearer current-access'],
    ])
  })

  test('a renewal that finishes after disconnect does not revive the account', async () => {
    spyOn(BlueskyDriver.prototype, 'refreshSession').mockImplementation(async () => {
      await revokeIdentityRow('bluesky', identityId)
      return { did, handle, accessJwt: 'late-access', refreshJwt: 'late-refresh' }
    })
    await expect(read()).rejects.toThrow(workspaceLocale === 'es'
      ? 'La cuenta @fixture.bsky.social de Bluesky está desconectada. Vuelve a conectarla en Configuración > Canales.'
      : 'Bluesky account @fixture.bsky.social was disconnected. Reconnect it under Settings, Channels.')
    expect(await findIdentityRow('bluesky', identityId)).toMatchObject({
      auth_status: 'revoked', access_token: null, refresh_token: null,
    })
    expect(alerts.raise).not.toHaveBeenCalled()
  })

  test('session refresh preserves saved display_name when refreshSession omits it', async () => {
    await db.updateTable('social_identities').set({ display_name: 'Chris Breuer' }).where('id', '=', identityId).execute()
    spyOn(BlueskyDriver.prototype, 'refreshSession').mockResolvedValue({
      did, handle, accessJwt: 'fresh-access', refreshJwt: 'fresh-refresh',
    })
    expect(await read()).toBe('fresh-access')
    expect(await findIdentityRow('bluesky', identityId)).toMatchObject({
      display_name: 'Chris Breuer',
      access_token: 'fresh-access',
      refresh_token: 'fresh-refresh',
    })
  })
})
