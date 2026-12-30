import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { directMessages } from '../../Services/DirectMessageService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Inbox List',
  description: 'List direct-message conversations from the local mirror.',
  method: 'GET',
  validations: {
    offset: 'OptionalNonNegativeInt',
    identity_id: 'OptionalNonNegativeInt',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ offset?: number, identity_id?: number }>(request)
    try {
      const data = await directMessages.list({
        status: String(request.get('status') || 'open'),
        provider: String(request.get('provider') || ''),
        offset: validated.offset ?? Number(request.get('offset') || 0),
        identityId: (validated.identity_id ?? Number(request.get('identity_id') || 0)) || null,
      })

      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
