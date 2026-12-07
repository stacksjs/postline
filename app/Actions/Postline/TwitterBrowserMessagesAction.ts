import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { directMessages } from '../../Services/DirectMessageService'
import { isDesktopAgent } from '../../Support/Auth/native'
import { actionFailure } from '../../Support/Http/action-error'
import { workspaceXBrowserErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Import X Browser Messages',
  description: 'Import rendered X Chat messages captured from the owner’s Mac browser session.',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isDesktopAgent())
      return response.json({ ok: false, error: workspaceXBrowserErrors.desktopOnly }, { status: 404 })
    try {
      const rawProfile = request.get('profile')
      const profile = typeof rawProfile === 'string' && rawProfile.trim() ? rawProfile.trim() : undefined
      const imported = await directMessages.importTwitterBrowserChat(request.get('handle'), profile, request.get('chat'))
      return response.json({ ok: true, data: imported })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
