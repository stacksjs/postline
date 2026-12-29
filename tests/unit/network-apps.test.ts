import { describe, expect, test } from 'bun:test'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { defaultRedirectUrl, networkApps } from '../../app/Services/NetworkAppService'
import { workspaceBootstrap } from '../../app/Services/WorkspaceBootstrapService'

const database = db as any

describe('the owner\'s own app on each network', () => {
  test('nothing set up means nothing to connect with, and a redirect worked out from the app address', async () => {
    await networkApps.clear('linkedin')
    const before = { id: process.env.LINKEDIN_CLIENT_ID, redirect: process.env.LINKEDIN_REDIRECT_URL }
    delete process.env.LINKEDIN_CLIENT_ID
    delete process.env.LINKEDIN_REDIRECT_URL
    const credentials = await networkApps.credentials('linkedin')
    expect(credentials.source).toBe('none')
    expect(credentials.clientId).toBe('')
    expect(credentials.redirectUrl).toMatch(/\/api\/postline\/linkedin\/callback$/)
    if (before.id !== undefined) process.env.LINKEDIN_CLIENT_ID = before.id
    if (before.redirect !== undefined) process.env.LINKEDIN_REDIRECT_URL = before.redirect
  })

  test('saved in Settings, the secret is stored sealed and read back whole', async () => {
    await networkApps.save('threads', { clientId: '1234567890', clientSecret: 'shh-very-secret' })

    const stored = await database.selectFrom('network_apps').selectAll().where('provider', '=', 'threads').executeTakeFirstOrThrow()
    expect(stored.client_secret).not.toContain('shh-very-secret')
    expect(String(stored.client_secret)).toStartWith('enc:v1:')

    const credentials = await networkApps.credentials('threads')
    expect(credentials).toMatchObject({ clientId: '1234567890', clientSecret: 'shh-very-secret', source: 'settings' })
    await networkApps.clear('threads')
  })

  test('the summary never carries the secret', async () => {
    await networkApps.save('instagram', { clientId: 'app-id', clientSecret: 'app-secret' })
    const summary = (await networkApps.summary()).find(entry => entry.provider === 'instagram')!
    expect(summary).toMatchObject({ configured: true, source: 'settings', clientId: 'app-id', hasSecret: true })
    expect(JSON.stringify(summary)).not.toContain('app-secret')
    await networkApps.clear('instagram')
  })

  test('an unreadable app secret can be replaced without locking the workspace or enabling public consent', async () => {
    await networkApps.clear('twitter')
    await networkApps.clear('threads')
    try {
      const redirectUrl = 'https://callback.example.test/api/postline/twitter/callback'
      await networkApps.save('twitter', { clientId: 'confidential-id', clientSecret: 'original-secret', redirectUrl })
      await networkApps.save('threads', { clientId: 'threads-id', clientSecret: 'threads-secret' })
      const unreadable = 'enc:v1:unreadable-test-ciphertext'
      await database.updateTable('network_apps').set({ client_secret: unreadable }).where('provider', '=', 'twitter').execute()

      const before = await workspaceBootstrap()
      expect(before.networkApps.find(app => app.provider === 'twitter')).toMatchObject({
        clientId: 'confidential-id', configured: false, hasSecret: true, publicClient: false, secretUnreadable: true,
      })
      expect(before.providers.find(provider => provider.provider === 'twitter')).toMatchObject({ oauthConfigured: false })
      expect(before.providers.find(provider => provider.provider === 'threads')).toMatchObject({ oauthConfigured: true })
      expect(JSON.stringify(before)).not.toContain(unreadable)
      await expect(networkApps.credentials('twitter')).rejects.toThrow('could not read the saved client secret')
      await expect(networkApps.save('twitter', { clientId: 'confidential-id' })).rejects.toThrow('could not read the saved client secret')

      await networkApps.save('twitter', { clientId: 'confidential-id', clientSecret: 'replacement-secret' })
      const after = await workspaceBootstrap()
      expect(after.networkApps.find(app => app.provider === 'twitter')).toMatchObject({
        configured: true, hasSecret: true, publicClient: false, secretUnreadable: false, redirectUrl,
      })
      expect(after.providers.find(provider => provider.provider === 'twitter')).toMatchObject({ oauthConfigured: true })
      expect(await networkApps.credentials('twitter')).toMatchObject({ clientSecret: 'replacement-secret', publicClient: false })
      expect(JSON.stringify(after)).not.toContain('replacement-secret')
    }
    finally {
      await networkApps.clear('twitter')
      await networkApps.clear('threads')
    }
  })

  test('a blank secret keeps the stored one; a first save needs one', async () => {
    await networkApps.clear('twitter')
    await expect(networkApps.save('twitter', { clientId: 'abc' })).rejects.toThrow('Paste the client secret')
    await networkApps.save('twitter', { clientId: 'abc', clientSecret: 'first' })
    await networkApps.save('twitter', { clientId: 'abc-corrected', clientSecret: '' })
    expect(await networkApps.credentials('twitter')).toMatchObject({ clientId: 'abc-corrected', clientSecret: 'first' })
    await networkApps.clear('twitter')
  })

  test('X public clients are ready with only a client ID and can switch back to a confidential app', async () => {
    await networkApps.clear('twitter')
    try {
      const publicApp = await networkApps.save('twitter', { clientId: 'native-id', publicClient: true })
      expect(publicApp).toMatchObject({ configured: true, clientId: 'native-id', publicClient: true, hasSecret: false })
      expect(await networkApps.credentials('twitter')).toMatchObject({ clientId: 'native-id', clientSecret: '' })
      await networkApps.save('twitter', { clientId: 'native-id', engagementMetrics: true })
      await expect(networkApps.save('twitter', { clientId: 'web-id', publicClient: false })).rejects.toThrow('Paste the client secret')

      const confidential = await networkApps.save('twitter', { clientId: 'web-id', clientSecret: 'web-secret', publicClient: false })
      expect(confidential).toMatchObject({ configured: true, publicClient: false, hasSecret: true })
      const switched = await networkApps.save('twitter', { clientId: 'native-id', publicClient: true })
      expect(switched).toMatchObject({ configured: true, publicClient: true, hasSecret: false, engagementMetrics: true })
      expect(await networkApps.credentials('twitter')).toMatchObject({ clientId: 'native-id', clientSecret: '' })
      expect(await database.selectFrom('network_apps').select('client_secret').where('provider', '=', 'twitter').executeTakeFirstOrThrow())
        .toEqual({ client_secret: null })
    }
    finally {
      await networkApps.clear('twitter')
    }
  })

  test('hosted workspaces allow secret-free setup only for X', async () => {
    await expect(networkApps.save('threads', { clientId: 'native-id', publicClient: true })).rejects.toThrow('Public clients are supported for X')
    await expect(networkApps.save('linkedin', { clientId: 'native-id', publicClient: true })).rejects.toThrow('LinkedIn in the Mac app')
    await expect(networkApps.save('twitter', { clientId: 'native-id', clientSecret: 'secret', publicClient: true })).rejects.toThrow('omit the client secret')
  })

  test('Settings win over the environment, and clearing them lets the environment apply again', async () => {
    const before = { id: process.env.LINKEDIN_CLIENT_ID, secret: process.env.LINKEDIN_CLIENT_SECRET }
    process.env.LINKEDIN_CLIENT_ID = 'from-env'
    process.env.LINKEDIN_CLIENT_SECRET = 'env-secret'
    await networkApps.save('linkedin', { clientId: 'from-settings', clientSecret: 'settings-secret' })
    expect((await networkApps.credentials('linkedin')).clientId).toBe('from-settings')
    await networkApps.clear('linkedin')
    expect(await networkApps.credentials('linkedin')).toMatchObject({ clientId: 'from-env', source: 'environment' })
    process.env.LINKEDIN_CLIENT_ID = before.id ?? ''
    process.env.LINKEDIN_CLIENT_SECRET = before.secret ?? ''
  })

  test('nonsense is refused with a reason', async () => {
    await expect(networkApps.save('linkedin', { clientId: 'has spaces', clientSecret: 'x' })).rejects.toThrow('no spaces')
    await expect(networkApps.save('linkedin', { clientId: 'bad\x00id', clientSecret: 'x' })).rejects.toThrow('no spaces')
    await expect(networkApps.save('linkedin', { clientId: 'ok', clientSecret: 'bad\x07secret' })).rejects.toThrow('secret')
    await expect(networkApps.save('linkedin', { clientId: 'ok', clientSecret: 'x', redirectUrl: 'ftp://nope' })).rejects.toThrow('http:// or https://')
    await expect(networkApps.save('linkedin', { clientId: 'ok', clientSecret: 'x', redirectUrl: 'https://user:pass@example.com/cb' })).rejects.toThrow('http:// or https://')
    await expect(networkApps.save('linkedin', { clientId: 'ok', clientSecret: 'x', redirectUrl: 'https://example.com/cb#fragment' })).rejects.toThrow('http:// or https://')
    await expect(networkApps.save('linkedin', { clientId: 'ok', clientSecret: 'x', redirectUrl: 'https://[' })).rejects.toThrow('http:// or https://')
    await expect(networkApps.save('linkedin', { clientId: 'ok', clientSecret: 'x', redirectUrl: `https://example.com/${'a'.repeat(2050)}` })).rejects.toThrow('http:// or https://')
  })

  test('the redirect address follows the app address', () => {
    expect(defaultRedirectUrl('twitter', 'https://postline.example.org/')).toBe('https://postline.example.org/api/postline/twitter/callback')
  })
})
