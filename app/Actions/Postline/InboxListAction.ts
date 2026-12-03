import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { directMessages } from '../../Services/DirectMessageService'

export default new Action({
  name: 'Postline Inbox List',
  description: 'List direct-message conversations from the local mirror.',
  method: 'GET',

  async handle(request: RequestInstance) {
    try {
      const data = await directMessages.list({
        status: String(request.get('status') || 'open'),
        provider: String(request.get('provider') || ''),
        offset: Number(request.get('offset') || 0),
        identityId: Number(request.get('identity_id') || 0) || null,
      })

      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
