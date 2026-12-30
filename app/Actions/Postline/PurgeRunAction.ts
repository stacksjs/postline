import type { PurgeScope } from '../../Services/Social/PurgeService'
import type { SocialProvider } from '../../Support/Social/types'
import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postPurge } from '../../Services/Social/PurgeService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'
import { workspaceCleanupErrors } from '../../Support/Localization/workspace'

/**
 * Permanently delete posts from the connected social accounts. Irreversible:
 * the caller must send the unused preview token and its confirmation phrase.
 * The token authorizes only the accounts and posts in that preview. The
 * `dry_run=1` flag routes through the preview path.
 */
export default new Action({
  name: 'Postline Purge Run',
  description: 'Permanently delete posts from the connected social accounts.',
  method: 'POST',
  validations: {
    scope: 'PurgeScope',
    providers: 'PurgeProviders',
    accounts: 'CsvPositiveIds',
    older_than_days: { validator: 'OptionalPositiveId', message: workspaceCleanupErrors.ageLimit },
    dry_run: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{
      scope?: PurgeScope
      providers?: SocialProvider[]
      accounts?: number[]
      older_than_days?: number
      dry_run?: boolean
    }>(request)
    const scope: PurgeScope = validated.scope ?? 'tracked'
    const providers = validated.providers
    const identityIds = validated.accounts
    const olderThanDays = validated.older_than_days
    const dryRun = validated.dry_run === true

    try {
      if (dryRun)
        return response.json({ ok: true, data: await postPurge.preview({ scope, providers, identityIds, olderThanDays }) })

      // Checked here, before answering; the deleting itself carries on in the
      // background and the page follows it at /purge/status.
      const progress = postPurge.start({
        scope,
        providers,
        identityIds,
        olderThanDays,
        confirmation: String(request.get('confirmation') || ''),
        previewToken: String(request.get('preview_token') || ''),
      })
      return response.json({ ok: true, data: progress }, { status: 202 })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
