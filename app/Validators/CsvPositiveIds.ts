import { defineValidator } from '@stacksjs/validation'

const DECIMAL_POSITIVE = /^[1-9]\d*$/
const INVALID_LIST = Symbol('invalid-csv-positive-ids')

function parsePositiveId(item: unknown): number | null {
  if (typeof item === 'number')
    return Number.isSafeInteger(item) && item > 0 ? item : null
  if (typeof item === 'string') {
    const trimmed = item.trim()
    if (!DECIMAL_POSITIVE.test(trimmed)) return null
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

function parseCsvPositiveIds(value: unknown): number[] | undefined | typeof INVALID_LIST {
  if (value === undefined || value === null) return undefined
  let parts: unknown[]
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    parts = trimmed.split(',').map(part => part.trim())
  }
  else if (Array.isArray(value)) {
    if (value.length === 0) return undefined
    parts = value
  }
  else {
    return INVALID_LIST
  }

  const seen = new Set<number>()
  const ids: number[] = []
  for (const part of parts) {
    const id = parsePositiveId(part)
    if (id === null) return INVALID_LIST
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return ids.length ? ids : undefined
}

/**
 * Optional comma-separated string or array of positive safe integer IDs
 * (e.g. `?accounts=1,2,3`). Blank/omitted normalizes to `undefined`; invalid
 * tokens fail with 422 instead of being silently dropped.
 */
export default defineValidator<number[] | undefined, false>({
  name: 'CsvPositiveIds',
  required: false,
  transform(value) {
    return parseCsvPositiveIds(value) as number[] | undefined
  },
  validate(value) {
    if (value === undefined) return true
    if (!Array.isArray(value) || value.length === 0)
      return 'Account IDs must be positive integers.'
    return value.every(id => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
      ? true
      : 'Account IDs must be positive integers.'
  },
})
