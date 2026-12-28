import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { reddit } from '../../Services/Social/RedditService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Reddit Metadata',
  description: 'Return subscribed subreddits or available post flairs for a subreddit.',
  method: 'GET',
  validations: {
    identity_id: { validator: 'OptionalPositiveId', message: 'A valid Reddit account ID is required.' },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    try {
      const validated = request.getValidated() as { identity_id?: number }
      const subreddit = String(request.get('subreddit') ?? '').trim()
      const identityId = validated.identity_id

      if (subreddit) {
        const flairs = await reddit.listFlairs(subreddit, identityId)
        return response.json({ ok: true, data: { subreddit, flairs } })
      }
      const subreddits = await reddit.listSubreddits(identityId)
      return response.json({ ok: true, data: { subreddits } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
