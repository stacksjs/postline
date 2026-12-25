import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { blog } from '../../Services/Social/BlogService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Blog Sync To Open Times',
  description: 'Publish or re-sync an existing Blog post to the connected Open Times publication.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: 'A valid Blog post ID is required.' },
    identity_id: { validator: 'OptionalPositiveId', message: 'A valid Open Times publication ID is required.' },
    connection_id: { validator: 'OptionalPositiveId', message: 'A valid Open Times publication ID is required.' },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number, identity_id?: number, connection_id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)
    const identityId = validated.identity_id ?? validated.connection_id ?? null

    try {
      const post = await blog.syncToOpenTimes(id, identityId)
      return response.json({ ok: true, data: { post } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
