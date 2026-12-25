import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { publicInbox } from '../../Services/PublicInboxService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceInboxErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Public Inbox Reply',
  description: 'Send a public reply from the account that received a mention or reply.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceInboxErrors.publicChooseItem },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)
    try {
      const data = await publicInbox.reply(id, request.get('text'))
      return response.json({ ok: true, data }, { status: data.status === 'sent' ? 200 : 202 })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
