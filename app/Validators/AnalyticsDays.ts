import { defineValidator } from '@stacksjs/validation'
import { workspaceAnalyticsText } from '../Support/Localization/workspace'

const ALLOWED_WINDOWS = new Set([7, 30, 90])

/**
 * Validates the analytics lookback window (`7`, `30`, or `90` days). Optional
 * by default so omitted query parameters fall back to 30 days in the action.
 */
export default defineValidator<number | undefined, false>({
  name: 'AnalyticsDays',
  required: false,
  transform(value) {
    const raw: unknown = value
    if (raw === undefined || raw === null) return undefined
    if (typeof raw === 'string') {
      const trimmed = raw.trim()
      if (!trimmed) return undefined
      if (!/^\d+$/.test(trimmed)) return Number.NaN
      return Number(trimmed)
    }
    return typeof raw === 'number' ? raw : Number.NaN
  },
  validate(value) {
    if (value === undefined) return true
    return typeof value === 'number' && ALLOWED_WINDOWS.has(value)
      ? true
      : workspaceAnalyticsText.invalidRange
  },
})
