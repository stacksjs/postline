import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { recurringPosts } from '../../Services/RecurringPostService'
import { actionFailure, postlineValidationResponse, validatedInput } from '../../Support/Http/action-error'
import { workspaceQueueValidation } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Recurring Post Save',
  description: 'Create or change the repeat schedule for a post.',
  method: 'POST',
  validations: {
    id: { validator: 'OptionalPositiveId', message: workspaceQueueValidation.choosePost },
    uuid: { validator: 'Uuid:allow-empty', message: workspaceQueueValidation.repeatMissing },
    withoutImages: 'BooleanFlag',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = validatedInput<{ id?: number, uuid?: string, withoutImages?: boolean }>(request)
    try {
      const action = request.get('action')
      const schedule = { interval: request.get('interval'), startAt: request.get('startAt') }
      const data = action === 'create'
        ? await recurringPosts.create({
            ...schedule,
            id: validated.id ?? request.get('id'),
            withoutImages: validated.withoutImages === true || request.get('withoutImages') === true,
          })
        : await recurringPosts.change(validated.uuid ?? request.get('uuid'), action, schedule)
      return response.json({ ok: true, data }, { status: action === 'create' ? 201 : 200 })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
