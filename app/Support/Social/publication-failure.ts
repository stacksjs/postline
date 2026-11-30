import { workspaceQueueErrors } from '../Localization/workspace'

export const STRANDED_REASON = 'Postline stopped while this was being sent. Check the network before retrying: it may have gone out.'
export const PUBLISHING_FAILED = 'Publishing failed.'

/** These two values were stored before translations. Resolve them when presenting the ledger. */
export function publicationFailureText(reason: string | null): string | null {
  if (reason === STRANDED_REASON) return workspaceQueueErrors.interruptedPublication
  if (reason === PUBLISHING_FAILED) return workspaceQueueErrors.publishingFailed
  return reason || null
}
