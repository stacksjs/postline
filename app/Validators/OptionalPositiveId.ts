import { defineValidator } from '@stacksjs/validation'

const DECIMAL_POSITIVE = /^[1-9]\d*$/

function parseOptionalPositiveInteger(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (!DECIMAL_POSITIVE.test(trimmed)) return Number.NaN
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : Number.NaN
  }
  if (typeof value === 'number')
    return Number.isSafeInteger(value) && value > 0 ? value : Number.NaN
  return Number.NaN
}

/**
 * Optional positive safe integer ID for PATCH payloads and optional query/body
 * selectors. Omitted fields skip validation; blank strings normalize to
 * `undefined`; non-empty invalid values fail with 422.
 */
export default defineValidator<number | undefined, false>({
  name: 'OptionalPositiveId',
  required: false,
  transform(value) {
    return parseOptionalPositiveInteger(value)
  },
  validate(value) {
    if (value === undefined) return true
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
      ? true
      : 'A valid positive ID is required.'
  },
})
