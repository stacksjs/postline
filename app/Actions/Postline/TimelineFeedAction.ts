import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Personalized Timeline Feed',
  description: 'Return the unified personalized timeline combining followed blogs and Bluesky.',
  method: 'GET',

  async handle(request: RequestInstance) {
    try {
      const data = await followedBlogs.personalizedFeed({
        mode: request.get('mode') || undefined,
        source: request.get('source') || undefined,
        blogUuid: request.get('blog') || undefined,
        topic: request.get('topic') || undefined,
        unreadOnly: request.get('unread') === '1' || request.get('unread') === 'true',
        q: request.get('q') || undefined,
        limit: Number(request.get('limit') || 60),
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
