/**
 * An inbox per account (#136): two connected Bluesky accounts each get their
 * own conversations, even with the same person, and a reply goes out from the
 * account the conversation belongs to.
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { directMessages } from '../../app/Services/DirectMessageService'
import { getDmTransport } from '../../app/Services/Social/DirectMessages'
import { BlueskyDmTransport } from '../../app/Services/Social/DirectMessages/bluesky'
import { MastodonDmTransport } from '../../app/Services/Social/DirectMessages/mastodon'
import { upsertIdentityRow } from '../../app/Services/Social/identities'
import * as safeRequest from '../../app/Support/Http/safe-fetch'
import { workspaceLocale } from '../../app/Support/Localization/workspace'
import * as blueskyServers from '../../app/Support/Social/bluesky-server'

const database = db as any
const transport = getDmTransport('bluesky') as any
const original = { listConversations: transport.listConversations, listMessages: transport.listMessages, sendMessage: transport.sendMessage }

afterEach(async () => {
  Object.assign(transport, original)
  await database.deleteFrom('dm_messages').execute()
  await database.deleteFrom('dm_conversations').where('provider', '=', 'bluesky').execute()
  await database.deleteFrom('social_identities').where('provider', 'in', ['bluesky', 'threads']).execute()
})

async function connect(handle: string, did = `did:plc:${handle}`): Promise<number> {
  return Number((await upsertIdentityRow<any>('bluesky', { externalId: did, handle }, {
    handle, external_id: did, auth_status: 'connected', access_token: `a-${handle}`, refresh_token: `r-${handle}`,
  })).id)
}

describe('an inbox per account', () => {
  test('each account syncs its own conversations, and a reply uses the conversation\'s account', async () => {
    const work = await connect('work.bsky.social')
    const personal = await connect('me.bsky.social')
    const asked: Array<number | null | undefined> = []
    transport.listConversations = async (_limit: number, identityId?: number | null) => {
      asked.push(identityId)
      // The same conversation id on both accounts: the two talk to each other.
      return [{ remoteId: 'convo-shared', participants: [{ remoteId: 'did:plc:friend', handle: identityId === work ? 'me.bsky.social' : 'work.bsky.social' }], unreadCount: 1, lastMessageAt: new Date().toISOString(), lastMessageText: 'hello' }]
    }
    transport.listMessages = async () => []
    const sentAs: Array<number | null | undefined> = []
    transport.sendMessage = async (_remote: string, body: string, identityId?: number | null) => {
      sentAs.push(identityId)
      return { remoteId: `sent-${Date.now()}`, conversationRemoteId: 'convo-shared', direction: 'outgoing', authorRemoteId: 'did:plc:me', authorHandle: 'me.bsky.social', body, sentAt: new Date().toISOString() }
    }

    await directMessages.sync({ provider: 'bluesky' })
    expect(asked.sort()).toEqual([work, personal].sort())

    const forWork = await directMessages.list({ provider: 'bluesky', identityId: work })
    const forPersonal = await directMessages.list({ provider: 'bluesky', identityId: personal })
    expect(forWork.conversations).toHaveLength(1)
    expect(forPersonal.conversations).toHaveLength(1)
    expect(forWork.conversations[0]!.id).not.toBe(forPersonal.conversations[0]!.id)
    expect(forWork.providers.accounts.map((account: { id: number }) => account.id).sort()).toEqual([work, personal].sort())

    await directMessages.reply(forPersonal.conversations[0]!.id, 'from my own account')
    expect(sentAs).toEqual([personal])
  })

  test('explains only the connected networks it cannot read', async () => {
    // A network you never connected is not "connected for publishing" (#173).
    expect((await directMessages.providers()).unavailable.map(entry => entry.provider)).not.toContain('threads')
    await upsertIdentityRow<any>('threads', { externalId: 'threads-1', handle: 'me' }, {
      handle: 'me', external_id: 'threads-1', auth_status: 'connected', access_token: 'token',
    })
    expect((await directMessages.providers()).unavailable.map(entry => entry.provider)).toEqual(['threads'])
  })
})

test('Bluesky DMs send the session only to the selected account server', async () => {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const identityId = await connect('private.example.org', did)
  const server = 'https://pds.example.org'
  const resolve = spyOn(blueskyServers, 'resolveBlueskyServer').mockResolvedValue(server)
  const request = spyOn(safeRequest, 'safeFetch')
  const rawFetch = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'))
  const inbox = new BlueskyDmTransport()

  try {
    request.mockImplementation(async (url) => ({
      url: new URL(url),
      status: 200,
      contentType: 'application/json',
      truncated: false,
      bytes: new TextEncoder().encode('{"convos":[]}'),
    }))

    await expect(inbox.listConversations(10, identityId)).resolves.toEqual([])
    await inbox.markRead('example-conversation', identityId)
    expect(resolve.mock.calls).toEqual([[did], [did]])
    const headers = expect.objectContaining({
      authorization: 'Bearer a-private.example.org',
      'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat',
    })
    expect(request).toHaveBeenNthCalledWith(1, server + '/xrpc/chat.bsky.convo.listConvos?limit=10', expect.objectContaining({
      headers, redirect: 'error',
    }))
    expect(request).toHaveBeenNthCalledWith(2, server + '/xrpc/chat.bsky.convo.updateRead', expect.objectContaining({
      headers, redirect: 'error', method: 'POST', body: '{"convoId":"example-conversation"}',
    }))

    const unavailable = new Error('Server lookup unavailable')
    resolve.mockRejectedValue(unavailable)
    await expect(inbox.listConversations(10, identityId)).rejects.toBe(unavailable)
    expect(request).toHaveBeenCalledTimes(2)
    expect(rawFetch).not.toHaveBeenCalled()
  }
  finally {
    rawFetch.mockRestore()
    request.mockRestore()
    resolve.mockRestore()
  }
})


test('an accepted Bluesky reply is saved from its receipt without fetching the conversation again', async () => {
  const handle = 'reply.bsky.social'
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const identityId = await connect(handle, did)
  transport.listConversations = async () => [{
    remoteId: 'reply-conversation',
    participants: [{ remoteId: 'did:plc:friend', handle: 'friend.bsky.social' }],
    unreadCount: 0,
  }]
  transport.listMessages = async () => []
  await directMessages.sync({ provider: 'bluesky' })
  const { conversations } = await directMessages.list({ provider: 'bluesky', identityId })
  const conversationId = conversations[0]!.id
  const server = 'https://pds.example.org'
  const resolve = spyOn(blueskyServers, 'resolveBlueskyServer').mockResolvedValue(server)
  const request = spyOn(safeRequest, 'safeFetch')
  const sentAt = '2026-11-30T12:00:00.000Z'

  try {
    request.mockImplementation(async (url) => {
      if (!url.endsWith('/xrpc/chat.bsky.convo.sendMessage'))
        throw new Error('Unexpected request after sending a message')

      return {
        url: new URL(url), status: 200, contentType: 'application/json', truncated: false,
        bytes: new TextEncoder().encode(JSON.stringify({ id: 'confirmed-reply', rev: 'receipt-revision', text: 'Delivered', sender: { did }, sentAt })),
      }
    })

    await expect(directMessages.reply(conversationId, 'Delivered')).resolves.toMatchObject({
      remoteId: 'confirmed-reply', authorHandle: handle, body: 'Delivered', direction: 'outgoing',
    })
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(server + '/xrpc/chat.bsky.convo.sendMessage', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ convoId: 'reply-conversation', message: { text: 'Delivered' } }),
    }))

    const guidance = workspaceLocale === 'es'
      ? 'Comprueba la conversación en Bluesky antes de volver a enviarlo.'
      : 'Check the conversation in Bluesky before sending it again.'
    for (const [receipt, truncated] of [['{}', false], ['invalid-json', false], ['{', true]] as const) {
      request.mockResolvedValueOnce({
        url: new URL(server), status: 200, contentType: 'application/json', truncated,
        bytes: new TextEncoder().encode(receipt),
      })
      await expect(directMessages.reply(conversationId, 'Unconfirmed')).rejects.toThrow(guidance)
    }
    expect(request).toHaveBeenCalledTimes(4)
    const { messages } = await directMessages.thread(conversationId, { markRead: false })
    expect(messages).toHaveLength(1)
    expect(messages[0]?.remoteId).toBe('confirmed-reply')
  }
  finally {
    request.mockRestore()
    resolve.mockRestore()
  }
})

test('Mastodon Inbox reads and writes through the selected account’s guarded connection', async () => {
  const server = 'https://mastodon.example.org'
  const handle = '@inbox@mastodon.example.org'
  const identity = await upsertIdentityRow('mastodon', { handle }, {
    handle, external_id: server, auth_status: 'connected', access_token: 'inbox-token-fixture',
  })
  const request = spyOn(safeRequest, 'safeFetch')
  const rawFetch = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'))
  const inbox = new MastodonDmTransport()
  const encode = new TextEncoder()
  const conversation = {
    id: 'chat-1',
    accounts: [{ id: 'other', username: 'other' }],
    last_status: { id: 'parent-status', visibility: 'direct' },
  }

  try {
    request.mockImplementation(async (url) => ({
      url: new URL(url), status: 200, contentType: 'application/json', truncated: false,
      bytes: encode.encode(JSON.stringify(url.endsWith('/statuses')
        ? { id: 'sent', account: { id: 'inbox', username: 'inbox' } }
        : [conversation])),
    }))

    await expect(inbox.listConversations(10, identity.id)).resolves.toMatchObject([{ remoteId: 'chat-1' }])
    await expect(inbox.sendMessage('chat-1', 'Hello', identity.id)).resolves.toMatchObject({ remoteId: 'sent', direction: 'outgoing' })
    await inbox.markRead('chat-1', identity.id)
    expect(request).toHaveBeenCalledTimes(4)
    for (const [, options] of request.mock.calls) {
      expect(options).toMatchObject({ redirect: 'error', maxBytes: 2_000_000, headers: { authorization: 'Bearer inbox-token-fixture' } })
    }
    expect(request).toHaveBeenNthCalledWith(3, server + '/api/v1/statuses', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ status: '@other@mastodon.example.org Hello', in_reply_to_id: 'parent-status', visibility: 'direct' }),
    }))
    expect(request).toHaveBeenNthCalledWith(4, server + '/api/v1/conversations/chat-1/read', expect.objectContaining({ method: 'POST' }))
    expect(request.mock.calls[3]?.[1].body).toBeUndefined()
    expect(rawFetch).not.toHaveBeenCalled()

    request.mockResolvedValue({
      url: new URL(server), status: 403, contentType: 'application/json', truncated: false, bytes: encode.encode('{}'),
    })
    await expect(inbox.markRead('chat-1', identity.id)).rejects.toThrow(workspaceLocale === 'es'
      ? 'Comprueba que el token de Mastodon tenga el permiso write:conversations'
      : 'Check that your Mastodon token allows write:conversations')

    // A plain-HTTP server is no usable instance at all (Stacks normalizeInstance
    // refuses http:// since 0.75.814), so the owner is sent to reconnect before
    // any request goes out.
    await db.updateTable('social_identities').set({ external_id: 'http://mastodon.example.org' }).where('id', '=', identity.id).execute()
    await expect(inbox.listConversations(10, identity.id)).rejects.toThrow(workspaceLocale === 'es'
      ? 'Vuelve a conectar Mastodon en Configuración > Canales para guardar la dirección de tu servidor.'
      : 'Reconnect Mastodon under Settings, Channels to save your server address.')
    expect(request).toHaveBeenCalledTimes(5)
    expect(rawFetch).not.toHaveBeenCalled()
  }
  finally {
    rawFetch.mockRestore()
    request.mockRestore()
    await db.deleteFrom('social_identities').where('id', '=', identity.id).execute()
  }
})
