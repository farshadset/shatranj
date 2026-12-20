/**
 * Backfill monthly arena awards for arenas that were finalized before awards
 * were persisted. Safe to run more than once: award rows ignore duplicates and
 * monthly totals are recomputed from the award ledger.
 *
 *   npx tsx scripts/backfill-arena-monthly.mts
 */
import fs from 'node:fs'

for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const match = line.match(/^(\w+)=(.*)$/)
  if (match && !process.env[match[1]]) {
    process.env[match[1]] = match[2].replace(/^"|"$/g, '')
  }
}

import { arenaCategoryForTimeControl } from '../src/lib/arena/category'
import type { ArenaCategory } from '../src/lib/arena/types'
import {
  arenaAwardPoints,
  assignArenaPlaces,
  timelineMonthKeyForIso,
} from '../src/lib/arena/timeline'
import { getSupabaseAdmin } from '../src/lib/profile/supabase-persistence'

interface ArenaRow {
  id: string
  category: ArenaCategory
  time_control_ms: number
  increment_ms: number
  ends_at: string
}

interface ParticipantRow {
  arena_id: string
  profile_id: string
  username: string
  points: number
  games_played: number
  wins: number
  draws: number
  losses: number
}

interface AwardRow {
  arena_id: string
  profile_id: string
  username: string
  category: ArenaCategory
  month_key: string
  place: number
  points: number
}

interface MonthlyScoreRow {
  profile_id: string
  category: ArenaCategory
  month_key: string
  username: string
  points: number
  firsts: number
  seconds: number
  thirds: number
  arenas: number
}

const PAGE = 1000
const CHUNK = 100

async function fetchAll<T>(
  query: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message?: string } | null }>,
): Promise<T[]> {
  const all: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1)
    if (error) throw new Error(error.message ?? String(error))
    const rows = (data ?? []) as T[]
    all.push(...rows)
    if (rows.length < PAGE) break
  }
  return all
}

function chunks<T>(rows: T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < rows.length; index += size) {
    out.push(rows.slice(index, index + size))
  }
  return out
}

async function main(): Promise<void> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('No admin client; check .env.local')

  const arenas = await fetchAll<ArenaRow>((from, to) =>
    admin
      .from('arena_events')
      .select('id, category, time_control_ms, increment_ms, ends_at')
      .not('finalized_at', 'is', null)
      .eq('is_published', true)
      .is('cancelled_at', null)
      .order('ends_at', { ascending: true })
      .range(from, to),
  )
  if (arenas.length === 0) {
    console.log('no finalized arenas')
    return
  }

  const participants: ParticipantRow[] = []
  for (const batch of chunks(arenas, CHUNK)) {
    const rows = await fetchAll<ParticipantRow>((from, to) =>
      admin
        .from('arena_participants')
        .select('arena_id, profile_id, username, points, games_played, wins, draws, losses')
        .in('arena_id', batch.map((arena) => arena.id))
        .gt('games_played', 0)
        .range(from, to),
    )
    participants.push(...rows)
  }

  const participantsByArena = new Map<string, ParticipantRow[]>()
  for (const row of participants) {
    const list = participantsByArena.get(row.arena_id)
    if (list) list.push(row)
    else participantsByArena.set(row.arena_id, [row])
  }

  const awards: AwardRow[] = []
  const combos = new Set<string>()
  for (const arena of arenas) {
    const category = arenaCategoryForTimeControl(
      Number(arena.time_control_ms),
      Number(arena.increment_ms),
    )
    const monthKey = timelineMonthKeyForIso(arena.ends_at)
    combos.add(`${monthKey}|${category}`)
    const list = participantsByArena.get(arena.id) ?? []
    const byId = new Map(list.map((row) => [row.profile_id, row]))
    for (const placement of assignArenaPlaces(
      list.map((row) => ({
        arenaId: row.arena_id,
        profileId: row.profile_id,
        username: row.username,
        points: Number(row.points),
        gamesPlayed: Number(row.games_played),
        wins: Number(row.wins),
        draws: Number(row.draws),
        losses: Number(row.losses),
      })),
    )) {
      if (placement.place > 3) continue
      const participant = byId.get(placement.profileId)
      if (!participant) continue
      awards.push({
        arena_id: arena.id,
        profile_id: participant.profile_id,
        username: participant.username,
        category,
        month_key: monthKey,
        place: placement.place,
        points: arenaAwardPoints(placement.place),
      })
    }
  }

  for (const batch of chunks(awards, 500)) {
    const { error } = await admin
      .from('arena_awards')
      .upsert(batch, { onConflict: 'arena_id,profile_id', ignoreDuplicates: true })
    if (error) throw new Error(error.message)
  }

  let monthlyRows = 0
  for (const combo of combos) {
    const [monthKey, category] = combo.split('|') as [string, ArenaCategory]
    const rows = await fetchAll<AwardRow>((from, to) =>
      admin
        .from('arena_awards')
        .select('profile_id, username, category, month_key, place, points')
        .eq('month_key', monthKey)
        .eq('category', category)
        .range(from, to),
    )

    const byProfile = new Map<string, MonthlyScoreRow>()
    for (const row of rows) {
      let score = byProfile.get(row.profile_id)
      if (!score) {
        score = {
          profile_id: row.profile_id,
          category,
          month_key: monthKey,
          username: row.username,
          points: 0,
          firsts: 0,
          seconds: 0,
          thirds: 0,
          arenas: 0,
        }
        byProfile.set(row.profile_id, score)
      }
      score.username = row.username
      score.points += Number(row.points)
      score.arenas += 1
      if (row.place === 1) score.firsts += 1
      else if (row.place === 2) score.seconds += 1
      else if (row.place === 3) score.thirds += 1
    }

    const batchRows = [...byProfile.values()]
    monthlyRows += batchRows.length
    for (const batch of chunks(batchRows, 500)) {
      const { error } = await admin
        .from('arena_monthly_scores')
        .upsert(batch, { onConflict: 'profile_id,category,month_key' })
      if (error) throw new Error(error.message)
    }
  }

  console.log(
    `backfilled ${awards.length} awards across ${arenas.length} arenas into ${monthlyRows} monthly score rows`,
  )
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
