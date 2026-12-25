import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { linkedin } from '../../Services/Social/LinkedInService'
import { actionFailure } from '../../Support/Http/action-error'
import { connectionError } from '../../Support/Social/network-errors'

export default new Action({
  name: 'Postline LinkedIn Connect',
  description: 'Connect LinkedIn from a pre-obtained access token in the environment.',
  method: 'POST',

  async handle() {
    try {
      const data = await linkedin.connectFromEnv()
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(connectionError('linkedin', error), 422)
    }
  },
})
