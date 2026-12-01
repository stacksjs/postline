import { findToken } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { Middleware, parseBearerToken } from '@stacksjs/router'
import { canCreatePost } from '../Support/Automation/tokens'
import { workspaceAutomationText } from '../Support/Localization/workspace'

export default new Middleware({
  name: 'PostlineAutomation',
  priority: 1,

  async handle(request) {
    const credential = parseBearerToken(request.headers.get('authorization'))
    if (!credential) throw new HttpError(401, workspaceAutomationText.api.bearerRequired)

    const token = await findToken(credential)
    if (!token) throw new HttpError(401, workspaceAutomationText.api.invalidToken)
    if (!canCreatePost(token)) throw new HttpError(403, workspaceAutomationText.api.missingScope)
  },
})
