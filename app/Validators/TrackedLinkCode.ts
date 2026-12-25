import { defineValidator } from '@stacksjs/validation'
import { workspaceTrackedLinkErrors } from '../Support/Localization/workspace'

const TRACKED_LINK_CODE = /^[A-Za-z0-9_-]{16}$/

/**
 * Validates a 16-character base64url first-party tracked short-link code.
 */
export default defineValidator<string, true>({
  name: 'TrackedLinkCode',
  required: true,
  runWhenEmpty: true,
  message: workspaceTrackedLinkErrors.chooseLink,
  transform(value) {
    return String(value ?? '').trim()
  },
  validate(value) {
    return TRACKED_LINK_CODE.test(value)
      ? true
      : workspaceTrackedLinkErrors.chooseLink
  },
})
