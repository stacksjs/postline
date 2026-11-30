import en from '../../../locales/en.json'
import es from '../../../locales/es.json'
import { workspaceQueueErrors } from '../Localization/workspace'

export const STRANDED_REASON = 'Postline stopped while this was being sent. Check the network before retrying: it may have gone out.'
export const PUBLISHING_FAILED = 'Publishing failed.'

// Older records can contain either language. Resolve only Postline's exact
// messages so a provider's own failure detail stays intact.
const savedContentMessages = new Map<string, keyof typeof workspaceQueueErrors>()
for (const key of ['savedImageMissing', 'savedVideoUnreadable', 'savedVideoMissing', 'savedVideoTooLarge', 'replyMissing', 'replyAccount'] as const) {
  savedContentMessages.set(en.workspace.queueErrors[key], key)
  savedContentMessages.set(es.workspace.queueErrors[key], key)
}
export function publicationFailureText(reason: string | null): string | null {
  if (reason === STRANDED_REASON) return workspaceQueueErrors.interruptedPublication
  if (reason === PUBLISHING_FAILED) return workspaceQueueErrors.publishingFailed
  const key = reason ? savedContentMessages.get(reason) : undefined
  return key ? workspaceQueueErrors[key] : reason || null
}
