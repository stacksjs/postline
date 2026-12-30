import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Timeline Preferences Save',
  description: 'Save preferred topics, muted topics, and default mode for the personalized timeline.',
  method: 'POST',
  validations: {
    include_read: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ include_read?: boolean }>(request)
    try {
      const preferences = await followedBlogs.savePreferences({
        preferredTopics: request.get('preferred_topics'),
        mutedTopics: request.get('muted_topics'),
        defaultMode: request.get('default_mode'),
        defaultSource: request.get('default_source'),
        includeRead: validated.include_read !== undefined ? validated.include_read : request.get('include_read'),
      })
      return response.json({ ok: true, data: { preferences } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
