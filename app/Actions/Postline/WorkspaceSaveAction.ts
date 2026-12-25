import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { workspace } from '../../Services/WorkspaceService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Workspace Save',
  description: 'Change the workspace name, the owner name or the time zone.',
  method: 'POST',
  validations: {
    timezone: 'TimeZone',
    shareMediaByTunnel: 'BooleanFlag',
    publishingPaused: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as {
      timezone?: string
      shareMediaByTunnel?: boolean
      publishingPaused?: boolean
    }
    const field = (name: string): string | undefined => {
      const value = request.get(name)
      return value === undefined || value === null ? undefined : String(value)
    }

    try {
      const data = await workspace.save({
        name: field('name'),
        workspaceName: field('workspaceName'),
        timezone: validated.timezone ?? field('timezone'),
        shareMediaByTunnel: validated.shareMediaByTunnel,
        publishingPaused: validated.publishingPaused,
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
