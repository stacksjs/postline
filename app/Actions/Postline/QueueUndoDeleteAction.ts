import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { postQueue } from '../../Services/Social/QueueService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Queue Undo Delete',
  description: 'Restore posts recently removed from the queue.',
  method: 'POST',
  validations: {
    token: { rule: schema.string().required(), validator: 'Uuid', message: workspaceQueueErrors.recentRemoval },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { token?: string }
    const token = validated.token ?? String(request.get('token') ?? '').trim().toLowerCase()
    try {
      return response.json({ ok: true, data: await postQueue.restoreRemoval(token) })
    }
    catch (error) {
      return actionFailure(error, error instanceof UserFacingError && error.code === 'queue_undo_unavailable' ? 410 : 422)
    }
  },
})
