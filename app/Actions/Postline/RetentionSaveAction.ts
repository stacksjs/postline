import type { SocialProvider } from '../../Support/Social/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { retention } from '../../Services/RetentionService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

/**
 * Save the automatic deletion settings. Switching it on needs
 * `acknowledged=1`: once on, the daily job deletes without asking again.
 */
export default new Action({
  name: 'Postline Retention Save',
  description: 'Turn automatic deletion of old posts on or off, and set how long posts are kept.',
  method: 'POST',
  validations: {
    enabled: 'BooleanFlag',
    acknowledged: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { enabled?: boolean, acknowledged?: boolean }
    const providers = request.get('providers')
    const days = request.get('days')

    try {
      const settings = await retention.save({
        enabled: validated.enabled,
        days: days === undefined || days === null || days === '' ? undefined : Number(days),
        providers: providers === undefined || providers === null
          ? undefined
          : String(providers).split(',').map(part => part.trim()).filter(Boolean) as SocialProvider[],
        scope: request.get('scope') ? String(request.get('scope')) : undefined,
        acknowledged: validated.acknowledged === true,
      })
      return response.json({ ok: true, data: { settings, lastRun: await retention.lastRun() } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
