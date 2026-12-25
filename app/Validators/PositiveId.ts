import { defineValidator } from '@stacksjs/validation'

const DECIMAL_POSITIVE = /^[1-9]\d*$/

function parsePositiveInteger(value: unknown): number {
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value > 0 ? value : Number.NaN
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!DECIMAL_POSITIVE.test(trimmed)) return Number.NaN
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : Number.NaN
  }
  return Number.NaN
}

/**
 * Required positive safe integer ID (`1..Number.MAX_SAFE_INTEGER`).
 * Accepts JSON numbers or trimmed decimal strings and normalizes to `number`.
 */
export default defineValidator<number, true>({
  name: 'PositiveId',
  required: true,
  runWhenEmpty: true,
  transform(value) {
    return parsePositiveInteger(value)
  },
  validate(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
      ? true
      : 'A valid positive ID is required.'
  },
})
