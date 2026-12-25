import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { blog } from '../../Services/Social/BlogService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceBlogErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Blog Delete',
  description: 'Delete a blog post and its page for good.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceBlogErrors.idRequired },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)
    try {
      await blog.remove(id)
      return response.json({ ok: true })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
