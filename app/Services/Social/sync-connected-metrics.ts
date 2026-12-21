import type { PostMetrics, SocialIdentityCredentials, SocialMetricsDriver } from '@stacksjs/socials'
import type { IdentityLike } from '../../Support/Social/accounts'
import { db } from '@stacksjs/database'
import { raw } from '@stacksjs/query-builder'
import { isUsableIdentity } from '../../Support/Social/accounts'
import { engagementCounts } from '../../Support/Social/engagement-analytics'
import { describeNetworkError } from '../../Support/Social/network-errors'
import { findIdentityRow, listIdentityRows } from './identities'
import { saveTargetEngagement } from './save-target-engagement'
import { now } from './support'

type MetricsSource = Extract<SocialMetricsDriver['provider'], 'linkedin' | 'instagram' | 'threads' | 'twitter'> | 'reddit'

export type PublishedMetricTarget = {
  id: number
  social_identity_id: number | null
  remote_uri: string | null
  remote_cid: string | null
  metrics: string | null
}

/** Prioritize the actual send, including retries and older targets without their own timestamp. */
export function publishedMetricTargets(provider: SocialMetricsDriver['provider'] | 'reddit') {
  return db.selectFrom('post_targets')
    .innerJoin('posts', 'posts.id', '=', 'post_targets.post_id')
    .select([
      'post_targets.id', 'post_targets.social_identity_id', 'post_targets.remote_uri', 'post_targets.remote_cid', 'post_targets.metrics',
      raw`COALESCE(post_targets.published_at, posts.published_at) AS sent_at`,
    ])
    .where('post_targets.provider', '=', provider)
    .where('post_targets.status', '=', 'published')
    .orderBy('sent_at', 'desc')
    .orderBy('post_targets.id', 'desc')
}

/** Read private metrics only with the identity that published the post. */
export async function syncConnectedMetrics<T extends IdentityLike>(
  provider: MetricsSource,
  driver: Pick<SocialMetricsDriver, 'metrics'>,
  credentialsFor: (identity: T) => SocialIdentityCredentials | undefined | Promise<SocialIdentityCredentials | undefined>,
  limit = 100,
): Promise<{ synced: number, errors?: string[] }> {
  const identities = await listIdentityRows<T>(provider)
  let synced = 0
  const errors: string[] = []
  for (const identity of identities.filter(isUsableIdentity)) {
    const targets = await publishedMetricTargets(provider)
      .where('post_targets.social_identity_id', '=', Number(identity.id))
      .where('post_targets.remote_uri', 'is not', null)
      .limit(limit)
      .execute()
    const references = targets.flatMap(target => target.remote_uri ? [{ id: Number(target.id), uri: String(target.remote_uri) }] : [])
    if (!references.length) continue

    let counts: PostMetrics[]
    try {
      const current = await findIdentityRow<T>(provider, identity.id)
      if (!current || !isUsableIdentity(current)) continue
      const credentials = await credentialsFor(current)
      if (!credentials) continue
      counts = await driver.metrics(credentials, references.map(target => target.uri))
    }
    catch (error) {
      errors.push(describeNetworkError(provider, error, 'metrics'))
      continue
    }

    const byUri = new Map(counts.map(count => [count.uri, engagementCounts(count)]))
    const syncedAt = now()
    for (const target of references) {
      const count = byUri.get(target.uri)
      // A missing post or response with no counts cannot erase a measurement.
      if (count && await saveTargetEngagement({ ...target, identityId: Number(identity.id) }, count, syncedAt))
        synced++
    }
  }
  return { synced, ...(errors.length ? { errors } : {}) }
}
