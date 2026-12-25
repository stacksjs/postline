import type { AppNetwork } from '../../Services/NetworkAppService'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { networkApps } from '../../Services/NetworkAppService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Network App Save',
  description: 'Store the credentials of the owner app on a network.',
  method: 'POST',
  validations: {
    provider: 'NetworkAppProvider',
    public_client: 'BooleanFlag',
    organization_pages: 'BooleanFlag',
    engagement_metrics: 'BooleanFlag',
    direct_messages: 'BooleanFlag',
    first_comments: 'BooleanFlag',
    threads_cleanup: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as {
      provider?: AppNetwork
      public_client?: boolean
      organization_pages?: boolean
      engagement_metrics?: boolean
      direct_messages?: boolean
      first_comments?: boolean
      threads_cleanup?: boolean
    }
    const provider = validated.provider ?? (String(request.get('provider') || '') as AppNetwork)
    try {
      const redirectUrl = request.get<string | null | undefined>('redirect_url')
      const data = await networkApps.save(provider, {
        clientId: String(request.get('client_id') || ''),
        clientSecret: String(request.get('client_secret') || ''),
        publicClient: validated.public_client,
        redirectUrl: redirectUrl === undefined ? undefined : String(redirectUrl ?? ''),
        organizationPages: validated.organization_pages,
        engagementMetrics: validated.engagement_metrics,
        directMessages: validated.direct_messages,
        firstComments: validated.first_comments,
        threadsCleanup: validated.threads_cleanup,
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
