import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { openTimes } from '../../Services/Social/OpenTimesService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Open Times Disconnect',
  description: 'Disconnect the active Open Times publication from Postline Blog.',
  method: 'POST',

  async handle() {
    try {
      const status = await openTimes.disconnect()
      return response.json({ ok: true, data: status })
    }
    catch (error) {
      return actionFailure(error, 500)
    }
  },
})
