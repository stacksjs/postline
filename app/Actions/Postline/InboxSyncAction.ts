import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { directMessages } from '../../Services/DirectMessageService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'
import { workspaceInboxErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Inbox Sync',
  description: 'Refresh direct messages, with explicit X account selection for paid reads.',
  method: 'POST',
  validations: {
    twitter_identity_id: { validator: 'OptionalPositiveId', message: workspaceInboxErrors.chooseXAccount },
    conversation_id: 'OptionalNonNegativeInt',
    older: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ twitter_identity_id?: number, conversation_id?: number, older?: boolean }>(request)
    try {
      const twitterIdentity = validated.twitter_identity_id ?? request.get('twitter_identity_id')
      const data = twitterIdentity == null
        ? await directMessages.sync({
            provider: String(request.get('provider') || ''),
            conversationId: validated.conversation_id ?? Number(request.get('conversation_id') || 0),
          })
        : await directMessages.syncTwitter(Number(twitterIdentity), validated.older === true || request.get('older') === true)

      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
