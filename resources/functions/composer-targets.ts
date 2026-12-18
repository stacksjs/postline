import type { AccountStatus, ProviderStatus } from './social-client'
import { providerIcon, providerLabel } from './networks'
import { formatHandle, targetLabel } from './social-client'

export interface ComposerTarget extends ProviderStatus {
  key: string
  account: AccountStatus | null
  multi: boolean
}

/** Keep each connected account selectable, including two accounts on one network. */
export function composerTargets(providers: readonly ProviderStatus[]): ComposerTarget[] {
  return providers.flatMap<ComposerTarget>((status) => {
    const live = (status.accounts || []).filter(account => account.connected)
    if (live.length <= 1 && live[0]?.transport !== 'browser') {
      const account = live[0] ?? null
      return [{ ...status, key: account ? `${status.provider}:${account.id}` : status.provider, account, multi: false }]
    }
    return live.map(account => ({
      ...status,
      key: `${status.provider}:${account.id}`,
      canPublish: account.canPublish,
      handle: account.handle,
      account,
      multi: true,
    }))
  })
}

export function uniqueComposerNetworks<T extends { provider: string }>(targets: readonly T[]): T[] {
  return targets.filter((target, index) => targets.findIndex(other => other.provider === target.provider) === index)
}

export function composerSelection(connected: readonly ComposerTarget[], selected: readonly string[]): string[] {
  if (selected.length) {
    const keys = new Set(connected.map(target => target.key))
    return selected.filter(key => keys.has(key))
  }
  return connected.filter(target => !target.multi || target.account?.isDefault).map(target => target.key)
}

const normHandle = (h?: string | null) => (h || '').trim().replace(/^@/, '').toLowerCase()

/** Select every connected account while avoiding duplicate API + browser targets for the same X handle. */
export function composerSelectAllKeys(connected: readonly ComposerTarget[]): string[] {
  const apiX = new Set(connected
    .filter(t => t.provider === 'twitter' && t.account?.transport !== 'browser')
    .map(t => normHandle(t.account?.handle))
    .filter(Boolean))
  return connected
    .filter(t => t.provider !== 'twitter' || t.account?.transport !== 'browser' || !apiX.has(normHandle(t.account?.handle)))
    .map(t => t.key)
}

export function composerKeyForSpec(targets: readonly ComposerTarget[], spec: string): string | null {
  const exact = targets.find(target => target.key === spec)
  if (exact) return exact.key
  if (spec.includes(':')) return null
  const candidates = targets.filter(target => target.provider === spec && target.account?.transport !== 'browser')
  return (candidates.find(target => target.account?.isDefault) ?? candidates[0])?.key ?? null
}

interface ComposerTargetMessages {
  connectNetwork: string
  connectNetworkHint: string
  overlongNetworkHint: string
  xBrowserAccount: string
}

export function composerTargetRows(
  targets: readonly ComposerTarget[],
  selected: readonly string[],
  overTargets: readonly ComposerTarget[],
  messages: ComposerTargetMessages,
) {
  const overKeys = new Set(overTargets.map(target => target.key))
  const rows = targets.map((target) => {
    const connected = Boolean(target.canPublish)
    const isSelected = connected && selected.includes(target.key)
    const network = providerLabel(target.provider)
    const over = isSelected && overKeys.has(target.key)
    const handle = formatHandle(target.provider, target.account?.handle)
    const label = target.account?.transport === 'browser'
      ? messages.xBrowserAccount.replace('{handle}', () => handle)
      : target.multi ? handle : network
    return {
      key: target.key,
      icon: target.multi ? providerIcon(target.provider) : '',
      label: connected ? label : messages.connectNetwork.replace('{network}', () => label),
      connected,
      selected: isSelected,
      over,
      title: !connected
        ? messages.connectNetworkHint.replace('{network}', () => network)
        : over
          ? messages.overlongNetworkHint.replace('{network}', () => network)
          : target.multi ? targetLabel(target.provider, target.account?.handle) : '',
    }
  })
  return [...rows.filter(row => row.connected), ...rows.filter(row => !row.connected)]
}
