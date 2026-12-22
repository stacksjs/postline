import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { openTimes } from '../../Services/Social/OpenTimesService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Open Times Connect',
  description: 'Connect Postline Blog publishing to a remote Open Times publication.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const siteUrl = String(request.get('site_url') ?? request.get('instance') ?? request.get('siteUrl') ?? '').trim()
      const accessToken = String(request.get('access_token') ?? request.get('accessToken') ?? '').trim()
      const status = await openTimes.connect({ siteUrl, accessToken })
      return response.json({ ok: true, data: status })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
