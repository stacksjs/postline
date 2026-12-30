import type { PurgeScope } from '../../Services/Social/PurgeService'
import type { SocialProvider } from '../../Support/Social/types'
import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postPurge, PURGEABLE_PROVIDERS } from '../../Services/Social/PurgeService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'
import { workspaceCleanupErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Purge Preview',
  description: 'Count what a bulk post deletion would remove, without deleting anything.',
  method: 'GET',
  validations: {
    scope: 'PurgeScope',
    providers: 'PurgeProviders',
    accounts: 'CsvPositiveIds',
    older_than_days: { validator: 'OptionalPositiveId', message: workspaceCleanupErrors.ageLimit },
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{
      scope?: PurgeScope
      providers?: SocialProvider[]
      accounts?: number[]
      older_than_days?: number
    }>(request)

    try {
      const result = await postPurge.preview({
        scope: validated.scope ?? 'tracked',
        providers: validated.providers,
        identityIds: validated.accounts,
        olderThanDays: validated.older_than_days,
      })

      return response.json({
        ok: true,
        data: {
          // `confirmation` is the phrase a run of this preview must send, and
          // `previewToken` authorizes the posts and accounts in this preview once.
          ...result,
          purgeableProviders: PURGEABLE_PROVIDERS,
        },
      })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
