import en from '../../../locales/en.json'
import es from '../../../locales/es.json'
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
  return reason
}
