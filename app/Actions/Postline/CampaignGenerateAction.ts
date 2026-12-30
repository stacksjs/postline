import type { SocialProvider } from '../../Support/Social/types'
import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { CAMPAIGN_AI_STRATEGIES, type CampaignAIStrategy } from '../../Services/CampaignAIService'
import { campaigns, normalizeProviders } from '../../Services/CampaignService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Campaign Generate',
  description: 'Generate a multi-week campaign plan with the configured AI provider.',
  method: 'POST',
  validations: {
    campaign_id: 'PositiveId',
    count: 'OptionalPositiveId',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ campaign_id?: number, count?: number }>(request)
    try {
      const requestedStrategy = String(request.get('strategy') || 'full-launch') as CampaignAIStrategy
      const data = await campaigns.generate(validated.campaign_id ?? Number(request.get('campaign_id') || 0), {
        count: validated.count ?? Number(request.get('count') || 8),
        providers: normalizeProviders(request.get('providers')) as SocialProvider[],
        direction: String(request.get('direction') || '').trim(),
        strategy: CAMPAIGN_AI_STRATEGIES.includes(requestedStrategy) ? requestedStrategy : 'full-launch',
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
