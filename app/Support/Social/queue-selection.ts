export interface ScheduledSelection {
  id: number
  scheduledAt: string
}

export type ScheduleDestination = { days: number } | { date: string }

export const MAX_QUEUE_SELECTION = 50
