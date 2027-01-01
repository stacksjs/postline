import type { ChannelGroup } from '../../app/Support/Social/channel-compatibility'
import type { AccountStatus, ProviderStatus } from './social-client'
import { channelGroupFor, isLongformProvider } from '../../app/Support/Social/channel-compatibility'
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
    const byKey = new Map(connected.map(target => [target.key, target]))
    const valid = selected.filter(key => byKey.has(key))
    if (!valid.length) return []
    const activeGroup = channelGroupFor(byKey.get(valid[0]!)!.provider)
    return valid.filter(key => channelGroupFor(byKey.get(key)!.provider) === activeGroup)
  }
  const hasSocial = connected.some(target => !isLongformProvider(target.provider))
  const pool = hasSocial
    ? connected.filter(target => !isLongformProvider(target.provider))
    : connected.filter(target => isLongformProvider(target.provider))
  return pool.filter(target => !target.multi || target.account?.isDefault).map(target => target.key)
}

/**
 * Toggle one Composer channel chip while keeping long-form (`blog` /
 * `opentimes`) and social networks mutually exclusive. Selecting a channel
 * from the opposite group switches cleanly to that group and reports the
 * transition so Composer can notify the author.
 */
export function composerToggleTarget(
  connected: readonly ComposerTarget[],
  selected: readonly string[],
  key: string,
): { selected: string[], switchedTo: ChannelGroup | null } {
  if (selected.includes(key))
    return { selected: selected.filter(entry => entry !== key), switchedTo: null }
  const target = connected.find(entry => entry.key === key)
  if (!target?.canPublish) return { selected: [...selected], switchedTo: null }
  const nextGroup = channelGroupFor(target.provider)
  const byKey = new Map(connected.map(entry => [entry.key, entry]))
  const hasIncompatible = selected.some((entry) => {
    const existing = byKey.get(entry)
    return existing ? channelGroupFor(existing.provider) !== nextGroup : false
  })
  if (hasIncompatible)
    return { selected: [key], switchedTo: nextGroup }
  return { selected: [...selected, key], switchedTo: null }
}

const normHandle = (h?: string | null) => (h || '').trim().replace(/^@/, '').toLowerCase()

/**
 * Select every connected account in the active channel group (`social` or
 * `longform`) while avoiding duplicate API + browser targets for the same X handle.
 */
export function composerSelectAllKeys(connected: readonly ComposerTarget[], selected: readonly string[] = []): string[] {
  const byKey = new Map(connected.map(entry => [entry.key, entry]))
  const activeTarget = selected.map(key => byKey.get(key)).find((entry): entry is ComposerTarget => Boolean(entry))
  const group: ChannelGroup = activeTarget
    ? channelGroupFor(activeTarget.provider)
    : connected.some(target => !isLongformProvider(target.provider)) ? 'social' : 'longform'
  const scoped = connected.filter(target => channelGroupFor(target.provider) === group)
  const apiX = new Set(scoped
    .filter(t => t.provider === 'twitter' && t.account?.transport !== 'browser')
    .map(t => normHandle(t.account?.handle))
    .filter(Boolean))
  return scoped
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
  return targets
    .filter(target => Boolean(target.canPublish))
    .map((target) => {
      const isSelected = selected.includes(target.key)
      const network = providerLabel(target.provider)
      const over = isSelected && overKeys.has(target.key)
      const handle = formatHandle(target.provider, target.account?.handle)
      const label = target.account?.transport === 'browser'
        ? messages.xBrowserAccount.replace('{handle}', () => handle)
        : target.multi ? handle : network
      return {
        key: target.key,
        icon: target.multi ? providerIcon(target.provider) : '',
        label,
        connected: true,
        selected: isSelected,
        over,
        title: over
          ? messages.overlongNetworkHint.replace('{network}', () => network)
          : target.multi ? targetLabel(target.provider, target.account?.handle) : '',
      }
    })
}
