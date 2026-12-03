import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { twitterBrowserPurge } from '../../Services/Social/TwitterBrowserPurgeService'
import { supportsLocalTwitterBrowser } from '../../Services/Social/TwitterBrowserSession'
import { actionFailure } from '../../Support/Http/action-error'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceXBrowserErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline X Browser Purge',
  description: 'Hand bulk listing and deletion tasks to the signed-in Mac browser and record results.',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!supportsLocalTwitterBrowser())
      return response.json({ ok: false, error: workspaceXBrowserErrors.desktopOnly }, { status: 404 })
    try {
      const operation = request.get('operation')
      let data: unknown
      switch (operation) {
        case 'claim': {
          const waitMs = Math.max(0, Math.min(25_000, Number(request.get('waitMs')) || 0))
          data = waitMs > 0
            ? await twitterBrowserPurge.waitForClaim(waitMs, (request as { signal?: AbortSignal }).signal)
            : twitterBrowserPurge.claim()
          break
        }
        case 'result':
          data = await twitterBrowserPurge.settle(request.get('token'), request.get('result'))
          break
        default:
          throw new UserFacingError(workspaceXBrowserErrors.invalidDeleteResult)
      }
      return response.json({ ok: true, data }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
