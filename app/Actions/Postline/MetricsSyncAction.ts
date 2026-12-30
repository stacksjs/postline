import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { syncEngagement } from '../../Services/Social/EngagementService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'
import { UserFacingError } from '../../Support/Http/user-error'

export default new Action({
  name: 'Postline Metrics Sync',
  description: 'Refresh engagement metrics for published posts on demand.',
  method: 'POST',
  validations: {
    include_x: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ include_x?: boolean }>(request)
    try {
      const data = await syncEngagement({ includeTwitter: validated.include_x === true || request.get('include_x') === true })
      if (!data.synced && data.errors.length)
        return actionFailure(new UserFacingError(data.errors.map(({ explanation }) => explanation).join(' '), 'engagement_sync_failed'), 422)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
