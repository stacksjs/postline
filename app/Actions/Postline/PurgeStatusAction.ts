import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postPurge } from '../../Services/Social/PurgeService'
import { workspaceCleanupErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Purge Status',
  description: 'Where a background deletion run has got to.',
  method: 'GET',

  async handle(request: RequestInstance) {
    const run = request.get('run')
    const progress = run == null ? postPurge.activeProgress() : postPurge.progress(String(run))
    if (run != null && !progress)
      return response.json({ ok: false, error: workspaceCleanupErrors.unknownRun }, { status: 404 })
    return response.json({ ok: true, data: progress }, { headers: { 'Cache-Control': 'private, no-store' } })
  },
})
