import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { bluesky } from '../../Services/Social/BlueskyService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Bluesky Timeline',
  description: 'Fetch and cache the connected Bluesky home timeline.',
  method: 'GET',
  validations: {
    limit: 'OptionalPositiveId',
    identity_id: 'OptionalNonNegativeInt',
  },
  validationResponse: postlineValidationResponse,

  async handle(request: RequestInstance) {
    const validated = validatedInput<{ limit?: number, identity_id?: number }>(request)
    const limit = validated.limit ?? Number(request.get('limit') || 30)
    // Optional: which connected account's timeline. Omitted, the default one.
    const identityId = (validated.identity_id ?? Number(request.get('identity_id') || 0)) || null

    try {
      // Nothing to read is not an error: with no Bluesky account the page
      // shows how to connect one, instead of a failed request on every visit.
      if (!identityId) {
        const status = await bluesky.status()
        if (!status.canPublish && !status.configuredFromEnv)
          return response.json({ ok: true, data: { connected: false, items: [] } })
      }
      const data = await bluesky.syncTimeline(limit, identityId)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
