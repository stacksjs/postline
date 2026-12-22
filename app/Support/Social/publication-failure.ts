import en from '../../../locales/en.json'
import es from '../../../locales/es.json'
import { providerLabel } from '../../../resources/functions/networks'
import { workspaceQueueErrors, workspaceText } from '../Localization/workspace'

export const STRANDED_REASON = 'Postline stopped while this was being sent. Check the network before retrying: it may have gone out.'
export const PUBLISHING_FAILED = 'Publishing failed.'

// Older records can contain either language. Resolve only Postline's exact
// messages so a provider's own failure detail stays intact.
const savedContentMessages = new Map<string, keyof typeof workspaceQueueErrors>()
for (const key of ['savedImageMissing', 'savedVideoUnreadable', 'savedVideoMissing', 'savedVideoTooLarge', 'replyMissing', 'replyAccount'] as const) {
  savedContentMessages.set(en.workspace.queueErrors[key], key)
  savedContentMessages.set(es.workspace.queueErrors[key], key)
}

const heldBackPatterns = [
  'Not sent: post {segment} of {total} in this thread failed here, so the rest were held back.',
  en.workspace.queueErrors.threadHeldBack,
  es.workspace.queueErrors.threadHeldBack,
].map(template => new RegExp('^' + RegExp.escape(template)
  .replace(RegExp.escape('{segment}'), '(?<segment>[1-9][0-9]*)')
  .replace(RegExp.escape('{total}'), '(?<total>[1-9][0-9]*)') + '$'))

const accountRecoveryKeys = ['accountDisconnected', 'accountChanged', 'accountReconnect', 'restoredTargetReconnect'] as const
type AccountRecoveryKey = typeof accountRecoveryKeys[number] | 'accountDisconnectedWithoutHandle' | 'accountChangedWithoutHandle'
const recoveryProviders = ['bluesky', 'mastodon', 'instagram', 'linkedin', 'threads', 'twitter', 'reddit', 'opentimes']
  .map(provider => RegExp.escape(providerLabel(provider))).join('|')

function accountRecoveryPattern(key: AccountRecoveryKey, template: string, providers = recoveryProviders) {
  return {
    key,
    pattern: new RegExp('^' + RegExp.escape(template)
      .replace(RegExp.escape('{provider}'), `(?<provider>${providers})`)
      .replace(RegExp.escape('{handle}'), '(?<handle>[^\r\n]+)')
      + '$'),
  }
}

const accountRecoveryPatterns = [
  ...accountRecoveryKeys.flatMap(key => [en, es].map(locale => accountRecoveryPattern(key, locale.workspace.networkErrors[key]))),
  accountRecoveryPattern('accountDisconnectedWithoutHandle', 'This {provider} account was disconnected. Reconnect it on the Accounts page to publish with it again.'),
  accountRecoveryPattern('accountChangedWithoutHandle', 'This {provider} account changed. Reconnect it on the Accounts page to publish with it again.'),
  accountRecoveryPattern('restoredTargetReconnect', 'Reconnect {handle} in Settings → Channels to send this restored post.'),
  accountRecoveryPattern('accountReconnect', '{provider} session for @{handle} expired — reconnect it on the Accounts page.', 'Bluesky'),
]

export function restoredTargetRecoveryText(handle: string): string {
  return workspaceText('workspace.networkErrors.restoredTargetReconnect', { handle })
}

export function publicationFailureText(reason: string | null): string | null {
  if (reason === STRANDED_REASON) return workspaceQueueErrors.interruptedPublication
  if (reason === PUBLISHING_FAILED) return workspaceQueueErrors.publishingFailed
  if (!reason) return null
  const key = savedContentMessages.get(reason)
  if (key) return workspaceQueueErrors[key]
  for (const pattern of heldBackPatterns) {
    const match = pattern.exec(reason)?.groups
    if (match) return workspaceText('workspace.queueErrors.threadHeldBack', { segment: match.segment, total: match.total })
  }
  for (const { key, pattern } of accountRecoveryPatterns) {
    const match = pattern.exec(reason)
    if (match?.[0] === reason)
      return workspaceText(`workspace.networkErrors.${key}`, match.groups)
  }
  return reason
}
