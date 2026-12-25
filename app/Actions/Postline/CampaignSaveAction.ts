import type { CampaignInput } from '../../Services/CampaignService'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { campaigns } from '../../Services/CampaignService'
import { actionFailure, postlineValidationResponse } from '../../Support/Http/action-error'
import { workspaceCampaignErrors } from '../../Support/Localization/workspace'

export default new Action({
  name: 'Postline Campaign Save',
  description: 'Create or update a launch campaign brief.',
  method: 'POST',
  validations: {
    id: 'OptionalPositiveId',
    start_date: { validator: 'IsoDate:allow-empty', message: workspaceCampaignErrors.startDate },
    end_date: { validator: 'IsoDate:allow-empty', message: workspaceCampaignErrors.endDate },
    timezone: 'TimeZone:allow-empty',
  },
  validationResponse: postlineValidationResponse,

  async handle(request) {
    const validated = request.getValidated() as { id?: number, start_date?: string, end_date?: string, timezone?: string }
    const id = validated.id ?? (Number(request.get('id') || 0) || undefined)
    const input: CampaignInput & { status?: string } = {
      name: String(request.get('name') || '').trim(),
      objective: String(request.get('objective') || '').trim() || null,
      audience: String(request.get('audience') || '').trim() || null,
      tone: String(request.get('tone') || 'clear') as CampaignInput['tone'],
      startDate: validated.start_date ?? String(request.get('start_date') || '').trim(),
      endDate: validated.end_date ?? String(request.get('end_date') || '').trim(),
      timezone: (validated.timezone ?? String(request.get('timezone') || '').trim()) || undefined,
      status: String(request.get('status') || '').trim() || undefined,
    }

    try {
      const campaign = id ? await campaigns.update(id, input) : await campaigns.create(input)
      return response.json({ ok: true, data: { campaign } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
