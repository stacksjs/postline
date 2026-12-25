import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { composerPresets } from '../../Services/ComposerPresetService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceSavedText } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Composer Preset Delete',
  description: 'Remove saved Composer text from this workspace.',
  method: 'POST',
  validations: {
    uuid: { rule: schema.string().required(), validator: 'Uuid', message: workspaceSavedText.errors.chooseItem },
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { uuid?: string }
    try {
      await composerPresets.remove(validated.uuid ?? request.get('uuid'))
      return response.json({ ok: true })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
