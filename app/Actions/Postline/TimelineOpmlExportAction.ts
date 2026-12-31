import { Action } from '@stacksjs/actions/runtime'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline OPML Export',
  description: 'Export followed blogs as an OPML 2.0 subscription file.',
  method: 'GET',

  async handle() {
    try {
      const xml = await followedBlogs.exportOpml()
      return new Response(xml, {
        headers: {
          'content-type': 'text/x-opml+xml; charset=utf-8',
          'content-disposition': 'attachment; filename="postline-blogs.opml"',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
