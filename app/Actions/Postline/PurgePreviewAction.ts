import type { SocialProvider } from '../../Support/Social/types'
import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions/runtime'
import { response } from '@stacksjs/router'
import { actionFailure } from '../../Support/Http/action-error'
import { postPurge, PURGEABLE_PROVIDERS } from '../../Services/Social/PurgeService'

/** `?providers=bluesky,twitter` → a typed list; empty means "all purgeable". */
function parseProviders(value: unknown): SocialProvider[] | undefined {
  const raw = String(value || '').trim()
  if (!raw) return undefined
  return raw.split(',').map(part => part.trim()).filter(Boolean) as SocialProvider[]
}

/** `older_than_days=7` → 7; blank means no age limit. */
function parseOlderThanDays(value: unknown): number | undefined {
  const raw = String(value ?? '').trim()
  return raw ? Number(raw) : undefined
}

/** `?accounts=1,2,3` → numeric identity IDs; empty means all connected accounts on the selected providers. */
function parseIdentityIds(value: unknown): number[] | undefined {
  const raw = String(value || '').trim()
  if (!raw) return undefined
  const ids = raw.split(',').map(part => Number(part.trim())).filter(id => Number.isSafeInteger(id) && id > 0)
  return ids.length ? ids : undefined
}

export default new Action({
  name: 'Postline Purge Preview',
  description: 'Count what a bulk post deletion would remove, without deleting anything.',
  method: 'GET',

  async handle(request: RequestInstance) {
    const scope = String(request.get('scope') || 'tracked') === 'all' ? 'all' : 'tracked'

    try {
      const result = await postPurge.preview({
        scope,
        providers: parseProviders(request.get('providers')),
        identityIds: parseIdentityIds(request.get('accounts')),
        olderThanDays: parseOlderThanDays(request.get('older_than_days')),
      })

      return response.json({
        ok: true,
        data: {
          // `confirmation` is the phrase a run of this preview must send, and
          // `previewToken` authorizes the posts and accounts in this preview once.
          ...result,
          purgeableProviders: PURGEABLE_PROVIDERS,
        },
      })
    }
    catch (error) {
      return actionFailure(error, 422)
    }
  },
})
