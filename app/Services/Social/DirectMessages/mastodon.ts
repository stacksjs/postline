/**
 * Mastodon DM transport — direct-visibility statuses.
 *
 * Mastodon has no messaging system. A "DM" is an ordinary status with
 * `visibility: direct`, and the conversations API is a view over those. Two
 * consequences shape this file:
 *
 * 1. There is no endpoint that lists the messages in a conversation. The
 *    conversation only carries its *last* status, so the thread is
 *    reconstructed from that status's `/context` (ancestors + descendants).
 * 2. Delivery is by mention, not by conversation id. A reply that does not
 *    name the other participants in its body reaches nobody, so `sendMessage`
 *    rebuilds the mention prefix rather than trusting the caller to.
 */

import type { DmConversationCandidate, DmMessageCandidate, DmTransport } from '../../../Support/Social/direct-messages'
import { safeFetch } from '../../../Support/Http/safe-fetch'
import { UserFacingError } from '../../../Support/Http/user-error'
import { workspaceInboxErrors, workspaceText } from '../../../Support/Localization/workspace'
import { stripHtml } from '../../../Support/Social/text'
import { MastodonApiError } from '../Drivers/MastodonDriver'
import { mastodon } from '../MastodonService'

/** Mastodon's default status limit; instances may allow more, never less. */
const CHARACTER_LIMIT = 500

interface MastodonAccount {
  id: string
  acct?: string
  username?: string
  display_name?: string
  avatar?: string
}

interface MastodonStatus {
  id: string
  content?: string
  created_at?: string
  visibility?: string
  account?: MastodonAccount
}

interface MastodonConversation {
  id: string
  unread?: boolean
  accounts?: MastodonAccount[]
  last_status?: MastodonStatus | null
}

interface Identity {
  instance: string
  accessToken: string
  handle: string
}

type InboxScope = 'read:statuses' | 'write:statuses' | 'write:conversations'

async function request<T>(identity: Identity, path: string, scope: InboxScope, init?: { method: 'POST', body?: string }): Promise<T> {
  const url = new URL(path, identity.instance)
  if (url.protocol !== 'https:') throw new UserFacingError(workspaceInboxErrors.accountHttps)

  const options = {
    headers: {
      authorization: `Bearer ${identity.accessToken}`,
      accept: 'application/json',
      ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    redirect: 'error' as const,
    timeoutMs: 15_000,
    maxBytes: 2_000_000,
  }
  const response = init
    ? await safeFetch(url.href, { ...options, ...init })
    : await safeFetch(url.href, options)
  if (response.truncated) throw new UserFacingError(workspaceInboxErrors.mastodonChatTooManyBytes)

  const text = new TextDecoder().decode(response.bytes)
  let payload: any = {}
  try {
    payload = text ? JSON.parse(text) : {}
  }
  catch {}

  if (response.status === 403)
    throw new UserFacingError(workspaceText('workspace.inboxErrors.mastodonChatPermission', { scope }))
  if (response.status < 200 || response.status >= 300) {
    const message = payload?.error_description || payload?.error || workspaceText('workspace.inboxErrors.mastodonChatRequestFailed', { status: response.status })
    throw new MastodonApiError(message, response.status, text)
  }

  return payload as T
}

/**
 * `@user@host` → `user@host`; a bare `user` gains our own host.
 *
 * Mastodon writes local accounts as `user` and remote ones as `user@host`, so
 * comparing a status author against our own `@user@host` handle needs both
 * sides normalized first — otherwise every message we sent from our own
 * instance reads as incoming.
 */
export function canonicalAcct(value: string, instance: string): string {
  const acct = String(value || '').trim().replace(/^@/, '').toLowerCase()
  if (!acct) return ''
  return acct.includes('@') ? acct : `${acct}@${instance.replace(/^https?:\/\//, '')}`
}

function participantFrom(account: MastodonAccount, instance: string) {
  const acct = canonicalAcct(account.acct || account.username || '', instance)
  return {
    remoteId: String(account.id),
    handle: `@${acct}`,
    name: account.display_name || account.username || null,
    avatar: account.avatar || null,
  }
}

function messageFrom(status: MastodonStatus, conversationRemoteId: string, identity: Identity): DmMessageCandidate | null {
  if (!status?.id || !status.account) return null
  const acct = canonicalAcct(status.account.acct || status.account.username || '', identity.instance)
  const self = canonicalAcct(identity.handle, identity.instance)

  return {
    remoteId: String(status.id),
    conversationRemoteId,
    direction: acct === self ? 'outgoing' : 'incoming',
    authorRemoteId: String(status.account.id),
    authorHandle: `@${acct}`,
    authorName: status.account.display_name || status.account.username || null,
    body: stripHtml(String(status.content || '')),
    sentAt: status.created_at || new Date().toISOString(),
  }
}

export class MastodonDmTransport implements DmTransport {
  readonly provider = 'mastodon' as const
  readonly characterLimit = CHARACTER_LIMIT

  async listConversations(limit: number, identityId?: number | null): Promise<DmConversationCandidate[]> {
    const identity = await mastodon.dmIdentity(identityId)
    const conversations = await request<MastodonConversation[]>(identity, `/api/v1/conversations?limit=${Math.min(Math.max(limit, 1), 40)}`, 'read:statuses')
    const self = canonicalAcct(identity.handle, identity.instance)

    return (conversations || []).flatMap((conversation) => {
      if (!conversation.id) return []
      const last = conversation.last_status
      const lastAcct = last?.account ? canonicalAcct(last.account.acct || last.account.username || '', identity.instance) : ''

      return [{
        remoteId: String(conversation.id),
        // Mastodon already excludes us from `accounts`, but a self-conversation
        // (a note to yourself) lists us, so filter anyway.
        participants: (conversation.accounts || [])
          .filter(account => canonicalAcct(account.acct || account.username || '', identity.instance) !== self)
          .map(account => participantFrom(account, identity.instance)),
        unreadCount: conversation.unread ? 1 : 0,
        lastMessageRemoteId: last?.id || null,
        lastMessageAt: last?.created_at || null,
        lastMessageText: last?.content ? stripHtml(last.content) : null,
        lastMessageOutgoing: Boolean(lastAcct && lastAcct === self),
      }]
    })
  }

  async listMessages(conversationRemoteId: string, limit: number, identityId?: number | null): Promise<DmMessageCandidate[]> {
    const identity = await mastodon.dmIdentity(identityId)
    const conversation = await this.findConversation(identity, conversationRemoteId)
    const last = conversation.last_status
    if (!last?.id) return []

    const context = await request<{ ancestors?: MastodonStatus[], descendants?: MastodonStatus[] }>(identity, `/api/v1/statuses/${encodeURIComponent(last.id)}/context`, 'read:statuses')
    const thread = [...(context.ancestors || []), last, ...(context.descendants || [])]

    return thread
      // `/context` returns the whole reply tree; a thread that started public
      // and turned direct would otherwise leak its public half into the inbox.
      .filter(status => (status.visibility || 'direct') === 'direct')
      .flatMap(status => messageFrom(status, conversationRemoteId, identity) || [])
      .slice(-Math.max(limit, 1))
  }

  async sendMessage(conversationRemoteId: string, body: string, identityId?: number | null): Promise<DmMessageCandidate> {
    const identity = await mastodon.dmIdentity(identityId)
    const conversation = await this.findConversation(identity, conversationRemoteId)
    const self = canonicalAcct(identity.handle, identity.instance)
    const mentions = (conversation.accounts || [])
      .map(account => canonicalAcct(account.acct || account.username || '', identity.instance))
      .filter(acct => acct && acct !== self)
      .map(acct => `@${acct}`)

    // Without the mentions the status is delivered to nobody, and without
    // `in_reply_to_id` it starts a second conversation next to this one.
    const status = mentions.length ? `${[...new Set(mentions)].join(' ')} ${body}` : body
    const sent = await request<MastodonStatus>(identity, '/api/v1/statuses', 'write:statuses', {
      method: 'POST',
      body: JSON.stringify({
        status,
        in_reply_to_id: conversation.last_status?.id,
        visibility: 'direct',
      }),
    })

    const candidate = messageFrom(sent, conversationRemoteId, identity)
    if (!candidate) throw new UserFacingError(workspaceInboxErrors.mastodonChatNoStatus)

    return { ...candidate, direction: 'outgoing' }
  }

  async markRead(conversationRemoteId: string, identityId?: number | null): Promise<void> {
    const identity = await mastodon.dmIdentity(identityId)
    await request(identity, `/api/v1/conversations/${encodeURIComponent(conversationRemoteId)}/read`, 'write:conversations', { method: 'POST' })
  }

  /**
   * Mastodon exposes no "get one conversation" route, so the only way to reach
   * a conversation's participants and last status is to page the list and pick
   * it out. The list is capped at 40 by the API, which is also the sync depth.
   */
  private async findConversation(identity: Identity, conversationRemoteId: string): Promise<MastodonConversation> {
    const conversations = await request<MastodonConversation[]>(identity, '/api/v1/conversations?limit=40', 'read:statuses')
    const found = (conversations || []).find(conversation => String(conversation.id) === conversationRemoteId)
    if (!found) throw new UserFacingError(workspaceInboxErrors.mastodonChatMissing)

    return found
  }
}
