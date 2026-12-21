import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { reddit } from '../../Services/Social/RedditService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Reddit Status',
  description: 'Return the current Reddit connection state.',
  method: 'GET',

  async handle() {
    try {
      return response.json({ ok: true, data: await reddit.status() })
    }
    catch (error) {
      return actionFailure(error, 500)
    }
  },
})
