import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline OPML Import',
  description: 'Import blog subscriptions from an OPML 2.0 XML payload.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const xml = String(request.get('opml') || '')
      const data = await followedBlogs.importOpml(xml)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
