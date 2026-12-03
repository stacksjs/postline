import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline Blogs List',
  description: 'List followed blogs, unread counts, and starter suggestions.',
  method: 'GET',

  async handle() {
    try {
      const data = await followedBlogs.listBlogs()
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
