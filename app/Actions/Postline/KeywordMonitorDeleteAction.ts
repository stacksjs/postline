import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { keywordMonitoring } from '../../Services/KeywordMonitoringService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceListeningErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Keyword Monitor Delete',
  description: 'Delete a social-listening rule and its saved mentions.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceListeningErrors.ruleMissing },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)
    try {
      await keywordMonitoring.remove(id)
      return response.json({ ok: true })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
