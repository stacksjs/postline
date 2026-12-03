import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'
import { postFirstComments } from '../../Services/Social/PostFirstCommentService'

export default new Action({
  name: 'Retry Postline first comment',
  description: 'Retry a refused comment on an already published post.',
  method: 'POST',
  async handle(request: RequestInstance) {
    const id = Number(request.get('target_id'))
    if (!Number.isSafeInteger(id) || id <= 0)
      return response.json({ ok: false, error: workspaceQueueErrors.publishedTarget }, { status: 422 })
    try {
      const data = await postFirstComments.send(id, true)
      if (!data) return response.json({ ok: false, error: workspaceQueueErrors.firstCommentUnavailable }, { status: 409 })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
