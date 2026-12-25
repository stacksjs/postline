import { Action } from '@stacksjs/actions/runtime'
import { regenerateTwoFactorRecoveryCodes } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { actionFailure, postlineValidationResponder } from '../../Support/Http/action-error'
import { workspaceRecoveryCodeErrors } from '../../Support/Localization/workspace'

/**
 * A fresh set of recovery codes (#95), replacing every earlier one.
 *
 * Needs a current authenticator code (or an unused recovery code), so a
 * session left open on someone else's machine cannot mint a way past the
 * second factor. The codes are shown once; only their hashes are kept.
 */
export default new Action({
  name: 'Postline Recovery Codes',
  description: 'Replace the two-factor recovery codes, given a current authenticator or recovery code.',
  method: 'POST',
  validations: {
    code: {
      rule: schema.string().required().custom(value => String(value).trim().length > 0, workspaceRecoveryCodeErrors.required),
      message: workspaceRecoveryCodeErrors.required,
    },
  },
  validationResponse: postlineValidationResponder({ code: 'code_required' }),

  async handle(request) {
    try {
      const user = await request.user()
      if (!user) return response.unauthorized('Unauthorized')
      const code = String(request.get('code') ?? '').trim()
      const codes = await regenerateTwoFactorRecoveryCodes(Number(user.id), code)
      if (!codes)
        return response.json({ ok: false, error: workspaceRecoveryCodeErrors.invalid, code: 'invalid_code' }, { status: 422 })
      return response.json({ ok: true, data: { recoveryCodes: codes } }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    catch (error) {
      return actionFailure(error)
    }
  },
})
