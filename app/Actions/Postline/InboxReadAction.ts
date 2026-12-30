import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { directMessages } from '../../Services/DirectMessageService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Inbox Read',
  description: 'Mark one conversation, or the whole inbox, as read.',
  method: 'POST',
  validations: {
    conversation_id: 'OptionalNonNegativeInt',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ conversation_id?: number }>(request)
    try {
      const updated = await directMessages.markRead(validated.conversation_id ?? Number(request.get('conversation_id') || 0))

      return response.json({ ok: true, data: { updated } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
