import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { changePostingSlot } from '../../Services/PostingSlotService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'
import { workspaceQueueValidation } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Posting Slot Save',
  description: 'Add or remove a recurring posting time.',
  method: 'POST',
  validations: {
    weekday: { validator: 'OptionalNonNegativeInt:0,6', message: workspaceQueueValidation.invalidSlot },
    minute: { validator: 'OptionalNonNegativeInt:0,1439', message: workspaceQueueValidation.invalidSlot },
    remove: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = validatedInput<{ weekday?: number, minute?: number, remove?: boolean }>(request)
    try {
      const data = await changePostingSlot({
        provider: request.get('provider'),
        weekday: validated.weekday ?? request.get('weekday'),
        minute: validated.minute ?? request.get('minute'),
      }, validated.remove === true || request.get('remove') === true)
      return response.json({ ok: true, data })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
