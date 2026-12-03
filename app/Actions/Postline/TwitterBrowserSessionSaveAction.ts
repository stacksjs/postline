import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import {
  createTwitterBrowserSession,
  pauseTwitterBrowserReads,
  rememberTwitterBrowserHandle,
  removeTwitterBrowserSession,
  twitterBrowserSession,
} from '../../Services/Social/TwitterBrowserSession'
import { isDesktopAgent } from '../../Support/Auth/native'
import { actionFailure } from '../../Support/Http/action-error'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceXBrowserErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Save X Browser Session',
  description: 'Remember confirmed X usernames, add/remove isolated profiles, or hold reads until checked.',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isDesktopAgent())
      return response.json({ ok: false, error: workspaceXBrowserErrors.desktopOnly }, { status: 404 })
    try {
      const action = request.get('action')
      const rawProfile = request.get('profile')
      const profile = typeof rawProfile === 'string' && rawProfile.trim() ? rawProfile.trim() : undefined

      if (action === 'create') {
        return response.json({ ok: true, data: await createTwitterBrowserSession() })
      }
      if (action === 'remove') {
        if (!profile) throw new UserFacingError(workspaceXBrowserErrors.invalidHandle)
        return response.json({ ok: true, data: await removeTwitterBrowserSession(profile) })
      }

      if (request.get('needs_check') === true)
        await pauseTwitterBrowserReads(request.get('needs_layout_check') === true ? 'layout' : 'sign-in', undefined, profile)
      else if (request.get('signed_out') === true)
        await pauseTwitterBrowserReads('signed-out', undefined, profile)
      else {
        const handle = request.get('handle')
        if (typeof handle !== 'string') throw new UserFacingError(workspaceXBrowserErrors.invalidHandle)
        await rememberTwitterBrowserHandle(handle, { checkedLayout: request.get('checked_layout') === true, profile })
      }
      return response.json({ ok: true, data: await twitterBrowserSession(profile) })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
