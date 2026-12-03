import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline Blog Update',
  description: 'Update priority, name, category, or active state for a followed blog.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const blog = await followedBlogs.updateBlog(request.get('uuid'), {
        name: request.get('name'),
        category: request.get('category'),
        priority: request.get('priority'),
        active: request.get('active'),
      })
      return response.json({ ok: true, data: { blog } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
