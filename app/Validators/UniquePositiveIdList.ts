import { defineValidator } from '@stacksjs/validation'

const INVALID_LIST = Symbol('invalid-unique-positive-id-list')

function parsePositiveIdArray(value: unknown): number[] | undefined | typeof INVALID_LIST {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0) return INVALID_LIST
  const seen = new Set<number>()
  const ids: number[] = []
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0)
      return INVALID_LIST
    if (seen.has(item))
      return INVALID_LIST
    seen.add(item)
    ids.push(item)
  }
  return ids
}

/**
 * Optional array of unique positive safe integer IDs, optionally bounded by a
 * maximum count (for example `'UniquePositiveIdList:50'`). Omitted fields skip
 * validation; empty arrays, duplicates, non-integers, or oversized lists fail
 * with 422.
 */
export default defineValidator<number[] | undefined, false>({
  name: 'UniquePositiveIdList',
  required: false,
  parameterized: true,
  transform(value) {
    return parsePositiveIdArray(value) as number[] | undefined
  },
  validate(value, { args }) {
    if (value === undefined) return true
    if (!Array.isArray(value) || value.length === 0)
      return 'A unique list of positive IDs is required.'
    const max = args[0] !== undefined && args[0] !== '' ? Number(args[0]) : Number.MAX_SAFE_INTEGER
    if (Number.isFinite(max) && value.length > max)
      return `At most ${max} IDs may be selected at once.`
    return value.every(id => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
      ? true
      : 'A unique list of positive IDs is required.'
  },
})
