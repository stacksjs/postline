import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline Blog Follow',
  description: 'Follow a blog by site URL or RSS/Atom/JSON feed URL and sync its latest posts.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const data = await followedBlogs.follow({
        url: request.get('url'),
        name: request.get('name') || undefined,
        category: request.get('category') || undefined,
        priority: request.get('priority') || undefined,
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
