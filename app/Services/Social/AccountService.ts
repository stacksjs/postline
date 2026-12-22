/**
 * Every connected social account, across networks.
 *
 * The per-network services each own their accounts (connecting, refreshing,
 * publishing); this is the one place that sees them side by side, for the
 * Accounts page and anything else that lists or disconnects an account by id
 * without knowing which network it is on.
 */

import type { PublicAccount } from '../../Support/Social/accounts'
import type { SocialProvider } from '../../Support/Social/types'
import { db } from '@stacksjs/database'
import { workspaceAccountErrors, workspaceText } from '../../Support/Localization/workspace'
import { toPublicAccount } from '../../Support/Social/accounts'
import { ACCOUNT_PROVIDERS } from '../../Support/Social/targets'
import { bluesky } from './BlueskyService'
import { setDefaultIdentityRow } from './identities'
import { instagram } from './InstagramService'
import { linkedin } from './LinkedInService'
import { mastodon } from './MastodonService'
import { openTimes } from './OpenTimesService'
import { reddit } from './RedditService'
import { threads } from './ThreadsService'
import { twitter } from './TwitterService'

const database = db as any

interface AccountOwner {
  listAccounts: () => Promise<PublicAccount[]>
  disconnect: (identityId: number) => Promise<PublicAccount>
}

const owners: Partial<Record<SocialProvider, AccountOwner>> = {
  bluesky,
  twitter,
  mastodon,
  linkedin,
  instagram,
  threads,
  reddit,
  opentimes: openTimes,
}

export class AccountService {
  /** All connected (not disconnected) accounts, grouped by network in display order. */
  async list(): Promise<PublicAccount[]> {
    const lists = await Promise.all(ACCOUNT_PROVIDERS.map(provider => owners[provider]?.listAccounts() ?? []))
    return lists.flat()
  }

  /**
   * Disconnect one account by id. The owning network is looked up rather than
   * trusted from the request, so a stale or forged provider cannot route the
   * id to the wrong service.
   */
  async disconnect(identityId: number): Promise<PublicAccount> {
    const row = await database
      .selectFrom('social_identities')
      .select(['id', 'provider', 'auth_status'])
      .where('id', '=', identityId)
      .executeTakeFirst()

    if (!row || row.auth_status === 'revoked') throw new Error(workspaceAccountErrors.notConnected)

    const owner = owners[row.provider as SocialProvider]
    if (!owner) throw new Error(workspaceText('workspace.accountErrors.cannotDisconnect', { provider: row.provider }))

    return await owner.disconnect(Number(row.id))
  }

  /** Make one account the one a plain network target publishes through. */
  async makeDefault(identityId: number): Promise<PublicAccount> {
    const row = await setDefaultIdentityRow(identityId)
    return toPublicAccount(row, { isDefault: true })
  }
}

export const accounts = new AccountService()
