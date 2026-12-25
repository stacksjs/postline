import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { composerPresets } from '../../Services/ComposerPresetService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceSavedText } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Composer Preset Save',
  description: 'Create or edit saved Composer text.',
  method: 'POST',
  validations: {
    uuid: { validator: 'Uuid', message: workspaceSavedText.errors.chooseItem },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string }
    try {
      const data = await composerPresets.save(validated.uuid ?? request.get('uuid'), {
        kind: request.get('kind'),
        name: request.get('name'),
        body: request.get('body'),
      })
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
