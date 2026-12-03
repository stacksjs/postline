import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { draftFeeds } from '../../Services/DraftFeedService'
import { actionFailure } from '../../Support/Http/action-error'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceQueueValidation } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Draft Feed State',
  description: 'Pause or resume automatic imports for a feed.',
  method: 'POST',

  async handle(request) {
    try {
      const active = request.get('active')
      if (typeof active !== 'boolean') throw new UserFacingError(workspaceQueueValidation.feedState)
      return response.json({ ok: true, data: await draftFeeds.setActive(request.get('uuid'), active) })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
