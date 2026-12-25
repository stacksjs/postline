import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { draftFeeds } from '../../Services/DraftFeedService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueValidation } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Draft Feed Remove',
  description: 'Remove a saved feed and keep the drafts it created.',
  method: 'POST',
  validations: {
    uuid: { rule: schema.string().required(), validator: 'Uuid', message: workspaceQueueValidation.chooseFeed },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string }
    try {
      await draftFeeds.remove(validated.uuid ?? request.get('uuid'))
      return response.json({ ok: true })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
