import { defineValidator } from '@stacksjs/validation'
import { workspaceText } from '../Support/Localization/workspace'
import { isValidTimeZone } from '../Support/time'

/**
 * Validates an IANA time zone identifier (for example `America/New_York` or
 * `UTC`). Optional by default so omitted PATCH fields skip validation; pass
 * `'TimeZone:allow-empty'` when an empty string resets to the workspace zone.
 */
export default defineValidator<string, false>({
  name: 'TimeZone',
  required: false,
  parameterized: true,
  rule: s => s.string(),
  transform(value) {
    return typeof value === 'string' ? value.trim() : String(value ?? '').trim()
  },
  validate(value, { args }) {
    if (value === '' && args.includes('allow-empty')) return true
    return isValidTimeZone(value)
      ? true
      : workspaceText('workspace.profileErrors.invalidTimeZone', { timezone: value })
  },
})
