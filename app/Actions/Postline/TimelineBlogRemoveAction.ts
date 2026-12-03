import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline Blog Remove',
  description: 'Unfollow a blog and remove its cached timeline entries.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      await followedBlogs.removeBlog(request.get('uuid'))
      return response.json({ ok: true, data: { removed: true } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
