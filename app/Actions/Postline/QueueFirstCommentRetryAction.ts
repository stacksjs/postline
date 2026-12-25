import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postFirstComments } from '../../Services/Social/PostFirstCommentService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Retry Postline first comment',
  description: 'Retry a refused comment on an already published post.',
  method: 'POST',
  validations: {
    target_id: { validator: 'PositiveId', message: workspaceQueueErrors.publishedTarget },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { target_id?: number }
    const id = validated.target_id ?? Number(request.get('target_id') || 0)
    try {
      const data = await postFirstComments.send(id, true)
      if (!data) return response.json({ ok: false, error: workspaceQueueErrors.firstCommentUnavailable }, { status: 409 })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
