/**
 * Say what went wrong on a network, and what to do about it.
 *
 * A failed publish used to store whatever the driver threw: a response body,
 * not an explanation. The failure is classified by `@stacksjs/socials`
 * (`classifySocialError`, which reads the status and the network's own
 * words); turning the kind into a sentence that says what to do is Postline's,
 * because it knows where its settings live.
 *
 * The kind also decides whether the account is treated as signed out. Only
 * `expired` does: a 403 is usually one refused post (a duplicate, a missing
 * permission), and treating it as signed out disconnected accounts that were
 * working.
 */
import type { SocialErrorKind } from '@stacksjs/socials'
import { classifySocialError, networkReason } from '@stacksjs/socials'
import { UnsafeUrlError } from '../Http/safe-fetch'
import { UserFacingError } from '../Http/user-error'
import { workspaceNetworkErrors as copy, workspaceText } from '../Localization/workspace'

export { networkReason }

export type NetworkErrorKind = SocialErrorKind

export interface NetworkErrorExplanation {
  kind: NetworkErrorKind
  /** What happened and what to do, ready to show. */
  message: string
}

const NAMES: Record<string, string> = {
  bluesky: 'Bluesky',
  twitter: 'X',
  mastodon: 'Mastodon',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  threads: 'Threads',
  reddit: 'Reddit',
  opentimes: 'The Open Times',
}

/** What Postline was doing when the network said no, so the message names it. */
export type NetworkAction = 'post' | 'delete' | 'read' | 'search' | 'metrics' | 'comment' | 'connect'

/**
 * A message thrown by Postline's own code reads well as it is; a network's
 * raw answer (a JSON or HTML body, a stack) does not, and is never shown (#134).
 */
function readable(message: string): boolean {
  return Boolean(message) && message.length <= 300 && !/[{}<>]|\n\s+at /.test(message)
}

function searchFailure(provider: string, name: string, kind: NetworkErrorKind, status?: number): string {
  const values = { provider: name, status }
  switch (kind) {
    case 'expired':
      if (provider !== 'bluesky') return workspaceText('workspace.listeningErrors.searchExpired', values)
      break
    case 'permission':
      if (provider !== 'bluesky') return workspaceText('workspace.listeningErrors.searchPermission', values)
      break
    case 'rate-limited':
      return workspaceText('workspace.listeningErrors.searchRateLimited', values)
    case 'temporary':
      return workspaceText('workspace.listeningErrors.searchTemporary', values)
  }
  return workspaceText(status ? 'workspace.listeningErrors.searchStatus' : 'workspace.listeningErrors.searchFailed', values)
}

export function explainNetworkError(provider: string, error: unknown, action: NetworkAction = 'post'): NetworkErrorExplanation {
  const name = provider === 'blog' ? copy.blog : NAMES[provider] || provider
  const { kind, status, reason } = classifySocialError(error)
  if (error instanceof UserFacingError)
    return { kind, message: error.message }
  if (action === 'search')
    return { kind, message: searchFailure(provider, name, kind, status) }

  const { thing, verb } = copy.actions[action]
  const own = String((error as { message?: unknown } | null)?.message ?? error ?? '')
  const detail = reason && readable(reason)
    ? workspaceText('workspace.networkErrors.detail', { provider: name, reason })
    : ''
  const values = { provider: name, thing, verb, detail, status: status ? ` (${status})` : '' }

  if (!status && kind === 'unknown' && readable(own))
    return { kind, message: own }

  switch (kind) {
    case 'expired':
      if (action === 'connect') {
        if (provider === 'bluesky')
          return { kind, message: workspaceText('workspace.networkErrors.blueskyCredentialsInvalid') }
        if (provider === 'mastodon')
          return { kind, message: workspaceText('workspace.networkErrors.mastodonTokenInvalid') }
        if (provider === 'opentimes')
          return { kind, message: workspaceText('workspace.networkErrors.openTimesTokenRejected') }
        return { kind, message: workspaceText('workspace.networkErrors.connectCredentialsRejected', values) }
      }
      return { kind, message: workspaceText('workspace.networkErrors.expired', values) }
    case 'permission':
      return { kind, message: workspaceText('workspace.networkErrors.permission', values) }
    case 'rate-limited': {
      const retry = action === 'post' ? copy.retryLater : copy.tryAgain
      return { kind, message: workspaceText('workspace.networkErrors.rateLimited', { ...values, retry }) }
    }
    case 'duplicate':
      if (action === 'post') return { kind, message: workspaceText('workspace.networkErrors.duplicate', values) }
      break
    case 'media':
      if (action === 'post') return { kind, message: workspaceText('workspace.networkErrors.media', values) }
      break
    case 'content':
      if (action === 'post') return { kind, message: workspaceText('workspace.networkErrors.rejectedPost', values) }
      if (action === 'comment') return { kind, message: workspaceText('workspace.networkErrors.rejectedComment', values) }
      break
    case 'temporary': {
      const retry = action === 'post' ? copy.retrySoon : copy.tryAgain
      const key = status ? 'temporary' : action === 'post' ? 'unreachablePost' : 'unreachable'
      return { kind, message: workspaceText(`workspace.networkErrors.${key}`, { provider: name, status, retry }) }
    }
  }
  return { kind, message: workspaceText('workspace.networkErrors.failed', values) }
}

export function describeNetworkError(provider: string, error: unknown, action: NetworkAction = 'post'): string {
  return explainNetworkError(provider, error, action).message
}

/**
 * Convert a driver or transport error raised while connecting a channel into
 * a `UserFacingError`, so actions and OAuth callbacks return an actionable
 * failure instead of withholding typed API errors as a generic 500.
 *
 * Internal bugs and database faults (`status === 0 && kind === 'unknown'`)
 * pass through unchanged so `actionFailure` still logs and withholds them.
 */
export function connectionError(provider: string, error: unknown): unknown {
  if (error instanceof UserFacingError || error instanceof UnsafeUrlError)
    return error
  const { kind, status } = classifySocialError(error)
  if (status > 0 || kind !== 'unknown')
    return new UserFacingError(explainNetworkError(provider, error, 'connect').message)
  return error
}
