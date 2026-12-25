import { defineValidator } from '@stacksjs/validation'
import { isRealTimestamp } from '../Support/time'

/**
 * Validates a real calendar date in `YYYY-MM-DD` format (rejects impossible
 * dates such as `2026-02-30`). Optional by default so omitted PATCH fields
 * skip validation; pass `'IsoDate:allow-empty'` when blank clears a range.
 */
export default defineValidator<string, false>({
  name: 'IsoDate',
  required: false,
  parameterized: true,
  rule: s => s.string(),
  transform(value) {
    return typeof value === 'string' ? value.trim() : String(value ?? '').trim()
  },
  validate(value, { args }) {
    if (value === '' && args.includes('allow-empty')) return true
    return value.length === 10 && isRealTimestamp(`${value} 00:00:00`)
      ? true
      : 'Enter a valid date in YYYY-MM-DD format.'
  },
})
