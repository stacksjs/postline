import { normalizeAuthEmail } from '@stacksjs/auth'
import { defineValidator } from '@stacksjs/validation'
import { workspaceSetupErrors } from '../Support/Localization/workspace'

/**
 * Normalizes and validates a workspace owner email address using Stacks auth
 * email normalization (`normalizeAuthEmail`).
 */
export default defineValidator<string, true>({
  name: 'OwnerEmail',
  required: true,
  runWhenEmpty: true,
  message: workspaceSetupErrors.email,
  transform(value) {
    return normalizeAuthEmail(String(value ?? ''))
  },
  validate(value) {
    return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
      ? true
      : workspaceSetupErrors.email
  },
})
