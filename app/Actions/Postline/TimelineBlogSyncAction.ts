import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline Blog Sync',
  description: 'Refresh one or all followed blogs immediately.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const key = String(request.get('uuid') || '').trim()
      const force = request.get('force') === true || request.get('force') === 'true' || request.get('force') === '1'
      const data = key
        ? await followedBlogs.syncBlog(key, { force })
        : await followedBlogs.syncAll({ force })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
