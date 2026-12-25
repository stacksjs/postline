import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { publicInbox } from '../../Services/PublicInboxService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceInboxErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Public Inbox Read',
  description: 'Mark a public reply or mention as read in Postline.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceInboxErrors.publicChooseReadItem },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)
    try {
      await publicInbox.markRead(id)
      return response.json({ ok: true })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
