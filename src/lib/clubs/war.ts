import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { readGame, abandonWaitingRoom } from '@/lib/chess/supabase-game-store'
import { asApiError } from '@/lib/chess/http'
import type { RoomSession } from '@/lib/chess/types'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ClubError, translateClubError } from '@/lib/clubs/errors'
import { isClubEmblem } from '@/lib/clubs/rules'
import type { ClubEmblem } from '@/lib/clubs/rules'
import { WAR_CHALLENGE_TEMPLATES, warWindow } from '@/lib/clubs/rules'
import { resolveClubViewer, type ClubViewer } from '@/lib/clubs/service'
import type {
  ClubRole,
  ClubSummary,
  WarChallenge,
  WarContributor,
  WarMatchStatus,
  WarMatchView,
  WarOverview,
  WarQueueView,
  WarStanding,
  WarState,
  WarStateResponse,
  WarStatus,
} from '@/lib/clubs/types'

/**
 * The monthly war: grouping, queue, room hand-off and scoring.
 *
 * The design is deliberately small on the wire. The browser asks for one "war state";
 * the service advances the calendar (forming groups at the start, finalising at the
 * end), harvests finished games into scores, and answers with everything the war page
 * draws. A queue refresh is the same call with a challenge.
 *
 * A matched room is a normal private chess room. The player whose search completed
 * creates it as white and receives their seat in that same response; the opponent
 * polls, sees the room, and joins it as black. This is what keeps two players from
 * being handed one room each: only one side ever creates.
 */

const QUEUE_TTL_MS = 70_000
const MATCH_NO_SHOW_MS = 15 * 60 * 1000

interface WarRow {
  id: string
  month_key: string
  name: string
  status: WarStatus
  starts_at: string
  ends_at: string
  grouped_at: string | null
  finalized_at: string | null
}

interface ChallengeRow {
  id: string
  war_id: string
  name: string
  category: 'bullet' | 'blitz' | 'rapid'
  time_control_ms: number
  increment_ms: number
  win_points: number
  draw_points: number
  loss_points: number
  is_active: boolean
}

interface GroupRow {
  id: string
  war_id: string
  name: string
}

interface GroupMemberRow {
  group_id: string
  war_id: string
  club_id: string
  seed: number
}

interface ScoreRow {
  id: string
  war_id: string
  group_id: string
  club_id: string
  points: number
  wins: number
  draws: number
  losses: number
  matches_played: number
  place: number | null
  rating_delta: number | null
}

interface ClubRow {
  id: string
  name: string
  tag: string
  description: string
  emblem: string
  leader_profile_id: string
  rating: number
  wars_played: number
  created_at: string
  disbanded_at: string | null
}

interface QueueRow {
  id: string
  war_id: string
  challenge_id: string
  profile_id: string
  club_id: string
  group_id: string
  status: 'waiting' | 'matched' | 'cancelled'
  match_id: string | null
  joined_at: string
  expires_at: string
}

interface MatchRow {
  id: string
  war_id: string
  group_id: string
  challenge_id: string
  white_profile_id: string
  black_profile_id: string
  white_club_id: string
  black_club_id: string
  white_username: string
  black_username: string
  status: WarMatchStatus
  room_id: string | null
  result: 'white' | 'black' | 'draw' | null
  white_score: number
  black_score: number
  created_at: string
  started_at: string | null
  settled_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
}

function requireClubDb() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ClubError(503, 'INTERNAL_ERROR', 'اتصال به دیتابیس برقرار نیست.')
  }
  return admin
}

function table(name: string): any {
  return requireClubDb().from(name as never) as never
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (requireClubDb().rpc as any)(name, args)
  if (error) throw error
  return data as T
}

async function countRows(query: any): Promise<number> {
  const { count, error } = await query
  if (error) throw error
  return Number(count ?? 0)
}

function toWarOverview(row: WarRow): WarOverview {
  return {
    id: row.id,
    monthKey: row.month_key,
    name: row.name,
    status: row.status,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    groupedAt: row.grouped_at,
  }
}

function toChallenge(row: ChallengeRow): WarChallenge {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    timeControlMs: Number(row.time_control_ms),
    incrementMs: Number(row.increment_ms),
    winPoints: Number(row.win_points),
    drawPoints: Number(row.draw_points),
    lossPoints: Number(row.loss_points),
    isActive: row.is_active,
  }
}

function nextWarWindow(monthKey: string): { name: string; startsAt: string; endsAt: string } {
  const [year, month] = monthKey.split('-').map(Number)
  const next = warWindow(new Date(Date.UTC(year, month, 1)))
  return {
    name: next.name,
    startsAt: next.startsAt.toISOString(),
    endsAt: next.endsAt.toISOString(),
  }
}

async function seedChallenges(warId: string): Promise<void> {
  const rows = WAR_CHALLENGE_TEMPLATES.map((challenge) => ({
    war_id: warId,
    name: challenge.name,
    category: challenge.category,
    time_control_ms: challenge.timeControlMs,
    increment_ms: challenge.incrementMs,
    win_points: challenge.winPoints,
    draw_points: challenge.drawPoints,
    loss_points: challenge.lossPoints,
    is_active: true,
  }))
  const { error } = await table('club_war_challenges').upsert(rows as never, {
    onConflict: 'war_id,name',
    ignoreDuplicates: true,
  })
  if (error) throw error

  const { data: existing, error: existingError } = await table('club_war_challenges')
    .select('id, name')
    .eq('war_id', warId)
  if (existingError) throw existingError
  const wanted = new Set(WAR_CHALLENGE_TEMPLATES.map((challenge) => challenge.name))
  const staleIds = ((existing ?? []) as { id: string; name: string }[])
    .filter((row) => !wanted.has(row.name))
    .map((row) => row.id)
  if (staleIds.length === 0) return
  const { error: staleError } = await table('club_war_challenges')
    .update({ is_active: false } as never)
    .in('id', staleIds)
  if (staleError) throw staleError
}

async function advanceWar(war: WarRow, now: Date): Promise<WarRow> {
  let current = war
  const nowMs = now.getTime()
  const startsMs = new Date(war.starts_at).getTime()
  const endsMs = new Date(war.ends_at).getTime()

  if (nowMs >= endsMs) {
    if (current.status !== 'finished') {
      try {
        await rpc('finalize_club_war', { p_war_id: current.id })
      } catch (error: unknown) {
        console.warn('[clubs] could not finalise war', current.id, error)
      }
    }
  } else if (nowMs >= startsMs) {
    if (current.status === 'upcoming') {
      const { data, error } = await table('club_wars')
        .update({ status: 'active' } as never)
        .eq('id', current.id)
        .select('*')
        .maybeSingle()
      if (error) throw error
      if (data) current = data as WarRow
    }
    if (!current.grouped_at) {
      try {
        await rpc('form_club_war_groups', { p_war_id: current.id })
      } catch (error: unknown) {
        // A war with fewer than two opted-in clubs has no groups and is not an
        // error; the function says so. Anything else is worth a line in the log but
        // still must not take the war page down.
        console.warn('[clubs] group formation skipped', current.id, error)
      }
    }
  }

  const { data, error } = await table('club_wars')
    .select('*')
    .eq('id', current.id)
    .maybeSingle()
  if (error) throw error
  return (data as WarRow | null) ?? current
}

/**
 * The war for the current calendar month, created and advanced on read.
 *
 * There is no cron in this project, and a monthly event does not need one: the first
 * page view after the first of the month is what opens the war, and the same view after
 * day seven is what closes it. Every step is idempotent, so a hundred visitors at once
 * are still one war.
 */
export async function ensureCurrentWar(now = new Date()): Promise<WarRow> {
  const window = warWindow(now)
  let { data, error } = await table('club_wars')
    .select('*')
    .eq('month_key', window.monthKey)
    .maybeSingle()
  if (error) throw error

  if (!data) {
    await table('club_wars').upsert(
      {
        month_key: window.monthKey,
        name: window.name,
        status: 'upcoming',
        starts_at: window.startsAt.toISOString(),
        ends_at: window.endsAt.toISOString(),
      } as never,
      { onConflict: 'month_key', ignoreDuplicates: true },
    )
    const reload = await table('club_wars')
      .select('*')
      .eq('month_key', window.monthKey)
      .maybeSingle()
    if (reload.error) throw reload.error
    data = reload.data
  }

  if (!data) {
    throw new ClubError(503, 'INTERNAL_ERROR', 'جنگ این ماه ساخته نشد.')
  }

  const war = data as WarRow
  await seedChallenges(war.id)
  return advanceWar(war, now)
}

async function cancelMatch(matchId: string, reason: string): Promise<void> {
  const { error } = await table('club_war_matches')
    .update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancel_reason: reason,
    } as never)
    .eq('id', matchId)
    .neq('status', 'finished')
  if (error) throw error
}

/**
 * Reads the games behind open war matches and records the ones that have ended.
 *
 * The room is authoritative; this function never guesses a result from clocks or
 * move counts. An aborted opening is not a draw for war purposes: both sides get
 * their pairing back rather than a point they did not play for.
 */
export async function settleFinishedMatches(warId: string): Promise<void> {
  const { data, error } = await table('club_war_matches')
    .select('*')
    .eq('war_id', warId)
    .in('status', ['matched', 'playing'])
    .order('created_at', { ascending: true })
    .limit(100)
  if (error) throw error

  const matches = (data ?? []) as MatchRow[]
  for (const match of matches) {
    const ageMs = Date.now() - new Date(match.created_at).getTime()

    if (!match.room_id) {
      if (ageMs > MATCH_NO_SHOW_MS) await cancelMatch(match.id, 'room_missing')
      continue
    }

    const game = await readGame(match.room_id).catch((readError: unknown) => {
      console.warn('[clubs] could not read war room', match.room_id, readError)
      return null
    })

    if (!game) {
      if (ageMs > MATCH_NO_SHOW_MS) await cancelMatch(match.id, 'room_missing')
      continue
    }

    if (game.status === 'waiting') {
      if (ageMs > MATCH_NO_SHOW_MS) {
        await cancelMatch(match.id, 'opponent_no_show')
        await abandonWaitingRoom(
          match.room_id,
          `club-war:${match.id}:white`,
        ).catch(() => undefined)
      }
      continue
    }

    if (game.status === 'active') continue

    if ((game.draw_reason ?? '').startsWith('aborted')) {
      await cancelMatch(match.id, 'aborted')
      continue
    }

    let result: 'white' | 'black' | 'draw' = 'draw'
    if (game.winner === 'white' || game.winner === 'black') {
      result = game.winner
    }

    try {
      await rpc('record_club_war_result', {
        p_match_id: match.id,
        p_result: result,
      })
    } catch (settleError: unknown) {
      console.warn('[clubs] could not settle war match', match.id, settleError)
    }
  }
}

async function fetchClubsMap(ids: string[]): Promise<Map<string, ClubRow>> {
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

interface ContributionMatchRow {
  white_club_id: string
  white_profile_id: string
  black_club_id: string
  black_profile_id: string
  white_score: number
  black_score: number
  result: 'white' | 'black' | 'draw' | null
}

interface ContributionStat {
  clubId: string
  profileId: string
  points: number
  wins: number
  draws: number
  matchesPlayed: number
}

async function fetchContributors(
  warId: string,
  groupId: string,
  clubIds: string[],
): Promise<WarContributor[]> {
  if (clubIds.length === 0) return []

  const [memberResult, matchResult] = await Promise.all([
    table('club_members').select('club_id, profile_id').in('club_id', clubIds),
    table('club_war_matches')
      .select(
        'white_club_id, white_profile_id, black_club_id, black_profile_id, white_score, black_score, result',
      )
      .eq('war_id', warId)
      .eq('group_id', groupId)
      .eq('status', 'finished'),
  ])
  if (memberResult.error) throw memberResult.error
  if (matchResult.error) throw matchResult.error

  const memberRows = (memberResult.data ?? []) as {
    club_id: string
    profile_id: string
  }[]
  const matchRows = (matchResult.data ?? []) as ContributionMatchRow[]

  const profileIds = new Set<string>()
  for (const member of memberRows) profileIds.add(member.profile_id)
  for (const match of matchRows) {
    profileIds.add(match.white_profile_id)
    profileIds.add(match.black_profile_id)
  }
  if (profileIds.size === 0) return []

  const { data: profileData, error: profileError } = await table('profiles')
    .select('id, username, rating')
    .in('id', Array.from(profileIds))
  if (profileError) throw profileError
  const profiles = new Map(
    ((profileData ?? []) as { id: string; username: string; rating: number }[]).map(
      (profile) => [profile.id, profile],
    ),
  )

  const stats = new Map<string, ContributionStat>()
  const statKey = (profileId: string, clubId: string) => `${profileId}:${clubId}`
  const ensureStat = (profileId: string, clubId: string) => {
    const key = statKey(profileId, clubId)
    let stat = stats.get(key)
    if (!stat) {
      stat = {
        clubId,
        profileId,
        points: 0,
        wins: 0,
        draws: 0,
        matchesPlayed: 0,
      }
      stats.set(key, stat)
    }
    return stat
  }

  for (const member of memberRows) ensureStat(member.profile_id, member.club_id)
  for (const match of matchRows) {
    const white = ensureStat(match.white_profile_id, match.white_club_id)
    const black = ensureStat(match.black_profile_id, match.black_club_id)
    white.points += Number(match.white_score ?? 0)
    black.points += Number(match.black_score ?? 0)
    white.matchesPlayed += 1
    black.matchesPlayed += 1
    if (match.result === 'white') white.wins += 1
    else if (match.result === 'black') black.wins += 1
    else if (match.result === 'draw') {
      white.draws += 1
      black.draws += 1
    }
  }

  const byClub = new Map<string, WarContributor[]>()
  for (const stat of stats.values()) {
    const profile = profiles.get(stat.profileId)
    if (!profile) continue
    const rows = byClub.get(stat.clubId) ?? []
    rows.push({
      clubId: stat.clubId,
      profileId: stat.profileId,
      username: profile.username,
      rating: Number(profile.rating ?? 1200),
      points: stat.points,
      wins: stat.wins,
      draws: stat.draws,
      matchesPlayed: stat.matchesPlayed,
    })
    byClub.set(stat.clubId, rows)
  }

  return clubIds.flatMap((clubId) => {
    const rows = byClub.get(clubId) ?? []
    rows.sort(
      (left, right) =>
        right.points - left.points ||
        right.wins - left.wins ||
        right.rating - left.rating ||
        left.username.localeCompare(right.username, 'fa'),
    )
    return rows.slice(0, 5)
  })
}

function toMatchView(
  row: MatchRow,
  clubs: Map<string, ClubRow>,
  challengeName: string,
  viewerProfileId: string | null,
): WarMatchView {
  const whiteClub = clubs.get(row.white_club_id)
  const blackClub = clubs.get(row.black_club_id)
  return {
    id: row.id,
    status: row.status,
    challengeId: row.challenge_id,
    challengeName,
    white: {
      profileId: row.white_profile_id,
      username: row.white_username,
      clubId: row.white_club_id,
      clubName: whiteClub?.name ?? 'باشگاه',
      clubTag: whiteClub?.tag ?? '',
    },
    black: {
      profileId: row.black_profile_id,
      username: row.black_username,
      clubId: row.black_club_id,
      clubName: blackClub?.name ?? 'باشگاه',
      clubTag: blackClub?.tag ?? '',
    },
    roomId: row.room_id,
    result: row.result,
    whiteScore: Number(row.white_score ?? 0),
    blackScore: Number(row.black_score ?? 0),
    myColor:
      viewerProfileId === null
        ? null
        : row.white_profile_id === viewerProfileId
          ? 'white'
          : row.black_profile_id === viewerProfileId
            ? 'black'
            : null,
    createdAt: row.created_at,
    settledAt: row.settled_at,
  }
}

async function myClubView(
  viewer: ClubViewer | null,
): Promise<{
  membership: { clubId: string; role: ClubRole } | null
  club: (ClubSummary & { role: ClubRole; warEnabled: boolean }) | null
}> {
  if (!viewer) return { membership: null, club: null }

  const { data: memberData, error: memberError } = await table('club_members')
    .select('club_id, role')
    .eq('profile_id', viewer.profileId)
    .maybeSingle()
  if (memberError) throw memberError
  const member = memberData as { club_id: string; role: ClubRole } | null
  if (!member) return { membership: null, club: null }

  const { data: clubData, error: clubError } = await table('clubs')
    .select('*')
    .eq('id', member.club_id)
    .maybeSingle()
  if (clubError) throw clubError
  const club = clubData as ClubRow | null
  if (!club || club.disbanded_at) return { membership: null, club: null }

  const [memberCount, settingsResult, leaderResult, scoreResult] =
    await Promise.all([
      countRows(
        table('club_members')
          .select('id', { count: 'exact', head: true })
          .eq('club_id', club.id),
      ),
      table('club_war_settings')
        .select('enabled')
        .eq('club_id', club.id)
        .maybeSingle(),
      table('profiles')
        .select('username')
        .eq('id', club.leader_profile_id)
        .maybeSingle(),
      table('club_war_scores').select('points').eq('club_id', club.id),
    ])

  if (settingsResult.error) throw settingsResult.error
  if (leaderResult.error) throw leaderResult.error
  if (scoreResult.error) throw scoreResult.error

  return {
    membership: { clubId: member.club_id, role: member.role },
    club: {
      id: club.id,
      name: club.name,
      tag: club.tag,
      description: club.description ?? '',
      emblem: (isClubEmblem(club.emblem) ? club.emblem : 'bolt') as ClubEmblem,
      rating: Number(club.rating ?? 1000),
      warsPlayed: Number(club.wars_played ?? 0),
      warPoints: ((scoreResult.data ?? []) as { points: number }[]).reduce(
        (total, score) => total + Number(score.points ?? 0),
        0,
      ),
      memberCount,
      leaderUsername:
        (leaderResult.data as { username?: string } | null)?.username ?? null,
      createdAt: club.created_at,
      isMine: true,
      role: member.role,
      warEnabled: Boolean(
        (settingsResult.data as { enabled?: boolean } | null)?.enabled,
      ),
    },
  }
}

async function buildWarState(
  request: Request,
  war: WarRow,
  now: Date,
): Promise<WarState> {
  const [viewer, , challengeResult] = await Promise.all([
    resolveClubViewer(request, { required: false }),
    settleFinishedMatches(war.id),
    table('club_war_challenges')
      .select('*')
      .eq('war_id', war.id)
      .order('created_at', { ascending: true }),
  ])
  const { data: challengeData, error: challengeError } = challengeResult
  if (challengeError) throw challengeError
  const allChallenges = (challengeData ?? []) as ChallengeRow[]
  const challenges = allChallenges.filter((challenge) => challenge.is_active).map(toChallenge)
  const challengeNames = new Map(
    allChallenges.map((challenge) => [challenge.id, challenge.name]),
  )

  const { membership, club: myClub } = await myClubView(viewer)

  let group: GroupRow | null = null
  let standings: WarStanding[] = []
  let recentMatches: WarMatchView[] = []
  let groupClubs = new Map<string, ClubRow>()
  let contributors: WarContributor[] = []

  if (membership) {
    const { data: groupMemberData, error: groupMemberError } = await table(
      'club_war_group_members',
    )
      .select('group_id, war_id, club_id, seed')
      .eq('war_id', war.id)
      .eq('club_id', membership.clubId)
      .maybeSingle()
    if (groupMemberError) throw groupMemberError
    const groupMember = groupMemberData as GroupMemberRow | null

    if (groupMember) {
      const { data: groupData, error: groupError } = await table('club_war_groups')
        .select('*')
        .eq('id', groupMember.group_id)
        .maybeSingle()
      if (groupError) throw groupError
      group = (groupData as GroupRow | null) ?? null
    }
  }

  if (group) {
    const [scoreResult, matchResult] = await Promise.all([
      table('club_war_scores')
        .select('*')
        .eq('war_id', war.id)
        .eq('group_id', group.id)
        .order('points', { ascending: false })
        .order('wins', { ascending: false })
        .order('draws', { ascending: false })
        .order('updated_at', { ascending: true }),
      table('club_war_matches')
        .select('*')
        .eq('war_id', war.id)
        .eq('group_id', group.id)
        .eq('status', 'finished')
        .order('settled_at', { ascending: false })
        .limit(12),
    ])
    if (scoreResult.error) throw scoreResult.error
    if (matchResult.error) throw matchResult.error

    const scores = (scoreResult.data ?? []) as ScoreRow[]
    const matchRows = (matchResult.data ?? []) as MatchRow[]

    const [clubs, warContributors] = await Promise.all([
      fetchClubsMap([
        ...scores.map((score) => score.club_id),
        ...matchRows.flatMap((match) => [match.white_club_id, match.black_club_id]),
      ]),
      fetchContributors(
        war.id,
        group.id,
        scores.map((score) => score.club_id),
      ),
    ])
    groupClubs = clubs
    contributors = warContributors

    standings = scores.map((score, index) => {
      const club = groupClubs.get(score.club_id)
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
        ratingDelta: score.rating_delta === null ? null : Number(score.rating_delta),
        isMine: membership?.clubId === score.club_id,
      }
    })

    recentMatches = matchRows.map((match) =>
      toMatchView(
        match,
        groupClubs,
        challengeNames.get(match.challenge_id) ?? 'چالش',
        viewer?.profileId ?? null,
      ),
    )
  }

  let myQueue: WarQueueView | null = null
  if (viewer && group) {
    const { data: queueData, error: queueError } = await table('club_war_queue')
      .select('*')
      .eq('war_id', war.id)
      .eq('profile_id', viewer.profileId)
      .eq('status', 'waiting')
      .gt('expires_at', now.toISOString())
      .order('joined_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (queueError) throw queueError
    const queue = queueData as QueueRow | null
    if (queue) {
      const position = await countRows(
        table('club_war_queue')
          .select('id', { count: 'exact', head: true })
          .eq('war_id', war.id)
          .eq('challenge_id', queue.challenge_id)
          .eq('group_id', queue.group_id)
          .eq('status', 'waiting')
          .lt('joined_at', queue.joined_at),
      )
      myQueue = {
        id: queue.id,
        challengeId: queue.challenge_id,
        joinedAt: queue.joined_at,
        expiresAt: queue.expires_at,
        position: position + 1,
      }
    }
  }

  let myMatch: WarMatchView | null = null
  if (viewer) {
    const { data: myMatchData, error: myMatchError } = await table('club_war_matches')
      .select('*')
      .eq('war_id', war.id)
      .in('status', ['matched', 'playing'])
      .or(
        `white_profile_id.eq.${viewer.profileId},black_profile_id.eq.${viewer.profileId}`,
      )
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (myMatchError) throw myMatchError
    const match = myMatchData as MatchRow | null
    if (match) {
      const map = await fetchClubsMap([match.white_club_id, match.black_club_id])
      myMatch = toMatchView(
        match,
        map,
        challengeNames.get(match.challenge_id) ?? 'چالش',
        viewer.profileId,
      )
    }
  }

  let blockReason: string | null = null
  if (!viewer) {
    blockReason = 'برای شرکت در جنگ باید وارد حساب کاربری شوی.'
  } else if (!myClub) {
    blockReason = 'برای شرکت در جنگ باید عضو یک باشگاه باشی.'
  } else if (war.status === 'upcoming') {
    blockReason = 'جنگ این ماه هنوز شروع نشده است.'
  } else if (war.status === 'finished') {
    blockReason = 'جنگ این ماه تمام شده است. ماه بعد دوباره برگرد.'
  } else if (!myClub.warEnabled) {
    blockReason = 'مدیر باشگاه هنوز گزینهٔ جنگ را فعال نکرده است.'
  } else if (!group && !war.grouped_at) {
    blockReason = 'گروه‌بندی هنوز انجام نشده است. با فعال‌شدن دست‌کم دو باشگاه، گروه‌ها ساخته می‌شوند.'
  } else if (!group) {
    blockReason = 'باشگاه تو در گروه‌بندی این ماه نبود. از ماه بعد شرکت کن.'
  }

  const next = nextWarWindow(war.month_key)

  return {
    now: now.toISOString(),
    viewer: viewer ? { username: viewer.username, profileId: viewer.profileId } : null,
    war: toWarOverview(war),
    challenges,
    myClub,
    myGroup: group
      ? { id: group.id, name: group.name, standings }
      : null,
    myQueue,
    myMatch,
    contributors,
    recentMatches,
    nextWar: next,
    canQueue: Boolean(viewer && myClub?.warEnabled && group && !myMatch && blockReason === null),
    blockReason: myMatch ? null : blockReason,
  }
}

export async function getWarState(request: Request): Promise<WarState> {
  const now = new Date()
  const war = await ensureCurrentWar(now)
  return buildWarState(request, war, now)
}

export async function joinWarQueue(
  request: Request,
  challengeId: string,
): Promise<WarStateResponse> {
  const viewer = await resolveClubViewer(request, { required: true })
  if (!viewer) throw new ClubError(401, 'NO_SESSION', 'برای این کار باید وارد حساب کاربری شوی.')

  const now = new Date()
  const war = await ensureCurrentWar(now)

  let queueResult: {
    status: 'waiting' | 'matched'
    matchId?: string
    existing?: boolean
  }
  try {
    queueResult = await rpc('enqueue_club_war', {
      p_war_id: war.id,
      p_challenge_id: challengeId,
      p_profile_id: viewer.profileId,
    })
  } catch (error: unknown) {
    throw translateClubError(error)
  }

  if (queueResult.status === 'matched' && queueResult.matchId && !queueResult.existing) {
    // This request completed the search, so it owns the white seat and the one room
    // creation. The opponent learns the room id from their next poll and joins it.
    const { data: matchData, error: matchError } = await table('club_war_matches')
      .select('*')
      .eq('id', queueResult.matchId)
      .maybeSingle()
    if (matchError) throw matchError
    const match = matchData as MatchRow | null
    if (!match) throw new ClubError(409, 'MATCH_NOT_FOUND', 'بازی ساخته نشد.')

    const { data: challengeData, error: challengeError } = await table(
      'club_war_challenges',
    )
      .select('*')
      .eq('id', match.challenge_id)
      .maybeSingle()
    if (challengeError) throw challengeError
    const challenge = challengeData as ChallengeRow | null
    if (!challenge) throw new ClubError(409, 'CHALLENGE_NOT_FOUND', 'چالش پیدا نشد.')

    let session: RoomSession | null = null
    let roomId: string | null = null
    try {
      const created = await getSupabaseRoomService().createRoom({
        name: viewer.username,
        timeControlMs: Number(challenge.time_control_ms),
        incrementMs: Number(challenge.increment_ms),
        clientId: `club-war:${match.id}:white`,
        matchmakingOpen: false,
      })
      roomId = created.snapshot.roomId
      session = created.session
    } catch (error: unknown) {
      const apiError = asApiError(error)
      console.warn('[clubs] could not create war room', match.id, apiError.message)
      await cancelMatch(match.id, 'room_create_failed').catch(() => undefined)
      throw new ClubError(503, 'INTERNAL_ERROR', 'ساخت تختهٔ بازی ممکن نشد. دوباره تلاش کن.')
    }

    try {
      const attached = await rpc<{ attached: boolean; roomId: string | null }>(
        'club_war_attach_room',
        {
          p_match_id: match.id,
          p_profile_id: viewer.profileId,
          p_room_id: roomId,
        },
      )
      if (!attached.attached) {
        await abandonWaitingRoom(roomId, `club-war:${match.id}:white`).catch(
          () => undefined,
        )
        throw new ClubError(
          409,
          'MATCH_NOT_OPEN',
          'این بازی قبلاً باز شده است؛ صفحه را تازه کن.',
        )
      }
    } catch (error: unknown) {
      await abandonWaitingRoom(roomId, `club-war:${match.id}:white`).catch(
        () => undefined,
      )
      throw translateClubError(error)
    }

    const state = await buildWarState(request, war, now)
    return { ...state, session }
  }

  const state = await buildWarState(request, war, now)
  return { ...state, session: null }
}

export async function leaveWarQueue(
  request: Request,
  challengeId: string,
): Promise<WarState> {
  const viewer = await resolveClubViewer(request, { required: true })
  if (!viewer) throw new ClubError(401, 'NO_SESSION', 'برای این کار باید وارد حساب کاربری شوی.')

  const now = new Date()
  const war = await ensureCurrentWar(now)
  try {
    await rpc('dequeue_club_war', {
      p_war_id: war.id,
      p_challenge_id: challengeId,
      p_profile_id: viewer.profileId,
    })
  } catch (error: unknown) {
    throw translateClubError(error)
  }
  return buildWarState(request, war, now)
}

/**
 * Gives the black side its seat in a room the white side already created.
 *
 * White is refused on purpose: its seat exists only in the response to the search
 * that created the room, the same way every other room on the site hands its creator
 * a token exactly once.
 */
export async function claimWarRoom(
  request: Request,
  matchId: string,
): Promise<{ session: RoomSession; roomId: string }> {
  const viewer = await resolveClubViewer(request, { required: true })
  if (!viewer) throw new ClubError(401, 'NO_SESSION', 'برای این کار باید وارد حساب کاربری شوی.')

  const { data, error } = await table('club_war_matches')
    .select('*')
    .eq('id', matchId)
    .maybeSingle()
  if (error) throw error
  const match = data as MatchRow | null
  if (!match) throw new ClubError(404, 'MATCH_NOT_FOUND', 'این بازی پیدا نشد.')

  if (match.white_profile_id !== viewer.profileId && match.black_profile_id !== viewer.profileId) {
    throw new ClubError(403, 'NOT_A_MEMBER', 'این بازی مال تو نیست.')
  }
  if (match.status === 'finished' || match.status === 'cancelled') {
    throw new ClubError(409, 'MATCH_CANCELLED', 'این بازی تمام شده است.')
  }
  if (!match.room_id) {
    throw new ClubError(409, 'MATCH_NOT_OPEN', 'هنوز تختهٔ این بازی آماده نشده است.')
  }
  if (match.white_profile_id === viewer.profileId) {
    throw new ClubError(
      409,
      'MATCH_NOT_OPEN',
      'صندلی سفید فقط در همان لحظهٔ شروع به مرورگرت داده می‌شود؛ بازی را از همان تب باز کن.',
    )
  }

  try {
    const joined = await getSupabaseRoomService().joinRoom({
      roomId: match.room_id,
      name: viewer.username,
      clientId: `club-war:${match.id}:black`,
    })
    return { session: joined.session, roomId: match.room_id }
  } catch (error: unknown) {
    const apiError = asApiError(error)
    const message =
      apiError.code === 'ROOM_FULL'
        ? 'صندلی سیاه قبلاً گرفته شده است. اگر همان مرورگری هستی که بازی را باز کرد، از فهرست بازی‌های باز ادامه بده.'
        : apiError.message
    throw new ClubError(409, 'MATCH_NOT_OPEN', message)
  }
}

export { advanceWar, buildWarState, nextWarWindow, toChallenge, toMatchView, toWarOverview }
export type {
  ChallengeRow,
  ClubRow,
  GroupMemberRow,
  GroupRow,
  MatchRow,
  QueueRow,
  ScoreRow,
  WarRow,
}
