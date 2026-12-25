import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { accounts } from '../../Services/Social/AccountService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceAccountErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Account Disconnect',
  description: 'Disconnect one social account. Its tokens are dropped; its post history is kept.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceAccountErrors.idRequired },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)

    try {
      const data = await accounts.disconnect(id)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
