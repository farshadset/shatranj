import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

import { arenaCategoryForTimeControl } from './category'
import { ArenaError } from './errors'
import { reconcileExpiredArenas } from './service'
import {
  buildArenaTimeline,
  timelineMonthKeyForIso,
  timelineMonthRangeIso,
  type TimelineMonthlyScoreInput,
} from './timeline'
import type { ArenaCategory, ArenaTimeline } from './types'

interface TimelineArenaRow {
  time_control_ms: number
  increment_ms: number
}

interface TimelineMonthlyScoreRow {
  category: ArenaCategory
  profile_id: string
  username: string
  points: number
  firsts: number
  seconds: number
  thirds: number
  arenas: number
}

function requireDb() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ArenaError(503, 'INTERNAL_ERROR', 'اتصال به دیتابیس برقرار نیست.')
  }
  return admin as any
}

export async function getArenaTimeline(): Promise<ArenaTimeline> {
  const now = new Date()
  await reconcileExpiredArenas(now).catch((error: unknown) => {
    console.warn('[arena] timeline reconcile failed', error)
  })

  const db = requireDb()
  const monthKey = timelineMonthKeyForIso(now.toISOString())
  const { startIso, endIso } = timelineMonthRangeIso(now)

  const [scoresRes, arenasRes] = await Promise.all([
    db
      .from('arena_monthly_scores')
      .select('category, profile_id, username, points, firsts, seconds, thirds, arenas')
      .eq('month_key', monthKey),
    db
      .from('arena_events')
      .select('time_control_ms, increment_ms')
      .eq('is_published', true)
      .is('cancelled_at', null)
      .not('finalized_at', 'is', null)
      .gte('ends_at', startIso)
      .lt('ends_at', endIso),
  ])
  if (scoresRes.error) throw scoresRes.error
  if (arenasRes.error) throw arenasRes.error

  const arenaCounts: Partial<Record<ArenaCategory, number>> = {}
  for (const row of (arenasRes.data ?? []) as TimelineArenaRow[]) {
    const category = arenaCategoryForTimeControl(
      Number(row.time_control_ms),
      Number(row.increment_ms),
    )
    arenaCounts[category] = (arenaCounts[category] ?? 0) + 1
  }

  const scores: TimelineMonthlyScoreInput[] = (
    (scoresRes.data ?? []) as TimelineMonthlyScoreRow[]
  ).map((row) => ({
    category: row.category,
    profileId: row.profile_id,
    username: row.username,
    performancePoints: Number(row.points),
    firsts: Number(row.firsts),
    seconds: Number(row.seconds),
    thirds: Number(row.thirds),
    arenas: Number(row.arenas),
  }))

  return buildArenaTimeline({ now, arenaCounts, scores })
}
