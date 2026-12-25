import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { followedBlogs } from '../../Services/FollowedBlogService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceText } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Timeline Entry Interact',
  description: 'Record read state, bookmark, open, or personalization feedback for a followed blog entry.',
  method: 'POST',
  validations: {
    uuid: { rule: schema.string().required(), validator: 'Uuid', message: workspaceText('workspace.timeline.chooseEntryFirst') },
    read: 'BooleanFlag',
    bookmarked: 'BooleanFlag',
    opened: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string, read?: boolean, bookmarked?: boolean, opened?: boolean }
    try {
      const rawFeedback = request.get('feedback')
      const feedback = rawFeedback === undefined || rawFeedback === null || rawFeedback === ''
        ? undefined
        : (Number(rawFeedback) as -1 | 0 | 1)
      const data = await followedBlogs.interactEntry(validated.uuid ?? request.get('uuid'), {
        read: validated.read,
        bookmarked: validated.bookmarked,
        opened: validated.opened,
        feedback,
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
