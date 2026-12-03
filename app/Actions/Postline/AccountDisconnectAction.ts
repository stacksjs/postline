import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { accounts } from '../../Services/Social/AccountService'
import { workspaceAccountErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Account Disconnect',
  description: 'Disconnect one social account. Its tokens are dropped; its post history is kept.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const id = Number(request.get('id') || 0)
    if (!id)
      return response.json({ ok: false, error: workspaceAccountErrors.idRequired }, { status: 422 })

    try {
      const data = await accounts.disconnect(id)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
