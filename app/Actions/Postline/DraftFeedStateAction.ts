import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { draftFeeds } from '../../Services/DraftFeedService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueValidation } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Draft Feed State',
  description: 'Pause or resume automatic imports for a feed.',
  method: 'POST',
  validations: {
    uuid: { rule: schema.string().required(), validator: 'Uuid', message: workspaceQueueValidation.chooseFeed },
    active: { rule: schema.boolean().required(), validator: 'BooleanFlag:strict', message: workspaceQueueValidation.feedState },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string, active?: boolean }
    try {
      const active = validated.active ?? Boolean(request.get('active'))
      return response.json({ ok: true, data: await draftFeeds.setActive(validated.uuid ?? request.get('uuid'), active) })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
