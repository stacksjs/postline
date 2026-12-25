import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { postQueue } from '../../Services/Social/QueueService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceQueueErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Queue List',
  description: 'List posts with their per-provider targets, a page at a time.',
  method: 'GET',
  validations: {
    calendar_from: { validator: 'IsoDate:allow-empty', message: workspaceQueueErrors.calendarRange },
    calendar_to: { validator: 'IsoDate:allow-empty', message: workspaceQueueErrors.calendarRange },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { calendar_from?: string, calendar_to?: string }
    const from = validated.calendar_from ?? String(request.get('calendar_from') ?? '')
    const to = validated.calendar_to ?? String(request.get('calendar_to') ?? '')
    if (from || to) {
      const range = Date.parse(to) - Date.parse(from)
      if (!from || !to || !(range > 0 && range <= 31 * 86_400_000))
        return response.json({ ok: false, error: workspaceQueueErrors.calendarRange }, { status: 422 })
    }
    try {
      // `before` is the cursor the previous page returned. `limit` lets a
      // refresh reload as many rows as are already on screen.
      const page = await postQueue.listPage({
        before: Number(request.get('before')) || null,
        limit: Number(request.get('limit')) || undefined,
        search: String(request.get('q') ?? ''),
        calendar: from && to ? { from, to } : undefined,
      })
      const removals = request.get('include_undo') === '1' ? await postQueue.pendingRemovals() : undefined
      return response.json({ ok: true, data: { ...page, ...(removals ? { removals } : {}) } }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    catch (error) {
      return actionFailure(error, 500)
    }
  },
})
