import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { workspaceBlogErrors } from '../../Support/Localization/workspace'
import { createComposerPreviewLink } from '../../Support/Social/composer-preview-links'

export default new Action({
  name: 'Postline Composer Preview Link',
  description: 'Issue a short-lived, unguessable live preview URL for the current Composer draft.',
  method: 'POST',

  async handle(request: RequestInstance) {
    const created = createComposerPreviewLink({
      title: request.get('title'),
      locale: request.get('locale'),
      authorName: request.get('authorName'),
      cards: request.get('cards'),
    })
    if (!created)
      return response.json({ ok: false, error: workspaceBlogErrors.previewTooLong }, { status: 422 })

    return response.json(
      {
        ok: true,
        data: {
          url: `/api/postline/composer/preview?token=${created.token}`,
          expiresInSeconds: created.expiresInSeconds,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  },
})
