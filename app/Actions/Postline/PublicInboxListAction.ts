import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { publicInbox } from '../../Services/PublicInboxService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Public Inbox List',
  description: 'Load saved public replies and mentions.',
  method: 'GET',
  validations: {
    offset: 'OptionalNonNegativeInt',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ offset?: number }>(request)
    try {
      return response.json({ ok: true, data: await publicInbox.list(validated.offset ?? Number(request.get('offset') || 0)) })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
