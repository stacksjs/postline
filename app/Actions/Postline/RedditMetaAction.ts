import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { reddit } from '../../Services/Social/RedditService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Reddit Metadata',
  description: 'Return subscribed subreddits or available post flairs for a subreddit.',
  method: 'GET',

  async handle(request: RequestInstance) {
    try {
      const subreddit = String(request.get('subreddit') ?? '').trim()
      const rawIdentity = Number(request.get('identity_id') ?? 0)
      const identityId = Number.isSafeInteger(rawIdentity) && rawIdentity > 0 ? rawIdentity : undefined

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
