import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { openTimes } from '../../Services/Social/OpenTimesService'
import { actionFailure } from '../../Support/Http/action-error'
import { connectionError } from '../../Support/Social/network-errors'

export default new Action({
  name: 'Postline Open Times Connect',
  description: 'Connect Postline Blog publishing to a remote Open Times publication.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const siteUrl = String(request.get('site_url') ?? request.get('instance') ?? request.get('siteUrl') ?? '').trim()
    const accessToken = String(request.get('access_token') ?? request.get('accessToken') ?? request.get('token') ?? '').trim()

    try {
      const status = siteUrl || accessToken
        ? await openTimes.connect({ siteUrl, accessToken })
        : await openTimes.connectFromEnv()
      return response.json({ ok: true, data: status })
    }
    catch (error) {
      return actionFailure(connectionError('opentimes', error), 422)
    }
  },
})
