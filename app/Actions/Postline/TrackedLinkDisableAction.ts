import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { trackedLinks } from '../../Services/TrackedLinkService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Tracked Link Disable',
  description: 'Stop a short link from redirecting.',
  method: 'POST',
  validations: {
    code: 'TrackedLinkCode',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { code?: string }
    try {
      await trackedLinks.disable(validated.code ?? request.get('code'))
      return response.json({ ok: true })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
