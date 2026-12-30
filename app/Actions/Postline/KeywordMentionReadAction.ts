import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { keywordMonitoring } from '../../Services/KeywordMonitoringService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Keyword Mention Read',
  description: 'Mark one or more listening mentions as read.',
  method: 'POST',
  validations: {
    id: 'OptionalNonNegativeInt',
    monitor_id: 'OptionalNonNegativeInt',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ id?: number, monitor_id?: number }>(request)
    try {
      const id = validated.id ?? Number(request.get('id') || 0)
      const monitorId = validated.monitor_id ?? Number(request.get('monitor_id') || 0)
      const updated = await keywordMonitoring.markRead(id, monitorId)
      return response.json({ ok: true, data: { updated } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
