import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceText } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Timeline Blog Remove',
  description: 'Unfollow a blog and remove its cached timeline entries.',
  method: 'POST',
  validations: {
    uuid: { rule: schema.string().required(), validator: 'Uuid', message: workspaceText('workspace.timeline.chooseBlogFirst') },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string }
    try {
      await followedBlogs.removeBlog(validated.uuid ?? request.get('uuid'))
      return response.json({ ok: true, data: { removed: true } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
