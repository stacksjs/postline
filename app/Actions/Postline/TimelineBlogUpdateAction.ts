import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceText } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Timeline Blog Update',
  description: 'Update priority, name, category, or active state for a followed blog.',
  method: 'POST',
  validations: {
    uuid: { rule: schema.string().required(), validator: 'Uuid', message: workspaceText('workspace.timeline.chooseBlogFirst') },
    active: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string, active?: boolean }
    try {
      const blog = await followedBlogs.updateBlog(validated.uuid ?? request.get('uuid'), {
        name: request.get('name'),
        category: request.get('category'),
        priority: request.get('priority'),
        active: validated.active,
      })
      return response.json({ ok: true, data: { blog } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
