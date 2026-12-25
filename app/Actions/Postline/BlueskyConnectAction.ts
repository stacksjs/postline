import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { bluesky } from '../../Services/Social/BlueskyService'
import { actionFailure } from '../../Support/Http/action-error'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceText } from '../../Support/Localization/workspace'
import { connectionError } from '../../Support/Social/network-errors'

export default new Action({
  name: 'Postline Bluesky Connect',
  description: 'Connect Bluesky using a handle and app password.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const identifier = String(request.get('identifier') || request.get('handle') || '').trim()
    const password = String(request.get('password') || request.get('appPassword') || '').trim()

    if ((identifier && !password) || (!identifier && password)) {
      return actionFailure(new UserFacingError(workspaceText('workspace.networkErrors.blueskyCredentialsRequired')), 422)
    }

    try {
      const data = identifier && password
        ? await bluesky.connect(identifier, password)
        : await bluesky.connectFromEnv()

      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(connectionError('bluesky', error), 422)
    }
  },
})
