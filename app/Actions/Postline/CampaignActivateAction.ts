import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { campaigns } from '../../Services/CampaignService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceCampaignErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Campaign Activate',
  description: 'Send planned campaign posts into Postline scheduling.',
  method: 'POST',
  validations: {
    campaign_id: { validator: 'PositiveId', message: workspaceCampaignErrors.campaignMissing },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { campaign_id?: number }
    const campaignId = validated.campaign_id ?? Number(request.get('campaign_id') || 0)
    try {
      const data = await campaigns.activate(campaignId)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
