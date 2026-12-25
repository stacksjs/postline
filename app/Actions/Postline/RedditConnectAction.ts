import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { reddit } from '../../Services/Social/RedditService'
import { actionFailure } from '../../Support/Http/action-error'
import { connectionError } from '../../Support/Social/network-errors'

export default new Action({
  name: 'Postline Reddit Connect',
  description: 'Connect Reddit from a pre-obtained access token in the environment.',
  method: 'POST',

  async handle() {
    try {
      const data = await reddit.connectFromEnv()
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(connectionError('reddit', error), 422)
    }
  },
})
