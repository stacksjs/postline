import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { accounts } from '../../Services/Social/AccountService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceAccountErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Account Default',
  description: 'Make one account the one its network publishes through by default.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceAccountErrors.idRequired },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)

    try {
      const data = await accounts.makeDefault(id)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
