import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { reddit } from '../../Services/Social/RedditService'
import { finishNetworkConsent } from '../../Support/Social/network-oauth'

export default new Action({
  name: 'Postline Reddit Callback',
  description: 'Finish Reddit OAuth consent and store the connected account.',
  method: 'GET',

  async handle(request: RequestInstance) {
    return finishNetworkConsent(request, 'reddit', (code, options) => reddit.exchangeAuthorizationCode(code, options))
  },
})
