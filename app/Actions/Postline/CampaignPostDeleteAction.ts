import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { campaigns } from '../../Services/CampaignService'

export default new Action({
  name: 'Postline Campaign Post Delete',
  description: 'Remove an unqueued post from a campaign plan.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      await campaigns.removePost(Number(request.get('campaign_id') || 0), Number(request.get('id') || 0))
      return response.json({ ok: true })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
