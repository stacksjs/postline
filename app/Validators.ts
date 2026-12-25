import { defineValidators } from '@stacksjs/validation'

/**
 * Short aliases for Postline custom validators (merges over framework defaults
 * `unique`, `exists`, and `unique-email`).
 */
export default defineValidators({
  'positive-id': 'PositiveId',
  'optional-positive-id': 'OptionalPositiveId',
  'uuid': 'Uuid',
  'network-app-provider': 'NetworkAppProvider',
  'timezone': 'TimeZone',
  'boolean-flag': 'BooleanFlag',
  'iso-date': 'IsoDate',
  'owner-email': 'OwnerEmail',
  'owner-display-name': 'OwnerDisplayName',
  'analytics-days': 'AnalyticsDays',
  'tracked-link-code': 'TrackedLinkCode',
})
