import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { reddit } from '../../Services/Social/RedditService'
import { redirectToNetworkConsent } from '../../Support/Social/network-oauth'

export default new Action({
  name: 'Postline Reddit Auth',
  description: 'Redirect the owner to Reddit for OAuth consent.',
  method: 'GET',

  async handle(request: RequestInstance) {
    return redirectToNetworkConsent(request, 'reddit', () => reddit.prepareAuthorization())
  },
})
