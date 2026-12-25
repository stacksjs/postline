import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { blog } from '../../Services/Social/BlogService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceBlogErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Blog Unpublish',
  description: 'Take a blog post off the site, keeping it here.',
  method: 'POST',
  validations: {
    id: { validator: 'PositiveId', message: workspaceBlogErrors.idRequired },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number }
    const id = validated.id ?? Number(request.get('id') || 0)
    try {
      const data = await blog.unpublish(id)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
