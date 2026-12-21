import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { blog } from '../../Services/Social/BlogService'
import { openTimes } from '../../Services/Social/OpenTimesService'

export default new Action({
  name: 'Postline Blog List',
  description: 'List published blog posts.',
  method: 'GET',

  async handle() {
    try {
      const [items, openTimesStatus] = await Promise.all([blog.list(), openTimes.status()])
      return response.json({ ok: true, data: { items, openTimes: openTimesStatus } })
    }
    catch (error) {
      return actionFailure(error, 500)
    }
  },
})
