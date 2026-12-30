import { defineValidator } from '@stacksjs/validation'

const DECIMAL_NON_NEGATIVE = /^\d+$/

function parseNonNegativeInt(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (!DECIMAL_NON_NEGATIVE.test(trimmed)) return Number.NaN
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : Number.NaN
  }
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value >= 0 ? value : Number.NaN
  return Number.NaN
}

/**
 * Optional non-negative safe integer (`>= 0`), with optional `min,max` bounds
 * (for example `'OptionalNonNegativeInt:0,6'` or `'OptionalNonNegativeInt:0,1439'`).
 * Omitted or blank strings normalize to `undefined`; invalid inputs fail with 422.
 */
export default defineValidator<number | undefined, false>({
  name: 'OptionalNonNegativeInt',
  required: false,
  parameterized: true,
  transform(value) {
    return parseNonNegativeInt(value)
  },
  validate(value, { args }) {
    if (value === undefined) return true
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
      return 'A valid non-negative integer is required.'
    const min = args[0] !== undefined && args[0] !== '' ? Number(args[0]) : 0
    const max = args[1] !== undefined && args[1] !== '' ? Number(args[1]) : Number.MAX_SAFE_INTEGER
    if (Number.isFinite(min) && value < min)
      return `Value must be at least ${min}.`
    if (Number.isFinite(max) && value > max)
      return `Value must be at most ${max}.`
    return true
  },
})
