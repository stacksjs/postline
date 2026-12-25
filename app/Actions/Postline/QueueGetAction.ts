import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postQueue } from '../../Services/Social/QueueService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceComposerErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Queue Get',
  description: 'Fetch one queued post\'s editable state for the composer.',
  method: 'GET',
  validations: {
    id: { validator: 'PositiveId', message: workspaceComposerErrors.postIdRequired },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)

    try {
      const data = await postQueue.get(id)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 404)
    }
  },
})
