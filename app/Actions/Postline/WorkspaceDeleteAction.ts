import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { localTwitterProfilesForErasure } from '../../Services/Social/TwitterBrowserSession'
import { workspaceArchive } from '../../Services/WorkspaceArchiveService'
import { actionFailure } from '../../Support/Http/action-error'
import { workspaceText } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Workspace Delete',
  description: 'Delete everything in this workspace on this install, behind a typed confirmation. Nothing on the networks is touched.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const profiles = await localTwitterProfilesForErasure()
      if (profiles.length) {
        const rawRemoved = request.get('removedTwitterProfiles')
        const removedList = typeof rawRemoved === 'string' && rawRemoved.trim()
          ? rawRemoved.split(',').map(item => item.trim()).filter(Boolean)
          : []
        const single = String(request.get('removedTwitterProfile') || '').trim()
        const removed = new Set(single ? [single, ...removedList] : removedList)
        if (profiles.some(profile => !removed.has(profile)))
          return response.json({ ok: false, error: workspaceText('workspace.settings.errors.deleteProfileFirst') }, { status: 409 })
      }
      const result = await workspaceArchive.deleteEverything(String(request.get('confirmation') || ''))
      return response.json({ ok: true, data: result })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
