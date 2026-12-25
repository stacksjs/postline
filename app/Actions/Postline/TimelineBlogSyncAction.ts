import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceText } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Timeline Blog Sync',
  description: 'Refresh one or all followed blogs immediately.',
  method: 'POST',
  validations: {
    uuid: { validator: 'Uuid:allow-empty', message: workspaceText('workspace.timeline.chooseBlogFirst') },
    force: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string, force?: boolean }
    try {
      const key = validated.uuid ?? String(request.get('uuid') || '').trim()
      const force = validated.force ?? false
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
