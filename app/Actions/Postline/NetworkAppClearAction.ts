import type { AppNetwork } from '../../Services/NetworkAppService'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { networkApps } from '../../Services/NetworkAppService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Network App Clear',
  description: 'Forget the stored owner app on a network.',
  method: 'POST',
  validations: {
    provider: 'NetworkAppProvider',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { provider?: AppNetwork }
    const provider = validated.provider ?? (String(request.get('provider') || '') as AppNetwork)
    try {
      await networkApps.clear(provider)
      return response.json({ ok: true, data: { apps: await networkApps.summary() } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
