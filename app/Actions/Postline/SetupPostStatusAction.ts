import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postQueue } from '../../Services/Social/QueueService'
import { postlineValidationResponder } from '../../Support/Http/action-error'
import { workspaceSetupErrors } from '../../Support/Localization/workspace'

const headers = { 'Cache-Control': 'private, no-store' }

export default new Action({
  name: 'Postline Setup Post Status',
  description: 'Check the saved status of the first post created during setup.',
  method: 'GET',
  validations: {
    id: { validator: 'PositiveId', message: workspaceSetupErrors.invalidPostId },
  },
  validationResponse: postlineValidationResponder({ headers }),

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)

    const status = await postQueue.status(id)
    if (status === null)
      return response.json({ ok: false, error: workspaceSetupErrors.postNotFound }, { status: 404, headers })

    return response.json({ ok: true, data: { status } }, { headers })
  },
})
