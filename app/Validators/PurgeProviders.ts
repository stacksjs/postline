import type { SocialProvider } from '../Support/Social/types'
import { defineValidator } from '@stacksjs/validation'
import { PURGEABLE_PROVIDERS } from '../Services/Social/PurgeService'
import { workspaceText } from '../Support/Localization/workspace'

const KNOWN_PURGE_PROVIDERS = new Set<string>([
  ...PURGEABLE_PROVIDERS,
  'instagram',
  'facebook',
  'tiktok',
  'blog',
])

const INVALID_PROVIDERS = Symbol('invalid-purge-providers')

function parseProviderList(value: unknown): string[] | undefined | typeof INVALID_PROVIDERS {
  if (value === undefined || value === null) return undefined
  let parts: unknown[]
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    parts = trimmed.split(',').map(part => part.trim()).filter(Boolean)
  }
  else if (Array.isArray(value)) {
    if (value.length === 0) return undefined
    parts = value
  }
  else {
    return INVALID_PROVIDERS
  }

  const out: string[] = []
  const seen = new Set<string>()
  for (const part of parts) {
    if (typeof part !== 'string') return INVALID_PROVIDERS
    const normalized = part.trim().toLowerCase()
    if (!normalized) continue
    if (!seen.has(normalized)) {
      seen.add(normalized)
      out.push(normalized)
    }
  }
  return out.length ? out : undefined
}

/**
 * Optional comma-separated string or array of known social providers for
 * cleanup preview and run requests. Preserves unsupported known networks
 * (`instagram`, `blog`, etc.) so `PurgeService` reports their skip reasons,
 * while rejecting unknown provider names with 422.
 */
export default defineValidator<SocialProvider[] | undefined, false>({
  name: 'PurgeProviders',
  required: false,
  transform(value) {
    return parseProviderList(value) as SocialProvider[] | undefined
  },
  validate(value) {
    if (value === undefined) return true
    if (!Array.isArray(value))
      return workspaceText('workspace.cleanupErrors.unknownNetworks', { providers: String(value) })
    const unknown = value.filter(provider => !KNOWN_PURGE_PROVIDERS.has(provider))
    if (unknown.length)
      return workspaceText('workspace.cleanupErrors.unknownNetworks', { providers: unknown.join(', ') })
    return true
  },
})
