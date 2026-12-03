import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure } from '../../Support/Http/action-error'

function optionalBool(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value === true || value === 'true' || value === '1' || value === 1) return true
  if (value === false || value === 'false' || value === '0' || value === 0) return false
  return undefined
}

export default new Action({
  name: 'Postline Timeline Entry Interact',
  description: 'Record read state, bookmark, open, or personalization feedback for a followed blog entry.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const rawFeedback = request.get('feedback')
      const feedback = rawFeedback === undefined || rawFeedback === null || rawFeedback === ''
        ? undefined
        : (Number(rawFeedback) as -1 | 0 | 1)
      const data = await followedBlogs.interactEntry(request.get('uuid'), {
        read: optionalBool(request.get('read')),
        bookmarked: optionalBool(request.get('bookmarked')),
        opened: optionalBool(request.get('opened')),
        feedback,
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
