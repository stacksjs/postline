import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { draftFeeds } from '../../Services/DraftFeedService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Draft Feed Subscribe',
  description: 'Follow an RSS, Atom, or JSON feed for new drafts.',
  method: 'POST',
  validations: {
    includeExisting: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { includeExisting?: boolean }
    try {
      const data = await draftFeeds.subscribe(request.get('name'), request.get('url'), validated.includeExisting === true)
      return response.json({ ok: true, data }, { status: 201 })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
