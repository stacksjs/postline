import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { directMessages } from '../../Services/DirectMessageService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceInboxErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Inbox Archive',
  description: 'Archive a conversation, or restore it to the inbox.',
  method: 'POST',
  validations: {
    conversation_id: { validator: 'PositiveId', message: workspaceInboxErrors.missingConversation },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { conversation_id?: number }
    const conversationId = validated.conversation_id ?? Number(request.get('conversation_id') || 0)
    try {
      const conversation = await directMessages.setStatus(
        conversationId,
        String(request.get('status') || 'archived') === 'open' ? 'open' : 'archived',
      )

      return response.json({ ok: true, data: { conversation } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
