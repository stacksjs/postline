import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { instagram } from '../../Services/Social/InstagramService'
import { actionFailure } from '../../Support/Http/action-error'
import { connectionError } from '../../Support/Social/network-errors'

export default new Action({
  name: 'Postline Instagram Connect',
  description: 'Connect Instagram from a pre-obtained access token in the environment.',
  method: 'POST',

  async handle() {
    try {
      const data = await instagram.connectFromEnv()
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(connectionError('instagram', error), 422)
    }
  },
})
