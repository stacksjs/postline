import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { alerts } from '../../Services/AlertService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Alert Read',
  description: 'Mark one alert read, or all of them.',
  method: 'POST',
  validations: {
    id: 'OptionalPositiveId',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    try {
      await alerts.markRead(validated.id ?? (Number(request.get('id')) || null))
      return response.json({ ok: true, data: await alerts.list() })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
