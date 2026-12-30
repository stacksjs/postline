import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Personalized Timeline Feed',
  description: 'Return the unified personalized timeline combining followed blogs and Bluesky.',
  method: 'GET',
  validations: {
    blog: 'Uuid:allow-empty',
    unread: 'BooleanFlag',
    limit: 'OptionalPositiveId',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ blog?: string, unread?: boolean, limit?: number }>(request)
    try {
      const data = await followedBlogs.personalizedFeed({
        mode: request.get('mode') || undefined,
        source: request.get('source') || undefined,
        blogUuid: (validated.blog !== undefined ? validated.blog : request.get('blog')) || undefined,
        topic: request.get('topic') || undefined,
        unreadOnly: validated.unread ?? (request.get('unread') === '1' || request.get('unread') === 'true'),
        q: request.get('q') || undefined,
        limit: validated.limit ?? Number(request.get('limit') || 60),
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
