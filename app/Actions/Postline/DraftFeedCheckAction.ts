import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { draftFeeds } from '../../Services/DraftFeedService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueValidation } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Draft Feed Check',
  description: 'Read one saved feed immediately and import new entries as drafts.',
  method: 'POST',
  validations: {
    uuid: { rule: schema.string().required(), validator: 'Uuid', message: workspaceQueueValidation.chooseFeed },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string }
    try {
      return response.json({ ok: true, data: await draftFeeds.check(validated.uuid ?? request.get('uuid')) })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
