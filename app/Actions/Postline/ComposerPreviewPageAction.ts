import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { renderComposerPreviewDocument } from '../../Support/Social/composer-preview-links'

export default new Action({
  name: 'Postline Composer Preview Page',
  description: 'Render a short-lived standalone live preview page for a Composer draft.',
  method: 'GET',

  async handle(request: RequestInstance) {
    const { status, html, nonce } = renderComposerPreviewDocument(request.get('token'))
    return new Response(html, {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self' data: https:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    })
  },
})
