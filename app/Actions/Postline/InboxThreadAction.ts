import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { directMessages } from '../../Services/DirectMessageService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceInboxErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Inbox Thread',
  description: 'Read one direct-message conversation.',
  method: 'GET',
  validations: {
    conversation_id: { validator: 'PositiveId', message: workspaceInboxErrors.missingConversation },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { conversation_id?: number }
    const conversationId = validated.conversation_id ?? Number(request.get('conversation_id') || 0)
    try {
      // Reading is all a GET may do. Marking the conversation read also
      // marks it read on the network, so the client asks for that separately
      // with a POST to /inbox/read.
      const data = await directMessages.thread(
        conversationId,
        { markRead: false, offset: Number(request.get('offset') || 0) },
      )

      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
