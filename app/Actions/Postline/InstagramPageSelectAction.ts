import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { finishInstagramPageSelection } from '../../Support/Social/instagram-page-selection'
import { connectionError } from '../../Support/Social/network-errors'
import { workspaceOwner } from '../../Support/Social/network-oauth'

export default new Action({
  name: 'Postline Instagram Page Select',
  description: 'Connect the selected Instagram Page.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const owner = await workspaceOwner(request)
    if (owner === undefined) return response.unauthorized('Unauthorized')

    try {
      return await finishInstagramPageSelection(request, owner)
    }
    catch (error) {
      return actionFailure(connectionError('instagram', error), 422)
    }
  },
})
