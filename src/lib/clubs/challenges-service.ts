import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { recordModerationBlock } from '@/lib/moderation/events'
import { ClubError, translateClubError } from '@/lib/clubs/errors'
import { isClubEmblem } from '@/lib/clubs/rules'
import { validateClubChallengeInput } from '@/lib/clubs/challenges'
import type { ClubViewer } from '@/lib/clubs/service'
import type {
  ClubChallengeCategory,
  ClubChallengeClubView,
  ClubChallengeInbox,
  ClubChallengeStatus,
  ClubChallengeView,
} from '@/lib/clubs/types'

const CLUB_NOT_FOUND_MESSAGE = 'این باشگاه پیدا نشد یا منحل شده است.'

interface ChallengeRow {
  id: string
  from_club_id: string
  to_club_id: string
  created_by: string
  starts_at: string
  ends_at: string
  time_control_ms: number
  increment_ms: number
  category: ClubChallengeCategory
  description: string
  status: ClubChallengeStatus
  responded_by: string | null
  responded_at: string | null
  created_at: string
}

interface ChallengeClubRow {
  id: string
  name: string
  tag: string
  emblem: string
}

interface MembershipRow {
  club_id: string
  role: 'leader' | 'officer' | 'member'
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

async function activeClub(clubId: string): Promise<{ id: string } | null> {
  const { data, error } = await table('clubs')
    .select('id, disbanded_at')
    .eq('id', clubId)
    .maybeSingle()
  if (error) throw error
  const row = data as { id: string; disbanded_at: string | null } | null
  if (!row || row.disbanded_at) return null
  return { id: row.id }
}

async function clubsByIds(ids: string[]): Promise<Map<string, ClubChallengeClubView>> {
  const unique = Array.from(new Set(ids))
  if (unique.length === 0) return new Map()
  const { data, error } = await table('clubs')
    .select('id, name, tag, emblem')
    .in('id', unique)
  if (error) throw error
  return new Map(
    ((data ?? []) as ChallengeClubRow[]).map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        tag: row.tag,
        emblem: isClubEmblem(row.emblem) ? row.emblem : 'bolt',
      },
    ]),
  )
}

function toChallengeView(
  row: ChallengeRow,
  clubs: Map<string, ClubChallengeClubView>,
): ClubChallengeView {
  const fromClub = clubs.get(row.from_club_id) ?? {
    id: row.from_club_id,
    name: 'باشگاه',
    tag: '—',
    emblem: 'bolt' as const,
  }
  const toClub = clubs.get(row.to_club_id) ?? {
    id: row.to_club_id,
    name: 'باشگاه',
    tag: '—',
    emblem: 'bolt' as const,
  }
  return {
    id: row.id,
    fromClub,
    toClub,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timeControlMs: Number(row.time_control_ms),
    incrementMs: Number(row.increment_ms),
    category: row.category,
    description: row.description ?? '',
    status: row.status,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
  }
}

async function pendingCountForClub(clubId: string): Promise<number> {
  const { count, error } = await table('club_challenges')
    .select('id', { count: 'exact', head: true })
    .eq('to_club_id', clubId)
    .eq('status', 'pending')
  if (error) throw error
  return Number(count ?? 0)
}

export async function getClubChallengeInbox(
  viewer: ClubViewer,
  clubId: string,
): Promise<ClubChallengeInbox> {
  if (!(await activeClub(clubId))) {
    throw new ClubError(404, 'CLUB_NOT_FOUND', CLUB_NOT_FOUND_MESSAGE)
  }

  const { data: membershipData, error: membershipError } = await table('club_members')
    .select('role')
    .eq('club_id', clubId)
    .eq('profile_id', viewer.profileId)
    .maybeSingle()
  if (membershipError) throw membershipError
  const membership = membershipData as { role: MembershipRow['role'] } | null
  if (!membership) {
    throw new ClubError(403, 'NOT_A_MEMBER', 'تو عضو این باشگاه نیستی.')
  }

  const { data, error } = await table('club_challenges')
    .select('*')
    .eq('to_club_id', clubId)
    .order('created_at', { ascending: false })
  if (error) throw error
  const rows = ((data ?? []) as ChallengeRow[]).slice().sort((left, right) => {
    const leftPending = left.status === 'pending'
    const rightPending = right.status === 'pending'
    if (leftPending !== rightPending) return leftPending ? -1 : 1
    return Date.parse(right.created_at) - Date.parse(left.created_at)
  })
  const clubs = await clubsByIds([
    ...rows.map((row) => row.from_club_id),
    ...rows.map((row) => row.to_club_id),
  ])
  return {
    challenges: rows.map((row) => toChallengeView(row, clubs)),
    pendingCount: rows.filter((row) => row.status === 'pending').length,
    canRespond: membership.role === 'leader',
  }
}

export async function createClubChallenge(
  viewer: ClubViewer,
  toClubId: string,
  input: {
    startsAt?: unknown
    endsAt?: unknown
    timeControl?: unknown
    description?: unknown
  },
): Promise<{ challenge: ClubChallengeView }> {
  const validation = validateClubChallengeInput(input)
  if (!validation.ok) {
    if (validation.error.moderationCategory) {
      await recordModerationBlock({
        scope: 'club',
        category: validation.error.moderationCategory,
        actorKey: viewer.username,
        actorName: viewer.username,
      })
    }
    const code =
      validation.error.field === 'startsAt' || validation.error.field === 'endsAt'
        ? 'CHALLENGE_TIME_INVALID'
        : validation.error.field === 'timeControl'
          ? 'CHALLENGE_CLOCK_INVALID'
          : 'CHALLENGE_TEXT_INVALID'
    throw new ClubError(400, code, validation.error.message)
  }

  const { data: membershipData, error: membershipError } = await table('club_members')
    .select('club_id, role')
    .eq('profile_id', viewer.profileId)
    .maybeSingle()
  if (membershipError) throw membershipError
  const membership = membershipData as MembershipRow | null
  if (!membership || membership.role !== 'leader') {
    throw new ClubError(403, 'NOT_LEADER', 'این کار فقط توسط مدیر باشگاه انجام می‌شود.')
  }
  if (membership.club_id === toClubId) {
    throw new ClubError(400, 'CHALLENGE_SELF', 'نمی‌توانی برای باشگاه خودت چالش بفرستی.')
  }

  try {
    const result = await rpc<{ challenge: ChallengeRow }>('create_club_challenge', {
      p_from_club_id: membership.club_id,
      p_to_club_id: toClubId,
      p_profile_id: viewer.profileId,
      p_starts_at: validation.value.startsAt,
      p_ends_at: validation.value.endsAt,
      p_time_control_ms: validation.value.timeControlMs,
      p_increment_ms: validation.value.incrementMs,
      p_description: validation.value.description,
    })
    const clubs = await clubsByIds([result.challenge.from_club_id, result.challenge.to_club_id])
    return { challenge: toChallengeView(result.challenge, clubs) }
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}

export async function respondClubChallenge(
  viewer: ClubViewer,
  clubId: string,
  challengeId: string,
  action: unknown,
): Promise<{ challenge: ClubChallengeView; pendingCount: number }> {
  const status: ClubChallengeStatus | null =
    action === 'accept' || action === 'accepted'
      ? 'accepted'
      : action === 'reject' || action === 'rejected'
        ? 'rejected'
        : null
  if (!status) {
    throw new ClubError(400, 'INVALID_REQUEST', 'درخواست معتبر نیست.')
  }

  try {
    const result = await rpc<{ challenge: ChallengeRow }>('respond_club_challenge', {
      p_challenge_id: challengeId,
      p_to_club_id: clubId,
      p_profile_id: viewer.profileId,
      p_status: status,
    })
    const clubs = await clubsByIds([result.challenge.from_club_id, result.challenge.to_club_id])
    return {
      challenge: toChallengeView(result.challenge, clubs),
      pendingCount: await pendingCountForClub(clubId),
    }
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}
