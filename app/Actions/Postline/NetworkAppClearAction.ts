import type { RequestInstance } from '@stacksjs/types'
import type { AppNetwork } from '../../Services/NetworkAppService'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { APP_NETWORKS, networkApps } from '../../Services/NetworkAppService'
import { actionFailure } from '../../Support/Http/action-error'
import { workspaceNetworkAppErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Network App Clear',
  description: 'Forget the stored owner app on a network.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const provider = String(request.get('provider') || '') as AppNetwork
    if (!APP_NETWORKS.includes(provider))
      return response.json({ ok: false, error: workspaceNetworkAppErrors.unsupported }, { status: 422 })
    try {
      await networkApps.clear(provider)
      return response.json({ ok: true, data: { apps: await networkApps.summary() } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
