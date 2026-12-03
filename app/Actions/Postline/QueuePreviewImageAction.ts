import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postQueue } from '../../Services/Social/QueueService'
import { actionFailure } from '../../Support/Http/action-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Queue Preview Image',
  description: 'Show an existing attachment while editing a queued post.',
  method: 'GET',

  async handle(request: RequestInstance) {
    const id = Number(request.get('id'))
    const index = Number(request.get('index'))
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(index) || index < 0)
      return response.json({ ok: false, error: workspaceQueueErrors.previewImageId }, { status: 422 })

    try {
      const image = await postQueue.previewImage(id, index)
      return image ?? response.json({ ok: false, error: workspaceQueueErrors.previewImageMissing }, { status: 404 })
    }
    catch (error) {
      return actionFailure(error, 404)
    }
  },
})
