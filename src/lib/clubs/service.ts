import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ClubError, translateClubError } from '@/lib/clubs/errors'
import {
  CLUB_MEMBER_CAP,
  isClubEmblem,
  validateClubInput,
  type ClubEmblem,
} from '@/lib/clubs/rules'
import type {
  ClubDetail,
  ClubMemberView,
  ClubRole,
  ClubSummary,
  ClubsOverview,
} from '@/lib/clubs/types'

/**
 * Clubs, as the API and the pages need them.
 *
 * Every write that has a rule (one membership, the cap, the leader-only switch) goes
 * through a SQL function and is reported with a `ClubError` the route can hand back
 * unchanged. Reads are assembled here because a club card needs a count, a leader's
 * name and a viewer's own role, and those live in three tables.
 *
 * The generated database types predate these tables, so reads and writes go through
 * `as never` casts — the same escape `lib/discounts` and `lib/admin/scale` use for
 * their newer tables. The rows are narrowed by the interfaces below rather than
 * trusted.
 */

export interface ClubViewer {
  profileId: string
  username: string
  rating: number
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

interface MemberRow {
  id: string
  club_id: string
  profile_id: string
  role: ClubRole
  joined_at: string
}

interface ProfileRow {
  id: string
  username: string
  rating: number
}

interface ClubRatingRow {
  club_id: string
  rating: number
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

async function fetchPaged<T>(make: () => any, pageSize = 1000): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await make().range(from, from + pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as T[]
    rows.push(...page)
    if (page.length < pageSize) break
  }
  return rows
}

/**
 * The signed-in player, or null for a visitor.
 *
 * A GET such as the club list is public; the pages use the null to offer the sign-in
 * form rather than a join button that would only fail. Writes pass `required`.
 */
export async function resolveClubViewer(
  request: Request,
  options: { required?: boolean } = {},
): Promise<ClubViewer | null> {
  const username = await playerSessionUsername(request)
  if (!username) {
    if (options.required === false) return null
    throw new ClubError(401, 'NO_SESSION', 'برای این کار باید وارد حساب کاربری شوی.')
  }

  const { data, error } = await table('profiles')
    .select('id, username, rating')
    .eq('normalized_username', username.trim().toLowerCase())
    .maybeSingle()
  if (error) throw error

  const row = data as ProfileRow | null
  if (!row) {
    if (options.required === false) return null
    throw new ClubError(
      401,
      'NO_SESSION',
      'حساب کاربری این نشست پیدا نشد. دوباره وارد شو.',
    )
  }
  return {
    profileId: row.id,
    username: row.username,
    rating: Number(row.rating ?? 1200),
  }
}

function toClubSummary(
  row: ClubRow,
  extras: {
    memberCount: number
    leaderUsername: string | null
    isMine: boolean
    rating?: number
  },
): ClubSummary {
  const emblem: ClubEmblem = isClubEmblem(row.emblem) ? row.emblem : 'bolt'
  return {
    id: row.id,
    name: row.name,
    tag: row.tag,
    description: row.description ?? '',
    emblem,
    rating: extras.rating ?? Number(row.rating ?? 1000),
    warsPlayed: Number(row.wars_played ?? 0),
    memberCount: extras.memberCount,
    leaderUsername: extras.leaderUsername,
    createdAt: row.created_at,
    isMine: extras.isMine,
  }
}

async function fetchClubRow(clubId: string): Promise<ClubRow | null> {
  const { data, error } = await table('clubs')
    .select('*')
    .eq('id', clubId)
    .maybeSingle()
  if (error) throw error
  const row = data as ClubRow | null
  if (!row || row.disbanded_at) return null
  return row
}

async function memberRowsForClubs(clubIds: string[]): Promise<MemberRow[]> {
  if (clubIds.length === 0) return []
  const rows: MemberRow[] = []
  for (let index = 0; index < clubIds.length; index += 100) {
    const chunk = clubIds.slice(index, index + 100)
    rows.push(
      ...(await fetchPaged<MemberRow>(() =>
        table('club_members').select('*').in('club_id', chunk),
      )),
    )
  }
  return rows
}

async function profilesByIds(ids: string[]): Promise<Map<string, ProfileRow>> {
  const map = new Map<string, ProfileRow>()
  if (ids.length === 0) return map
  const unique = Array.from(new Set(ids))
  for (let index = 0; index < unique.length; index += 100) {
    const chunk = unique.slice(index, index + 100)
    const { data, error } = await table('profiles')
      .select('id, username, rating')
      .in('id', chunk)
    if (error) throw error
    for (const row of (data ?? []) as ProfileRow[]) map.set(row.id, row)
  }
  return map
}

async function fetchMembership(profileId: string): Promise<MemberRow | null> {
  const { data, error } = await table('club_members')
    .select('*')
    .eq('profile_id', profileId)
    .maybeSingle()
  if (error) throw error
  return (data as MemberRow | null) ?? null
}

/**
 * The club the signed-in player belongs to, or null.
 *
 * The navigation needs only the id: a member's «باشگاه» item should open their own
 * club rather than the public list. Kept out of the overview because that assembles
 * every club for the list page, and the rail asks this on every page.
 */
export async function getViewerClubId(request: Request): Promise<string | null> {
  const username = await playerSessionUsername(request)
  if (!username) return null

  const { data, error } = await table('profiles')
    .select('id, club_members(club_id)')
    .eq('normalized_username', username.trim().toLowerCase())
    .maybeSingle()
  if (error) throw error
  if (!data) return null

  const embedded = (data as { club_members?: unknown }).club_members
  const membership = Array.isArray(embedded)
    ? (embedded[0] as { club_id?: string } | undefined)
    : (embedded as { club_id?: string } | null)
  return membership?.club_id ?? null
}

export async function getClubDetail(
  clubId: string,
  viewer: ClubViewer | null,
): Promise<ClubDetail> {
  const club = await fetchClubRow(clubId)
  if (!club) throw new ClubError(404, 'CLUB_NOT_FOUND', 'این باشگاه پیدا نشد یا منحل شده است.')

  const [memberResult, settingsResult, scoreResult] = await Promise.all([
    table('club_members')
      .select('*')
      .eq('club_id', clubId)
      .order('joined_at', { ascending: true }),
    table('club_war_settings')
      .select('enabled')
      .eq('club_id', clubId)
      .maybeSingle(),
    table('club_war_scores')
      .select('points')
      .eq('club_id', clubId),
  ])
  if (memberResult.error) throw memberResult.error
  if (settingsResult.error) throw settingsResult.error
  if (scoreResult.error) throw scoreResult.error

  const members = (memberResult.data ?? []) as MemberRow[]
  const { data: settingsData } = settingsResult
  const scoreData = scoreResult.data

  const profileMap = await profilesByIds([
    ...members.map((member) => member.profile_id),
    club.leader_profile_id,
  ])

  const memberViews: ClubMemberView[] = members.map((member) => {
    const profile = profileMap.get(member.profile_id)
    return {
      profileId: member.profile_id,
      username: profile?.username ?? 'بازیکن',
      rating: Number(profile?.rating ?? 1200),
      role: member.role,
      joinedAt: member.joined_at,
    }
  })

  const warPoints = ((scoreData ?? []) as { points: number }[]).reduce(
    (total, score) => total + Number(score.points ?? 0),
    0,
  )

  const myMember = viewer
    ? members.find((member) => member.profile_id === viewer.profileId) ?? null
    : null
  const myRole = myMember?.role ?? null
  const leaderUsername = profileMap.get(club.leader_profile_id)?.username ?? null
  const rating = memberViews.length
    ? Math.round(
        memberViews.reduce((total, member) => total + member.rating, 0) /
          memberViews.length,
      )
    : 1000

  return {
    ...toClubSummary(club, {
      memberCount: members.length,
      leaderUsername,
      isMine: myMember !== null,
      rating,
    }),
    members: memberViews,
    warPoints,
    myRole,
    warEnabled: Boolean((settingsData as { enabled?: boolean } | null)?.enabled),
    canManage: myRole === 'leader',
  }
}

export async function getMyClub(
  viewer: ClubViewer,
): Promise<ClubDetail | null> {
  const membership = await fetchMembership(viewer.profileId)
  if (!membership) return null
  return getClubDetail(membership.club_id, viewer)
}

export async function getClubsOverview(
  request: Request,
  search = '',
): Promise<ClubsOverview> {
  // The viewer lookup and the public list are independent, and so are the three
  // side tables once the club ids are known. The list route is anonymous on the
  // visitor path, where these were four sequential round trips for one page.
  const [viewer, clubsResult] = await Promise.all([
    resolveClubViewer(request, { required: false }),
    table('clubs')
      .select('*')
      .is('disbanded_at', null)
      .order('rating', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(300),
  ])
  const { data, error } = clubsResult
  if (error) throw error

  const allRows = (data ?? []) as ClubRow[]
  const term = search.trim().toLowerCase()
  const rows = term
    ? allRows.filter(
        (club) =>
          club.name.toLowerCase().includes(term) ||
          club.tag.toLowerCase().includes(term) ||
          club.description.toLowerCase().includes(term),
      )
    : allRows

  const [memberRows, ratingResult, leaderMap, myMembership] = await Promise.all([
    memberRowsForClubs(rows.map((club) => club.id)),
    table('club_rating_averages').select('club_id, rating'),
    profilesByIds(rows.map((club) => club.leader_profile_id)),
    viewer ? fetchMembership(viewer.profileId) : Promise.resolve(null),
  ])
  const { data: ratingData, error: ratingError } = ratingResult
  if (ratingError) throw ratingError
  const counts = new Map<string, number>()
  for (const member of memberRows) {
    counts.set(member.club_id, (counts.get(member.club_id) ?? 0) + 1)
  }
  const ratings = new Map(
    ((ratingData ?? []) as ClubRatingRow[]).map((row) => [
      row.club_id,
      Number(row.rating ?? 1000),
    ]),
  )

  const clubs = rows
    .map((club) =>
      toClubSummary(club, {
        memberCount: counts.get(club.id) ?? 0,
        leaderUsername: leaderMap.get(club.leader_profile_id)?.username ?? null,
        isMine: myMembership?.club_id === club.id,
        rating: ratings.get(club.id),
      }),
    )
    .sort((left, right) => {
      if (left.memberCount >= CLUB_MEMBER_CAP && right.memberCount < CLUB_MEMBER_CAP) return 1
      if (right.memberCount >= CLUB_MEMBER_CAP && left.memberCount < CLUB_MEMBER_CAP) return -1
      return right.rating - left.rating
    })

  const myClub =
    viewer && myMembership
      ? await getClubDetail(myMembership.club_id, viewer)
      : null

  return {
    viewer: viewer ? { username: viewer.username, profileId: viewer.profileId } : null,
    myClub,
    clubs,
  }
}

export async function createClub(
  viewer: ClubViewer,
  input: { name: unknown; tag: unknown; description?: unknown; emblem?: unknown },
): Promise<ClubDetail> {
  const validation = validateClubInput(input)
  if (!validation.ok) {
    const code =
      validation.error.field === 'tag'
        ? 'CLUB_TAG_INVALID'
        : validation.error.field === 'description'
          ? 'CLUB_DESCRIPTION_INVALID'
          : 'CLUB_NAME_INVALID'
    throw new ClubError(400, code, validation.error.message)
  }

  try {
    const result = await rpc<{ club: ClubRow }>('create_club', {
      p_profile_id: viewer.profileId,
      p_username: viewer.username,
      p_name: validation.value.name,
      p_tag: validation.value.tag,
      p_description: validation.value.description,
      p_emblem: validation.value.emblem,
    })
    return getClubDetail(result.club.id, viewer)
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}

export async function joinClub(
  viewer: ClubViewer,
  clubId: string,
): Promise<ClubDetail> {
  try {
    await rpc('join_club', { p_club_id: clubId, p_profile_id: viewer.profileId })
    return getClubDetail(clubId, viewer)
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}

export async function leaveClub(viewer: ClubViewer, clubId: string): Promise<void> {
  try {
    await rpc('leave_club', { p_club_id: clubId, p_profile_id: viewer.profileId })
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}

export async function disbandClub(viewer: ClubViewer, clubId: string): Promise<void> {
  try {
    await rpc('disband_club', { p_club_id: clubId, p_profile_id: viewer.profileId })
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}

export async function transferClubLeadership(
  viewer: ClubViewer,
  clubId: string,
  targetProfileId: string,
): Promise<void> {
  try {
    await rpc('transfer_club_leadership', {
      p_club_id: clubId,
      p_leader_profile_id: viewer.profileId,
      p_target_profile_id: targetProfileId,
    })
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}

export async function setClubWarEnabled(
  viewer: ClubViewer,
  clubId: string,
  enabled: boolean,
): Promise<void> {
  try {
    await rpc('set_club_war_enabled', {
      p_club_id: clubId,
      p_profile_id: viewer.profileId,
      p_enabled: enabled,
    })
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}

export async function updateClub(
  viewer: ClubViewer,
  clubId: string,
  input: { name: unknown; tag: unknown; description?: unknown; emblem?: unknown },
): Promise<ClubDetail> {
  const validation = validateClubInput(input)
  if (!validation.ok) {
    throw new ClubError(400, 'INVALID_REQUEST', validation.error.message)
  }

  try {
    await rpc('update_club', {
      p_club_id: clubId,
      p_profile_id: viewer.profileId,
      p_name: validation.value.name,
      p_tag: validation.value.tag,
      p_description: validation.value.description,
      p_emblem: validation.value.emblem,
    })
    return getClubDetail(clubId, viewer)
  } catch (error: unknown) {
    throw translateClubError(error)
  }
}
