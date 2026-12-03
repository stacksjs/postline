/**
 * Explainable personalization & ranking for Postline's unified timeline.
 *
 * Pure and deterministic over its inputs so every preference, priority level,
 * topic boost, mute rule, implicit reading/bookmark affinity, and diversity
 * damper can be unit-tested cleanly without a database.
 */

export type BlogPriority = 'favorite' | 'normal' | 'quiet' | 'muted'
export type TimelineMode = 'for_you' | 'latest' | 'saved'
export type TimelineSourceFilter = 'all' | 'blogs' | 'bluesky'

export interface TimelineRankingPreferences {
  preferredTopics: string[]
  mutedTopics: string[]
}

export interface TimelineAffinitySignals {
  /** Per-blog affinity computed from user's bookmarks, likes/dislikes, and opens. */
  blogScores: Record<string, number>
  /** Per-topic (lowercased) affinity computed from user's bookmarks and likes/dislikes. */
  topicScores: Record<string, number>
}

export interface RankableTimelineItem {
  id: string
  kind: 'blog' | 'bluesky'
  sourceId: string
  priority: BlogPriority
  title: string
  text: string
  tags: string[]
  publishedAt: string
  read: boolean
  bookmarked: boolean
  feedback: -1 | 0 | 1
  engagement?: number
}

export interface RankedTimelineResult<T extends RankableTimelineItem> {
  item: T
  score: number
  reasons: string[]
}

function ageHours(timestamp: string, nowMs: number): number {
  const iso = /Z|[+-]\d{2}:?\d{2}$/.test(timestamp) ? timestamp : `${timestamp.replace(' ', 'T')}Z`
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return 24
  return Math.max(0, (nowMs - ms) / 3_600_000)
}

function itemMatchesTopic(item: RankableTimelineItem, topicLower: string): boolean {
  if (!topicLower) return false
  if (item.tags.some(tag => tag.toLowerCase() === topicLower || tag.toLowerCase().includes(topicLower)))
    return true
  const haystack = `${item.title} ${item.text}`.toLowerCase()
  const escaped = topicLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack)
}

export function buildAffinitySignals(
  history: Array<{ sourceId: string, tags: string[], bookmarked: boolean, feedback: -1 | 0 | 1, openedCount: number }>,
): TimelineAffinitySignals {
  const blogScores: Record<string, number> = {}
  const topicScores: Record<string, number> = {}

  for (const row of history) {
    let blogDelta = 0
    let topicDelta = 0
    if (row.bookmarked) {
      blogDelta += 14
      topicDelta += 10
    }
    if (row.feedback === 1) {
      blogDelta += 20
      topicDelta += 14
    }
    else if (row.feedback === -1) {
      blogDelta -= 28
      topicDelta -= 16
    }
    if (row.openedCount > 0) {
      blogDelta += Math.min(12, row.openedCount * 4)
      topicDelta += 3
    }
    if (blogDelta !== 0)
      blogScores[row.sourceId] = Math.max(-60, Math.min(60, (blogScores[row.sourceId] || 0) + blogDelta))
    if (topicDelta !== 0) {
      for (const tag of row.tags) {
        const key = tag.toLowerCase()
        topicScores[key] = Math.max(-45, Math.min(45, (topicScores[key] || 0) + topicDelta))
      }
    }
  }

  return { blogScores, topicScores }
}

export function rankTimelineItems<T extends RankableTimelineItem>(
  items: T[],
  options: {
    mode: TimelineMode
    preferences: TimelineRankingPreferences
    affinity: TimelineAffinitySignals
    explicitSourceFilter?: boolean
    nowMs?: number
  },
): Array<RankedTimelineResult<T>> {
  const nowMs = options.nowMs ?? Date.now()
  const preferred = options.preferences.preferredTopics.map(t => t.trim()).filter(Boolean)
  const muted = options.preferences.mutedTopics.map(t => t.trim().toLowerCase()).filter(Boolean)

  const eligible = items.filter((item) => {
    if (options.mode === 'saved') return item.bookmarked
    if (!options.explicitSourceFilter && item.priority === 'muted') return false
    if (options.mode === 'for_you' && muted.some(topic => itemMatchesTopic(item, topic)))
      return false
    return true
  })

  if (options.mode === 'latest' || options.mode === 'saved') {
    return eligible
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .map(item => ({
        item,
        score: 0,
        reasons: item.priority === 'favorite' ? ['favorite'] : [],
      }))
  }

  // Personalized For You scoring.
  const scored = eligible.map((item) => {
    const hours = ageHours(item.publishedAt, nowMs)
    const halfLife = item.kind === 'blog' ? 42 : 16
    let score = (item.kind === 'blog' ? 105 : 92) * (0.5 ** (hours / halfLife))
    const reasons: string[] = []

    if (item.priority === 'favorite') {
      score += 45
      reasons.push('favorite')
    }
    else if (item.priority === 'quiet') {
      score -= 25
    }

    let topicBoost = 0
    for (const topic of preferred) {
      if (itemMatchesTopic(item, topic.toLowerCase())) {
        topicBoost += 22
        if (reasons.length < 3) reasons.push(`topic:${topic}`)
      }
    }
    score += Math.min(55, topicBoost)

    const blogAffinity = options.affinity.blogScores[item.sourceId] || 0
    score += blogAffinity
    if (blogAffinity >= 14 && !reasons.includes('favorite') && reasons.length < 3)
      reasons.push('frequent_read')

    let implicitTopicBoost = 0
    for (const tag of item.tags) {
      implicitTopicBoost += options.affinity.topicScores[tag.toLowerCase()] || 0
    }
    score += Math.max(-35, Math.min(35, implicitTopicBoost))

    if (item.feedback === 1) {
      score += 35
      if (reasons.length < 3) reasons.push('liked')
    }
    else if (item.feedback === -1) {
      score -= 120
    }

    if (item.bookmarked) score += 12
    if (item.kind === 'blog' && !item.read) {
      score += 16
      if (hours <= 24 && reasons.length === 0) reasons.push('fresh')
    }
    if (item.kind === 'bluesky' && item.engagement) {
      score += Math.min(18, Math.log10(1 + item.engagement) * 7)
    }

    return { item, score: Math.round(score * 10) / 10, reasons }
  })

  // Apply gentle source-diversity damping so one high-volume feed never buries
  // all other followed blogs in For You.
  scored.sort((a, b) => b.score - a.score || b.item.publishedAt.localeCompare(a.item.publishedAt))
  const perSourceSeen = new Map<string, number>()
  const diversified = scored.map((entry) => {
    const count = perSourceSeen.get(entry.item.sourceId) || 0
    perSourceSeen.set(entry.item.sourceId, count + 1)
    const diversityPenalty = count > 0 ? Math.min(48, count * 14) : 0
    return { ...entry, score: Math.round((entry.score - diversityPenalty) * 10) / 10 }
  })

  diversified.sort((a, b) => b.score - a.score || b.item.publishedAt.localeCompare(a.item.publishedAt))
  return diversified
}
