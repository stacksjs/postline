import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postQueue } from '../../Services/Social/QueueService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Queue Publish Now',
  description: 'Publish a draft, scheduled, or failed post immediately.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceQueueErrors.postIdRequired },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)

    try {
      const data = await postQueue.publishNow(id)
      const allFailed = data.results.length > 0 && data.results.every(result => !result.ok)
      if (!allFailed)
        return response.json({ ok: true, data })

      // Say why, per network. Without `error` the client could only report
      // that the request failed.
      const reasons = data.results.map(result => result.error).filter(Boolean)
      return response.json({
        ok: false,
        error: [...new Set(reasons)].join(' ') || workspaceQueueErrors.nothingPublished,
        data,
      }, { status: 422 })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
