import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { blog } from '../../Services/Social/BlogService'
import { actionFailure } from '../../Support/Http/action-error'

export default new Action({
  name: 'Postline Blog Sync To Open Times',
  description: 'Publish or re-sync an existing Blog post to the connected Open Times publication.',
  method: 'POST',

  async handle(request: RequestInstance) {
    try {
      const id = Number(request.get('id'))
      if (!Number.isInteger(id) || id <= 0)
        return response.json({ ok: false, error: 'A valid Blog post ID is required.' }, { status: 422 })

      const post = await blog.syncToOpenTimes(id)
      return response.json({ ok: true, data: { post } })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
