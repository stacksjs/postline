import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { postQueue } from '../../Services/Social/QueueService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Queue Preview Image',
  description: 'Show an existing attachment while editing a queued post.',
  method: 'GET',
  validations: {
    id: { validator: 'PositiveId', message: workspaceQueueErrors.previewImageId },
    index: { rule: schema.number().integer().min(0).required(), message: workspaceQueueErrors.previewImageId },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number, index?: number }
    const id = validated.id ?? Number(request.get('id'))
    const index = validated.index ?? Number(request.get('index'))

    try {
      const image = await postQueue.previewImage(id, index)
      return image ?? response.json({ ok: false, error: workspaceQueueErrors.previewImageMissing }, { status: 404 })
    }
    catch (error) {
      return actionFailure(error, 404)
    }
  },
})
