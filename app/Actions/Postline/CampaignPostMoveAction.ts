import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { campaigns } from '../../Services/CampaignService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceCampaignErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Campaign Post Move',
  description: 'Reschedule a campaign post after a calendar drag.',
  method: 'POST',
  validations: {
    campaign_id: { validator: 'PositiveId', message: workspaceCampaignErrors.campaignMissing },
    id: { validator: 'PositiveId', message: workspaceCampaignErrors.postMissing },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { campaign_id?: number, id?: number }
    const campaignId = validated.campaign_id ?? Number(request.get('campaign_id') || 0)
    const id = validated.id ?? Number(request.get('id') || 0)
    try {
      const post = await campaigns.movePost(
        campaignId,
        id,
        String(request.get('scheduled_at') || ''),
        Number(request.get('position') || 0),
      )
      return response.json({ ok: true, data: { post } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
