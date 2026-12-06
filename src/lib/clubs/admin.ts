import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ClubError } from '@/lib/clubs/errors'
import { isClubEmblem } from '@/lib/clubs/rules'
import type { ClubEmblem } from '@/lib/clubs/rules'
import type {
  WarMatchView,
  WarStanding,
  WarStatus,
} from '@/lib/clubs/types'
import {
  ensureCurrentWar,
  settleFinishedMatches,
  toMatchView,
  toWarOverview,
  type ChallengeRow,
  type ClubRow,
  type GroupRow,
  type MatchRow,
  type ScoreRow,
  type WarRow,
} from '@/lib/clubs/war'

function requireClubDb() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ClubError(503, 'DATA_UNAVAILABLE', 'اتصال به دیتابیس برقرار نیست.')
  }
  return admin
}

function table(name: string): any {
  return requireClubDb().from(name as never) as never
}

async function countRows(query: any): Promise<number> {
  const { count, error } = await query
  if (error) throw error
  return Number(count ?? 0)
}

export interface AdminWarGroup {
  id: string
  name: string
  standings: WarStanding[]
}

export interface AdminWar {
  id: string
  monthKey: string
  name: string
  status: WarStatus
  startsAt: string
  endsAt: string
  groupedAt: string | null
  finalizedAt: string | null
  groups: AdminWarGroup[]
  matches: WarMatchView[]
}

export interface AdminClubsData {
  generatedAt: string
  totals: {
    clubs: number
    members: number
    optedIn: number
  }
  currentWar: AdminWar | null
  wars: AdminWar[]
}

interface GroupMemberRow {
  group_id: string
  club_id: string
}

async function clubsByIds(ids: string[]): Promise<Map<string, ClubRow>> {
  const map = new Map<string, ClubRow>()
  const unique = Array.from(new Set(ids))
  if (unique.length === 0) return map
  for (let index = 0; index < unique.length; index += 100) {
    const chunk = unique.slice(index, index + 100)
    const { data, error } = await table('clubs').select('*').in('id', chunk)
    if (error) throw error
    for (const row of (data ?? []) as ClubRow[]) map.set(row.id, row)
  }
  return map
}

async function warGroups(
  war: WarRow,
  clubMap: Map<string, ClubRow>,
): Promise<AdminWarGroup[]> {
  const { data: groupData, error: groupError } = await table('club_war_groups')
    .select('*')
    .eq('war_id', war.id)
    .order('name', { ascending: true })
  if (groupError) throw groupError
  const groups = (groupData ?? []) as GroupRow[]
  if (groups.length === 0) return []

  const { data: scoreData, error: scoreError } = await table('club_war_scores')
    .select('*')
    .eq('war_id', war.id)
    .order('points', { ascending: false })
    .order('wins', { ascending: false })
    .order('draws', { ascending: false })
    .order('updated_at', { ascending: true })
  if (scoreError) throw scoreError
  const scores = (scoreData ?? []) as ScoreRow[]

  const missing = scores
    .map((score) => score.club_id)
    .filter((clubId) => !clubMap.has(clubId))
  if (missing.length > 0) {
    const extra = await clubsByIds(missing)
    for (const [id, club] of extra) clubMap.set(id, club)
  }

  return groups.map((group) => {
    const standings: WarStanding[] = scores
      .filter((score) => score.group_id === group.id)
      .map((score, index) => {
        const club = clubMap.get(score.club_id)
        return {
          clubId: score.club_id,
          name: club?.name ?? 'باشگاه',
          tag: club?.tag ?? '',
          emblem: (club && isClubEmblem(club.emblem) ? club.emblem : 'bolt') as ClubEmblem,
          rating: Number(club?.rating ?? 1000),
          points: Number(score.points ?? 0),
          wins: Number(score.wins ?? 0),
          draws: Number(score.draws ?? 0),
          losses: Number(score.losses ?? 0),
          matchesPlayed: Number(score.matches_played ?? 0),
          place: score.place ?? index + 1,
          ratingDelta:
            score.rating_delta === null ? null : Number(score.rating_delta),
          isMine: false,
        }
      })
    return { id: group.id, name: group.name, standings }
  })
}

async function warMatches(
  war: WarRow,
  clubMap: Map<string, ClubRow>,
): Promise<WarMatchView[]> {
  const { data: challengeData, error: challengeError } = await table(
    'club_war_challenges',
  )
    .select('*')
    .eq('war_id', war.id)
  if (challengeError) throw challengeError
  const challengeNames = new Map(
    ((challengeData ?? []) as ChallengeRow[]).map((challenge) => [
      challenge.id,
      challenge.name,
    ]),
  )

  const { data, error } = await table('club_war_matches')
    .select('*')
    .eq('war_id', war.id)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw error
  const matches = (data ?? []) as MatchRow[]

  const missing = matches
    .flatMap((match) => [match.white_club_id, match.black_club_id])
    .filter((clubId) => !clubMap.has(clubId))
  if (missing.length > 0) {
    const extra = await clubsByIds(missing)
    for (const [id, club] of extra) clubMap.set(id, club)
  }

  return matches.map((match) =>
    toMatchView(
      match,
      clubMap,
      challengeNames.get(match.challenge_id) ?? 'چالش',
      null,
    ),
  )
}

async function adminWar(war: WarRow): Promise<AdminWar> {
  const { data: memberData, error: memberError } = await table(
    'club_war_group_members',
  )
    .select('group_id, club_id')
    .eq('war_id', war.id)
  if (memberError) throw memberError
  const clubIds = ((memberData ?? []) as GroupMemberRow[]).map((member) => member.club_id)
  const clubMap = await clubsByIds(clubIds)

  return {
    ...toWarOverview(war),
    finalizedAt: war.finalized_at,
    groups: await warGroups(war, clubMap),
    matches: await warMatches(war, clubMap),
  }
}

/**
 * Everything the admin war desk shows. Read-only on purpose: a war is announced and
 * scored by playing it, so an admin edit here would be a lie in a public table.
 */
export async function getAdminClubsData(): Promise<AdminClubsData> {
  const current = await ensureCurrentWar()
  await settleFinishedMatches(current.id)

  const [clubs, members, optedIn, warsResult] = await Promise.all([
    countRows(
      table('clubs')
        .select('id', { count: 'exact', head: true })
        .is('disbanded_at', null),
    ),
    countRows(
      table('club_members').select('id', { count: 'exact', head: true }),
    ),
    countRows(
      table('club_war_settings')
        .select('club_id', { count: 'exact', head: true })
        .eq('enabled', true),
    ),
    table('club_wars')
      .select('*')
      .order('starts_at', { ascending: false })
      .limit(6),
  ])
  if (warsResult.error) throw warsResult.error

  const wars = await Promise.all(
    ((warsResult.data ?? []) as WarRow[]).map((war) => adminWar(war)),
  )

  return {
    generatedAt: new Date().toISOString(),
    totals: { clubs, members, optedIn },
    currentWar: wars.find((war) => war.id === current.id) ?? null,
    wars,
  }
}
