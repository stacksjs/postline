import type { EngagementCounts } from '../../Support/Social/engagement-analytics'
import { db } from '@stacksjs/database'
import { engagementCounts, readEngagementMetrics } from '../../Support/Social/engagement-analytics'

type EngagementTarget = { id: number, identityId: number | null, uri: string | null, cid?: string | null }

export async function saveTargetEngagement(
  target: EngagementTarget,
  counts: EngagementCounts,
  syncedAt: string,
): Promise<boolean> {
  if (!Object.keys(counts).length) return false

  for (let attempt = 0; attempt < 3; attempt++) {
    const selected = db.selectFrom('post_targets').select('metrics')
      .where('id', '=', target.id)
      .where('status', '=', 'published')
      .where('social_identity_id', target.identityId === null ? 'is' : '=', target.identityId)
      .where('remote_uri', target.uri === null ? 'is' : '=', target.uri)
    const row = await (target.cid === undefined
      ? selected
      : selected.where('remote_cid', target.cid === null ? 'is' : '=', target.cid)).executeTakeFirst()
    if (!row) return false

    const previous = typeof row.metrics === 'string' ? readEngagementMetrics(row.metrics) : engagementCounts(row.metrics)
    const metrics = JSON.stringify({ ...previous, ...counts, syncedAt })
    // Another source can record different fields between our read and write.
    // Update only the snapshot we read, and merge again if it has changed.
    const update = db.updateTable('post_targets').set({ metrics })
      .where('id', '=', target.id)
      .where('status', '=', 'published')
      .where('social_identity_id', target.identityId === null ? 'is' : '=', target.identityId)
      .where('remote_uri', target.uri === null ? 'is' : '=', target.uri)
    const sameTarget = target.cid === undefined
      ? update
      : update.where('remote_cid', target.cid === null ? 'is' : '=', target.cid)
    const pending = row.metrics == null
      ? sameTarget.where('metrics', 'is', null)
      : sameTarget.where('metrics', '=', row.metrics)
    if (await pending.returning('id').executeTakeFirst()) return true
  }
  return false
}
