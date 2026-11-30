/**
 * Postline's direct-message contract.
 *
 * DMs are deliberately modelled apart from the publishing surface in
 * `types.ts`. Publishing is one-way and fan-out — one body, many networks.
 * A DM is a two-way thread against a single network, so the useful unit is a
 * conversation, not a post, and there is nothing to crosspost.
 *
 * `DmTransport` wraps the conversation APIs for Bluesky and Mastodon. X uses
 * an account-wide event stream, with one page per paid refresh. Both paths
 * produce the same local conversation and message records.
 */

import { workspaceInboxErrors } from '../Localization/workspace'

/** Networks Postline can currently read and answer DMs on. */
export const DM_PROVIDERS = ['bluesky', 'mastodon', 'twitter'] as const

export type DmProvider = typeof DM_PROVIDERS[number]

/**
 * Why the remaining connected networks are not in `DM_PROVIDERS`.
 *
 * Surfaced verbatim in the inbox so a missing network reads as a known
 * limitation with a cause, rather than as something Postline forgot.
 */
export const DM_UNAVAILABLE = workspaceInboxErrors.unavailable

export function isDmProvider(value: unknown): value is DmProvider {
  return DM_PROVIDERS.includes(String(value) as DmProvider)
}

/** The other side of a conversation. Postline itself is never listed. */
export interface DmParticipant {
  /** Provider-side id — a DID, numeric user id, or account id. */
  remoteId: string
  handle: string
  name?: string | null
  avatar?: string | null
}

/** One conversation as the network reports it, before it is persisted. */
export interface DmConversationCandidate {
  remoteId: string
  participants: DmParticipant[]
  /** Provider-reported unread count; Postline keeps its own when absent. */
  unreadCount: number
  /** Provider ID of the message represented by the conversation preview. */
  lastMessageRemoteId?: string | null
  lastMessageAt?: string | null
  lastMessageText?: string | null
  /** Whether the most recent message was sent by us. */
  lastMessageOutgoing?: boolean
}

/** One message inside a conversation, before it is persisted. */
export interface DmMessageCandidate {
  remoteId: string
  conversationRemoteId: string
  direction: 'incoming' | 'outgoing'
  authorRemoteId: string
  authorHandle: string
  authorName?: string | null
  body: string
  attachmentOnly?: boolean
  /** ISO-8601. Normalized to a SQLite timestamp on the way into the database. */
  sentAt: string
}

/**
 * The narrow surface `DirectMessageService` needs from a network.
 *
 * Each implementation owns its own credential lookup and token refresh, for
 * the same reason `ProviderPurgeAdapter` does: the service that already knows
 * how to keep a session alive should be the one doing it.
 */
export interface DmTransport {
  provider: Exclude<DmProvider, 'twitter'>
  /** Longest body the network accepts in a single message. */
  characterLimit: number
  /**
   * Conversations, most recently active first. Every call takes the account to
   * act as (#136); without one, the network's default account.
   */
  listConversations: (limit: number, identityId?: number | null) => Promise<DmConversationCandidate[]>
  /** Messages in one conversation, oldest first. */
  listMessages: (conversationRemoteId: string, limit: number, identityId?: number | null) => Promise<DmMessageCandidate[]>
  /** Send a reply into an existing conversation and return what was created. */
  sendMessage: (conversationRemoteId: string, body: string, identityId?: number | null) => Promise<DmMessageCandidate>
  /**
   * Clear the unread flag on the network too, so reading a thread in Postline
   * does not leave it bold in the official client. Optional — X has no such
   * endpoint.
   */
  markRead?: (conversationRemoteId: string, identityId?: number | null) => Promise<void>
}
