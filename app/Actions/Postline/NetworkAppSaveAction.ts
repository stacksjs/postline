import type { RequestInstance } from '@stacksjs/types'
import type { AppNetwork } from '../../Services/NetworkAppService'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { APP_NETWORKS, networkApps } from '../../Services/NetworkAppService'
import { actionFailure } from '../../Support/Http/action-error'
import { workspaceNetworkAppErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Network App Save',
  description: 'Store the credentials of the owner app on a network.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const provider = String(request.get('provider') || '') as AppNetwork
    if (!APP_NETWORKS.includes(provider))
      return response.json({ ok: false, error: workspaceNetworkAppErrors.unsupported }, { status: 422 })
    try {
      const flag = (name: string): boolean | undefined => {
        const value = request.get(name)
        return value == null ? undefined : ['1', 'true', 'on'].includes(String(value))
      }
      const redirectUrl = request.get<string | null | undefined>('redirect_url')
      const data = await networkApps.save(provider, {
        clientId: String(request.get('client_id') || ''),
        clientSecret: String(request.get('client_secret') || ''),
        publicClient: flag('public_client'),
        redirectUrl: redirectUrl === undefined ? undefined : String(redirectUrl ?? ''),
        organizationPages: flag('organization_pages'),
        engagementMetrics: flag('engagement_metrics'),
        directMessages: flag('direct_messages'),
        firstComments: flag('first_comments'),
        threadsCleanup: flag('threads_cleanup'),
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
