import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { keywordMonitoring } from '../../Services/KeywordMonitoringService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Keyword Monitor List',
  description: 'List social-listening rules and their recent keyword mentions.',
  method: 'GET',
  validations: {
    monitor_id: 'OptionalNonNegativeInt',
    offset: 'OptionalNonNegativeInt',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ monitor_id?: number, offset?: number }>(request)
    try {
      const data = await keywordMonitoring.list(
        validated.monitor_id ?? Number(request.get('monitor_id') || 0),
        validated.offset ?? Number(request.get('offset') || 0),
      )
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 500)
    }
  },
})
