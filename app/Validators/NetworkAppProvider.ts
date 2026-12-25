import type { AppNetwork } from '../Services/NetworkAppService'
import { defineValidator } from '@stacksjs/validation'
import { APP_NETWORKS } from '../Services/NetworkAppService'
import { workspaceNetworkAppErrors } from '../Support/Localization/workspace'

/**
 * Validates that a network provider supports owner-configured OAuth apps
 * (`twitter`, `linkedin`, `instagram`, `threads`, `reddit`).
 */
export default defineValidator<AppNetwork, true>({
  name: 'NetworkAppProvider',
  required: true,
  runWhenEmpty: true,
  message: workspaceNetworkAppErrors.unsupported,
  transform(value) {
    return String(value ?? '').trim().toLowerCase() as AppNetwork
  },
  validate(value) {
    return APP_NETWORKS.includes(value)
      ? true
      : workspaceNetworkAppErrors.unsupported
  },
})
