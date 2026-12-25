import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postQueue } from '../../Services/Social/QueueService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Queue Preview Video',
  description: 'Play the saved video while editing a queued post.',
  method: 'GET',
  validations: {
    id: { validator: 'PositiveId', message: workspaceQueueErrors.previewPostId },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)

    try {
      const video = await postQueue.previewVideo(id, request.headers.get('range'))
      return video ?? response.json({ ok: false, error: workspaceQueueErrors.previewVideoMissing }, { status: 404 })
    }
    catch (error) {
      return actionFailure(error, 404)
    }
  },
})
