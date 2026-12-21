import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { openTimes } from '../../Services/Social/OpenTimesService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Open Times Status',
  description: 'Return the connected Open Times publication status for the Blog channel.',
  method: 'GET',

  async handle() {
    try {
      return response.json({ ok: true, data: await openTimes.status() })
    }
    catch (error) {
      return actionFailure(error, 500)
    }
  },
})
