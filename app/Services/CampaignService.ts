import type { SocialProvider } from '../Support/Social/types'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import type { CampaignAIStrategy, CampaignAISuggestion } from './CampaignAIService'
import { campaignAI } from './CampaignAIService'
import { postQueue } from './Social/QueueService'
import { instantFromWallTime, isRealTimestamp, isValidTimeZone } from '../Support/time'
import { workspace } from './WorkspaceService'
import { publicMessage } from '../Support/Http/action-error'
import { workspaceCampaignErrors as campaignErrors, workspaceText } from '../Support/Localization/workspace'
import { UserFacingError } from '../Support/Http/user-error'
import { ensureAccount, now, uuid } from './Social/support'

const database = db as any

export const CAMPAIGN_PROVIDERS: SocialProvider[] = [
  'bluesky',
  'twitter',
  'mastodon',
  'instagram',
  'linkedin',
  'threads',
  'reddit',
  'opentimes',
  'blog',
]

export const CAMPAIGN_PILLARS = ['teaser', 'story', 'education', 'proof', 'launch', 'follow-up'] as const
export const CAMPAIGN_TONES = ['clear', 'bold', 'warm', 'technical', 'playful'] as const

type CampaignPillar = typeof CAMPAIGN_PILLARS[number]
type CampaignTone = typeof CAMPAIGN_TONES[number]

export interface CampaignInput {
  name: string
  objective?: string | null
  audience?: string | null
  tone?: CampaignTone
  startDate: string
  endDate: string
  timezone?: string
}

export interface CampaignPostInput {
  campaignId: number
  id?: number
  title: string
  body: string
  providers: SocialProvider[]
  pillar?: CampaignPillar
  status?: 'idea' | 'ready' | 'skipped'
  scheduledAt: string
  position?: number
}

export interface CampaignPostView {
  id: number
  title: string
  body: string
  providers: SocialProvider[]
  pillar: CampaignPillar
  status: string
  scheduledAt: string
  position: number
  postId: number | null
}

export interface CampaignView {
  id: number
  uuid: string
  name: string
  objective: string
  audience: string
  tone: CampaignTone
  status: string
  startDate: string
  endDate: string
  timezone: string
  postCount: number
  queuedCount: number
}

interface PlanSuggestion extends CampaignAISuggestion {
  title: string
  body: string
  pillar: CampaignPillar
  offsetDays: number
  time: string
  providers: SocialProvider[]
}

/** A campaign's zone as given, or undefined; a zone the runtime does not know is refused. */
function campaignZone(value: string | undefined): string | undefined {
  const zone = value?.trim()
  if (!zone) return undefined
  if (!isValidTimeZone(zone)) throw new UserFacingError(workspaceText('workspace.profileErrors.invalidTimeZone', { timezone: zone }))
  return zone
}

function dateOnly(value: string): string {
  return value.trim().slice(0, 10)
}

function assertDate(value: string, message: string): string {
  const normalized = dateOnly(value)
  if (!isRealTimestamp(`${normalized} 00:00:00`))
    throw new Error(message)
  return normalized
}

function sqliteTimestamp(value: string): string {
  const normalized = value.trim().replace('T', ' ')
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(normalized))
    throw new Error(campaignErrors.dateTimeRequired)
  const timestamp = normalized.length === 16 ? `${normalized}:00` : normalized
  if (!isRealTimestamp(timestamp))
    throw new UserFacingError(campaignErrors.invalidDateTime)
  return timestamp
}

export function normalizeProviders(values: unknown): SocialProvider[] {
  const list = Array.isArray(values) ? values : String(values || '').split(',')
  const allowed = new Set<string>(CAMPAIGN_PROVIDERS)
  return [...new Set(list.map(value => String(value).trim().toLowerCase()).filter(value => allowed.has(value)))] as SocialProvider[]
}

/**
 * A campaign post's time is wall-clock in the campaign's timezone (it is what
 * the planner's date-time inputs show); the publishing queue runs on UTC. This
 * converts one to the other, DST included. An unknown zone is refused: it
 * used to be read as UTC, which scheduled every post hours off with no sign.
 */
export function zonedTimestampToUtc(timestamp: string, timeZone: string): string {
  const wallTime = sqliteTimestamp(timestamp)
  if (!isValidTimeZone(timeZone))
    throw new UserFacingError(workspaceText('workspace.campaignErrors.unknownTimeZone', { timezone: timeZone }))
  const utc = instantFromWallTime(wallTime, timeZone)
  if (!utc) throw new UserFacingError(campaignErrors.clockTimeMissing)
  return utc.toISOString().slice(0, 19).replace('T', ' ')
}

export function scheduleFromOffset(startDate: string, offsetDays: number, time = '09:00'): string {
  const start = new Date(`${assertDate(startDate, campaignErrors.startDate)}T00:00:00Z`)
  const safeOffset = Math.max(0, Math.min(365, Math.round(Number(offsetDays) || 0)))
  start.setUTCDate(start.getUTCDate() + safeOffset)
  const safeTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '09:00'
  return `${start.toISOString().slice(0, 10)} ${safeTime}:00`
}

function parseProviders(raw: unknown): SocialProvider[] {
  try {
    return normalizeProviders(JSON.parse(String(raw || '[]')))
  }
  catch {
    return normalizeProviders(raw)
  }
}

function campaignRow(row: any, counts?: { posts?: number, queued?: number }): CampaignView {
  return {
    id: Number(row.id),
    uuid: String(row.uuid),
    name: String(row.name),
    objective: String(row.objective || ''),
    audience: String(row.audience || ''),
    tone: CAMPAIGN_TONES.includes(row.tone) ? row.tone : 'clear',
    status: String(row.status),
    startDate: String(row.start_date).slice(0, 10),
    endDate: String(row.end_date).slice(0, 10),
    timezone: String(row.timezone || 'America/Los_Angeles'),
    postCount: Number(counts?.posts || 0),
    queuedCount: Number(counts?.queued || 0),
  }
}

function postRow(row: any): CampaignPostView {
  return {
    id: Number(row.id),
    title: String(row.title),
    body: String(row.body),
    providers: parseProviders(row.providers),
    pillar: CAMPAIGN_PILLARS.includes(row.pillar) ? row.pillar : 'story',
    status: String(row.status),
    scheduledAt: String(row.scheduled_at),
    position: Number(row.position || 0),
    postId: row.post_id ? Number(row.post_id) : null,
  }
}

export function buildCampaignFallbackPlan(
  campaign: CampaignView,
  count: number,
  providers: SocialProvider[],
  strategy: CampaignAIStrategy = 'full-launch',
  existingPosts: CampaignPostView[] = [],
): PlanSuggestion[] {
  const name = campaign.name
  const objective = campaign.objective || workspaceText('workspace.campaignPlanner.objective', { name })
  const audience = campaign.audience || workspaceText('workspace.campaignPlanner.audience')
  const campaignDays = Math.max(0, Math.floor((Date.parse(campaign.endDate) - Date.parse(campaign.startDate)) / 86400000))
  const cadence = Math.max(1, Math.floor(Math.max(7, campaignDays) / Math.max(1, count - 1)))
  const seed = (key: string, pillar: CampaignPillar, time: string) => ({
    title: workspaceText(`workspace.campaignPlanner.${key}.title`),
    body: workspaceText(`workspace.campaignPlanner.${key}.body`, { name, objective, audience }),
    pillar,
    time,
  })
  const standardSeeds = [
    seed('teaser', 'teaser', '09:15'),
    seed('story', 'story', '10:30'),
    seed('lesson', 'education', '09:45'),
    seed('proof', 'proof', '11:00'),
    seed('launch', 'launch', '08:30'),
    seed('followUp', 'follow-up', '10:00'),
    seed('decision', 'story', '09:30'),
    seed('weekLater', 'follow-up', '10:15'),
  ]
  const stacksSeeds = [
    seed('buddy', 'education', '09:45'),
    seed('application', 'proof', '11:00'),
    seed('native', 'proof', '10:30'),
    seed('models', 'education', '09:30'),
    seed('cohesion', 'story', '09:15'),
    seed('preAlpha', 'teaser', '10:00'),
    seed('alpha', 'launch', '08:30'),
    seed('beta', 'follow-up', '10:15'),
  ]
  const seeds = strategy === 'stacks-launch' ? stacksSeeds : standardSeeds

  const preferredPillars: Partial<Record<CampaignAIStrategy, CampaignPillar[]>> = {
    'stacks-launch': ['education', 'proof', 'story', 'teaser', 'launch', 'follow-up'],
    education: ['education', 'story', 'proof', 'teaser', 'launch', 'follow-up'],
    proof: ['proof', 'story', 'education', 'teaser', 'launch', 'follow-up'],
  }
  const existingPillars = new Set(existingPosts.map(post => post.pillar))
  const orderedSeeds = strategy === 'fill-gaps'
    ? [...seeds].sort((left, right) => Number(existingPillars.has(left.pillar)) - Number(existingPillars.has(right.pillar)))
    : preferredPillars[strategy]
      ? [...seeds].sort((left, right) => preferredPillars[strategy]!.indexOf(left.pillar) - preferredPillars[strategy]!.indexOf(right.pillar))
      : seeds
  const usedBodies = new Set(existingPosts.map(post => post.body.trim().toLowerCase()))

  return Array.from({ length: count }, (_, index) => {
    const launchWeekOffset = Math.max(0, campaignDays - Math.min(6, count - 1)) + Math.min(index, 6)
    const seed = orderedSeeds[index % orderedSeeds.length]!
    let variation = Math.floor(index / orderedSeeds.length)
    let title = seed.title
    let body = fitCampaignBody(seed.body, providers)
    while (usedBodies.has(body.trim().toLowerCase())) {
      variation += 1
      const number = variation + 1
      title = workspaceText('workspace.campaignPlanner.angleTitle', { title: seed.title, number })
      const angle = variation === 1 ? 'anotherAngle' : 'numberedAngle'
      body = fitCampaignBody(workspaceText(`workspace.campaignPlanner.${angle}`, { body: seed.body, number }), providers)
    }
    usedBodies.add(body.trim().toLowerCase())
    return {
      ...seed,
      title,
      body,
      offsetDays: strategy === 'launch-week' ? launchWeekOffset : Math.min(campaignDays, index * cadence),
      providers,
    }
  })
}

export function campaignBodyLimit(providers: SocialProvider[]): number {
  const limits: Partial<Record<SocialProvider, number>> = { twitter: 280, bluesky: 300, mastodon: 500, threads: 500, instagram: 2200, linkedin: 3000, reddit: 4000, opentimes: 4000, blog: 4000 }
  if (!providers.length) return 4000
  return Math.min(...providers.map(provider => limits[provider] || 4000))
}

export function fitCampaignBody(body: string, providers: SocialProvider[]): string {
  const limit = campaignBodyLimit(providers)
  const value = body.trim()
  if (value.length <= limit) return value
  const candidate = value.slice(0, Math.max(1, limit - 1))
  const wordBoundary = candidate.lastIndexOf(' ')
  return `${candidate.slice(0, wordBoundary > limit * 0.7 ? wordBoundary : candidate.length).trimEnd()}…`
}

export class CampaignService {
  async list(): Promise<CampaignView[]> {
    const campaigns = await database.selectFrom('launch_campaigns').selectAll().orderBy('updated_at', 'desc').execute()
    if (!campaigns.length) return []

    const posts = await database
      .selectFrom('campaign_posts')
      .select(['launch_campaign_id', 'status'])
      .where('launch_campaign_id', 'in', campaigns.map((campaign: any) => campaign.id))
      .execute()

    return campaigns.map((campaign: any) => {
      const owned = posts.filter((post: any) => Number(post.launch_campaign_id) === Number(campaign.id))
      return campaignRow(campaign, { posts: owned.length, queued: owned.filter((post: any) => post.status === 'queued' || post.status === 'published').length })
    })
  }

  async get(id: number): Promise<{ campaign: CampaignView, posts: CampaignPostView[] }> {
    return this.readCampaign(id)
  }

  private readCampaign(id: number, tx = database): { campaign: CampaignView, posts: CampaignPostView[] } {
    const row = tx.selectFrom('launch_campaigns').selectAll().where('id', '=', id).executeTakeFirst()
    if (!row) throw new Error(campaignErrors.campaignMissing)
    const posts = tx
      .selectFrom('campaign_posts')
      .selectAll()
      .where('launch_campaign_id', '=', id)
      .orderBy('scheduled_at', 'asc')
      .orderBy('position', 'asc')
      .orderBy('id', 'asc')
      .execute()
    return {
      campaign: campaignRow(row, { posts: posts.length, queued: posts.filter((post: any) => post.status === 'queued' || post.status === 'published').length }),
      posts: posts.map(postRow),
    }
  }

  async create(input: CampaignInput): Promise<CampaignView> {
    const name = input.name.trim()
    if (name.length < 2) throw new Error(campaignErrors.nameRequired)
    const startDate = assertDate(input.startDate, campaignErrors.startDate)
    const endDate = assertDate(input.endDate, campaignErrors.endDate)
    if (endDate < startDate) throw new Error(campaignErrors.dateOrder)
    const accountId = await ensureAccount()
    const campaignUuid = uuid()
    const timestamp = now()
    const tone = input.tone && CAMPAIGN_TONES.includes(input.tone) ? input.tone : 'clear'

    await database.insertInto('launch_campaigns').values({
      uuid: campaignUuid,
      name,
      objective: input.objective?.trim() || null,
      audience: input.audience?.trim() || null,
      tone,
      status: 'draft',
      start_date: startDate,
      end_date: endDate,
      timezone: campaignZone(input.timezone) || await workspace.timezone(),
      account_id: accountId,
      created_at: timestamp,
      updated_at: timestamp,
    }).execute()

    const created = await database.selectFrom('launch_campaigns').selectAll().where('uuid', '=', campaignUuid).executeTakeFirstOrThrow()
    return campaignRow(created)
  }

  async update(id: number, input: Partial<CampaignInput> & { status?: string }): Promise<CampaignView> {
    return await database.transaction((tx: typeof database) => {
      const current = this.readCampaign(id, tx).campaign
      const startDate = input.startDate ? assertDate(input.startDate, campaignErrors.startDate) : current.startDate
      const endDate = input.endDate ? assertDate(input.endDate, campaignErrors.endDate) : current.endDate
      if (endDate < startDate) throw new Error(campaignErrors.dateOrder)
      const statuses = ['draft', 'active', 'paused', 'completed', 'archived']
      const tones = CAMPAIGN_TONES as readonly string[]

      tx.updateTable('launch_campaigns').set({
        name: input.name?.trim() || current.name,
        objective: input.objective === undefined ? current.objective || null : input.objective?.trim() || null,
        audience: input.audience === undefined ? current.audience || null : input.audience?.trim() || null,
        tone: input.tone && tones.includes(input.tone) ? input.tone : current.tone,
        status: input.status && statuses.includes(input.status) ? input.status : current.status,
        start_date: startDate,
        end_date: endDate,
        timezone: campaignZone(input.timezone) || current.timezone,
        updated_at: now(),
      }).where('id', '=', id).execute()
      return this.readCampaign(id, tx).campaign
    }, sqliteWriteOptions())
  }

  async savePost(input: CampaignPostInput): Promise<CampaignPostView> {
    await this.get(input.campaignId)
    const title = input.title.trim()
    const body = input.body.trim()
    const providers = normalizeProviders(input.providers)
    if (!title || !body) throw new Error(campaignErrors.postRequired)
    if (!providers.length) throw new Error(campaignErrors.channelRequired)
    const pillar = input.pillar && CAMPAIGN_PILLARS.includes(input.pillar) ? input.pillar : 'story'
    const status = input.status && ['idea', 'ready', 'skipped'].includes(input.status) ? input.status : 'idea'
    const timestamp = now()
    const values = {
      title,
      body,
      providers: JSON.stringify(providers),
      pillar,
      status,
      scheduled_at: sqliteTimestamp(input.scheduledAt),
      position: Math.max(0, Math.round(input.position || 0)),
      updated_at: timestamp,
    }

    if (input.id) {
      const id = input.id
      return await database.transaction((tx: typeof database) => {
        this.assertEditablePost(tx, input.campaignId, id, campaignErrors.editQueued)
        const updated = tx.updateTable('campaign_posts').set(values).where('id', '=', id).returningAll().executeTakeFirstOrThrow()
        return postRow(updated)
      }, sqliteWriteOptions())
    }

    const postUuid = uuid()
    await database.insertInto('campaign_posts').values({
      ...values,
      uuid: postUuid,
      launch_campaign_id: input.campaignId,
      post_id: null,
      created_at: timestamp,
    }).execute()
    const created = await database.selectFrom('campaign_posts').selectAll().where('uuid', '=', postUuid).executeTakeFirstOrThrow()
    return postRow(created)
  }

  async movePost(campaignId: number, id: number, scheduledAt: string, position = 0): Promise<CampaignPostView> {
    return await database.transaction((tx: typeof database) => {
      this.assertEditablePost(tx, campaignId, id, campaignErrors.moveQueued)
      const updated = tx.updateTable('campaign_posts').set({
        scheduled_at: sqliteTimestamp(scheduledAt), position: Math.max(0, Math.round(position)), updated_at: now(),
      }).where('id', '=', id).returningAll().executeTakeFirstOrThrow()
      return postRow(updated)
    }, sqliteWriteOptions())
  }

  async removePost(campaignId: number, id: number): Promise<void> {
    await database.transaction((tx: typeof database) => {
      this.assertEditablePost(tx, campaignId, id, campaignErrors.removeQueued)
      tx.deleteFrom('campaign_posts').where('id', '=', id).execute()
      tx.updateTable('launch_campaigns').set({ updated_at: now() }).where('id', '=', campaignId).execute()
    }, sqliteWriteOptions())
  }

  private assertEditablePost(tx: typeof database, campaignId: number, id: number, queuedError: string): void {
    const existing = tx.selectFrom('campaign_posts').select('post_id').where('id', '=', id)
      .where('launch_campaign_id', '=', campaignId).executeTakeFirst()
    if (!existing) throw new Error(campaignErrors.postMissing)
    if (existing.post_id) throw new Error(queuedError)
  }

  async generate(id: number, input: { count?: number, providers?: SocialProvider[], direction?: string, strategy?: CampaignAIStrategy }): Promise<{
    posts: CampaignPostView[]
    mode: 'ai' | 'template'
    assistant: string
    provider: string
    model?: string
    promptAdjusted: boolean
    usage?: { promptTokens: number, completionTokens: number, totalTokens: number }
  }> {
    const { campaign, posts: existingPosts } = await this.get(id)
    const count = Math.max(3, Math.min(18, Math.round(input.count || 8)))
    const providers = normalizeProviders(input.providers)
    if (!providers.length) throw new Error(campaignErrors.channelRequired)

    const fallback = buildCampaignFallbackPlan(campaign, count, providers, input.strategy, existingPosts)
    const plan = await campaignAI.plan({
      campaign: {
        name: campaign.name,
        objective: campaign.objective,
        audience: campaign.audience,
        tone: campaign.tone,
        startDate: campaign.startDate,
        endDate: campaign.endDate,
        existingPosts: existingPosts.map(post => ({
          title: post.title,
          pillar: post.pillar,
          scheduledAt: post.scheduledAt,
        })),
      },
      count,
      providers,
      direction: input.direction,
      strategy: input.strategy,
      fallback,
    })

    const usedBodies = new Set(existingPosts.map(post => post.body.trim().toLowerCase()))
    const suggestions = plan.suggestions.slice(0, count).map((suggestion) => ({
      ...suggestion,
      providers: normalizeProviders(suggestion.providers).filter(provider => providers.includes(provider)),
      body: fitCampaignBody(suggestion.body, providers),
    })).filter((suggestion) => {
      const body = suggestion.body?.trim().toLowerCase()
      if (!suggestion.title?.trim() || !body || !suggestion.providers.length || usedBodies.has(body)) return false
      usedBodies.add(body)
      return true
    })
    for (const suggestion of fallback) {
      if (suggestions.length >= count) break
      if (usedBodies.has(suggestion.body.trim().toLowerCase())) continue
      usedBodies.add(suggestion.body.trim().toLowerCase())
      suggestions.push(suggestion)
    }

    const campaignDays = Math.max(0, Math.floor((Date.parse(campaign.endDate) - Date.parse(campaign.startDate)) / 86400000))
    const timestamp = now()
    const rows = suggestions.slice(0, count).map((suggestion, index) => ({
      uuid: uuid(),
      launch_campaign_id: id,
      post_id: null,
      title: suggestion.title.trim().slice(0, 160),
      body: suggestion.body.trim().slice(0, 4000),
      providers: JSON.stringify(suggestion.providers.length ? suggestion.providers : providers),
      pillar: CAMPAIGN_PILLARS.includes(suggestion.pillar) ? suggestion.pillar : 'story',
      status: 'idea',
      scheduled_at: scheduleFromOffset(campaign.startDate, Math.min(campaignDays, suggestion.offsetDays), suggestion.time),
      position: index,
      created_at: timestamp,
      updated_at: timestamp,
    }))
    if (!rows.length) throw new Error(campaignErrors.noDrafts)

    await database.insertInto('campaign_posts').values(rows).execute()
    const created = await database
      .selectFrom('campaign_posts')
      .selectAll()
      .where('uuid', 'in', rows.map(row => row.uuid))
      .orderBy('position', 'asc')
      .execute()
    await database.updateTable('launch_campaigns').set({ updated_at: timestamp }).where('id', '=', id).execute()
    return {
      posts: created.map(postRow),
      mode: plan.mode,
      assistant: plan.assistant,
      provider: plan.provider,
      model: plan.model,
      promptAdjusted: plan.promptAdjusted,
      usage: plan.usage,
    }
  }

  /** Validate the whole plan, then commit the queue, post links, and campaign together. */
  async activate(id: number): Promise<{ queued: number, skipped: number, errors: string[] }> {
    const { campaign, posts } = this.readCampaign(id)
    let skipped = 0
    const errors: string[] = []
    const ready: Array<{
      item: CampaignPostView
      schedule: string
      write: Awaited<ReturnType<typeof postQueue.prepareSave>>
    }> = []

    for (const item of posts) {
      if (item.postId || item.status === 'skipped') {
        skipped++
        continue
      }
      const problems: string[] = []
      if (item.status !== 'ready')
        problems.push(campaignErrors.idea)
      let schedule: string | undefined
      try {
        schedule = zonedTimestampToUtc(item.scheduledAt, campaign.timezone)
        if (schedule <= now()) problems.push(campaignErrors.past)
      }
      catch (error) {
        problems.push(publicMessage(error))
      }
      if (item.providers.includes('instagram'))
        problems.push(campaignErrors.instagramImage)
      if (schedule && !problems.length) {
        try {
          const write = await postQueue.prepareSave({ text: item.body, title: item.title, providers: item.providers, scheduledAt: schedule })
          ready.push({ item, schedule, write })
        }
        catch (error) {
          problems.push(publicMessage(error))
        }
      }
      if (problems.length)
        errors.push(`${item.title}: ${problems.join('; ')}`)
    }

    if (errors.length || !ready.length)
      return { queued: 0, skipped, errors }

    try {
      return await database.transaction((tx: typeof database) => {
        // Queue preparation yields. Recheck the reviewed plan under the write
        // lock so an edit or another activation cannot invalidate it.
        const current = this.readCampaign(id, tx)
        if (current.campaign.uuid !== campaign.uuid || current.campaign.status !== campaign.status
          || current.campaign.timezone !== campaign.timezone || JSON.stringify(current.posts) !== JSON.stringify(posts))
          return { queued: 0, skipped, errors: [campaignErrors.changed] }

        const at = now()
        const expired = ready.filter(({ schedule }) => schedule <= at)
        if (expired.length)
          return { queued: 0, skipped, errors: expired.map(({ item }) => `${item.title}: ${campaignErrors.past}`) }

        for (const { item, write } of ready) {
          const { postId } = write(tx)
          tx.updateTable('campaign_posts').set({ post_id: postId, status: 'queued', updated_at: at }).where('id', '=', item.id).execute()
        }
        tx.updateTable('launch_campaigns').set({ status: 'active', updated_at: at }).where('id', '=', id).execute()
        return { queued: ready.length, skipped, errors: [] }
      }, sqliteWriteOptions())
    }
    catch (error) {
      const message = publicMessage(error)
      return { queued: 0, skipped, errors: [workspaceText('workspace.campaignErrors.nothingQueued', { message })] }
    }
  }
}

export const campaigns = new CampaignService()
