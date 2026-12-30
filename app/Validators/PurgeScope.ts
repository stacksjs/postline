import type { PurgeScope } from '../Services/Social/PurgeService'
import { defineValidator } from '@stacksjs/validation'

const VALID_SCOPES = new Set<PurgeScope>(['tracked', 'all'])

/**
 * Optional cleanup scope (`tracked` or `all`). Omitted or blank values
 * normalize to `undefined` so the action defaults cleanly to `tracked`.
 */
export default defineValidator<PurgeScope | undefined, false>({
  name: 'PurgeScope',
  required: false,
  transform(value) {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string') return value as PurgeScope
    const normalized = value.trim().toLowerCase()
    return normalized ? (normalized as PurgeScope) : undefined
  },
  validate(value) {
    if (value === undefined) return true
    return typeof value === 'string' && VALID_SCOPES.has(value as PurgeScope)
      ? true
      : 'Cleanup scope must be "tracked" or "all".'
  },
})
