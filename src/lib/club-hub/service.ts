import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { recordModerationBlock } from '@/lib/moderation/events'
import { HubClubError, translateHubClubError } from '@/lib/club-hub/errors'
import {
  clubNameCandidates,
  isClubEmblem,
  validateHubClubInput,
  type ClubEmblem,
  type HubClubFields,
} from '@/lib/club-hub/rules'
import type {
  HubClubDetail,
  HubClubMemberView,
  HubClubRole,
  HubClubSummary,
  HubClubsOverview,
} from '@/lib/club-hub/types'

/**
 * The club hub's data, on its own tables.
 *
 * `/club` and `/clubs` are separate products: the hub reads and writes only
 * `club_hub_clubs` and `club_hub_members`, never the war site's `clubs` tables. The
 * memberships are independent too — a player can be in one hub club and one war club
 * at the same time.
 */

export interface HubClubViewer {
  profileId: string
  username: string
  rating: number
}

interface HubClubRow {
  id: string
  name: string
  tag: string
  description: string
  emblem: string
  leader_profile_id: string
  created_at: string
  disbanded_at: string | null
}

interface HubMemberRow {
  id: string
  club_id: string
  profile_id: string
  role: HubClubRole
  joined_at: string
}

interface ProfileRow {
  id: string
  username: string
  rating: number
}

interface HubClubRatingRow {
  club_id: string
  rating: number
}

function requireHubDb() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new HubClubError(503, 'INTERNAL_ERROR', 'اتصال به دیتابیس برقرار نیست.')
  }
  return admin
}

function table(name: string): any {
  return requireHubDb().from(name as never) as never
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (requireHubDb().rpc as any)(name, args)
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

const DEV_GUEST_USERNAME = 'Guest-Dev'
const DEV_GUEST_KEY = 'guest-dev'

/**
 * Whether a guest may act in the hub.
 *
 * Development only, same flag as the war clubs. The URL check means a copied
 * `.env.local` still cannot open this against the hosted project.
 */
function guestClubsAllowed(): boolean {
  if (process.env.ALLOW_GUEST_CLUBS !== '1') return false
  const url = (
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.SUPABASE_URL ??
    ''
  ).toLowerCase()
  return (
    url.includes('127.0.0.1') ||
    url.includes('localhost') ||
    url.includes('host.docker.internal')
  )
}

async function devGuestProfile(): Promise<ProfileRow> {
  const read = () =>
    table('profiles')
      .select('id, username, rating')
      .eq('normalized_username', DEV_GUEST_KEY)
      .maybeSingle()
  const existing = await read()
  if (existing.error) throw existing.error
  if (existing.data) return existing.data as ProfileRow

  const inserted = await table('profiles')
    .insert({ username: DEV_GUEST_USERNAME, normalized_username: DEV_GUEST_KEY })
    .select('id, username, rating')
    .single()
  if (inserted.error) {
    const again = await read()
    if (again.error) throw again.error
    if (again.data) return again.data as ProfileRow
    throw inserted.error
  }
  return inserted.data as ProfileRow
}

export async function resolveHubClubViewer(
  request: Request,
  options: { required?: boolean } = {},
): Promise<HubClubViewer | null> {
  const username = await playerSessionUsername(request)
  if (!username) {
    if (guestClubsAllowed()) {
      const guest = await devGuestProfile()
      return {
        profileId: guest.id,
        username: guest.username,
        rating: Number(guest.rating ?? 1200),
      }
    }
    if (options.required === false) return null
    throw new HubClubError(401, 'NO_SESSION', 'برای این کار باید وارد حساب کاربری شوی.')
  }

  const { data, error } = await table('profiles')
    .select('id, username, rating')
    .eq('normalized_username', username.trim().toLowerCase())
    .maybeSingle()
  if (error) throw error

  const row = data as ProfileRow | null
  if (!row) {
    if (options.required === false) return null
    throw new HubClubError(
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

function toHubClubSummary(
  row: HubClubRow,
  extras: {
    memberCount: number
    leaderUsername: string | null
    isMine: boolean
    rating?: number
  },
): HubClubSummary {
  const emblem: ClubEmblem = isClubEmblem(row.emblem) ? row.emblem : 'bolt'
  return {
    id: row.id,
    name: row.name,
    tag: row.tag,
    description: row.description ?? '',
    emblem,
    rating: extras.rating ?? 1000,
    warsPlayed: 0,
    warPoints: 0,
    memberCount: extras.memberCount,
    leaderUsername: extras.leaderUsername,
    createdAt: row.created_at,
    isMine: extras.isMine,
  }
}

async function fetchHubClubRow(clubId: string): Promise<HubClubRow | null> {
  const { data, error } = await table('club_hub_clubs')
    .select('*')
    .eq('id', clubId)
    .maybeSingle()
  if (error) throw error
  const row = data as HubClubRow | null
  if (!row || row.disbanded_at) return null
  return row
}

async function memberRowsForHubClubs(clubIds: string[]): Promise<HubMemberRow[]> {
  if (clubIds.length === 0) return []
  const rows: HubMemberRow[] = []
  for (let index = 0; index < clubIds.length; index += 100) {
    const chunk = clubIds.slice(index, index + 100)
    rows.push(
      ...(await fetchPaged<HubMemberRow>(() =>
        table('club_hub_members').select('*').in('club_id', chunk),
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

async function fetchHubMembership(profileId: string): Promise<HubMemberRow | null> {
  const { data, error } = await table('club_hub_members')
    .select('*')
    .eq('profile_id', profileId)
    .maybeSingle()
  if (error) throw error
  return (data as HubMemberRow | null) ?? null
}

export async function getHubClubDetail(
  clubId: string,
  viewer: HubClubViewer | null,
): Promise<HubClubDetail> {
  const club = await fetchHubClubRow(clubId)
  if (!club) {
    throw new HubClubError(404, 'CLUB_NOT_FOUND', 'این کلاب پیدا نشد یا منحل شده است.')
  }

  const memberResult = await table('club_hub_members')
    .select('*')
    .eq('club_id', clubId)
    .order('joined_at', { ascending: true })
  if (memberResult.error) throw memberResult.error

  const members = (memberResult.data ?? []) as HubMemberRow[]
  const profileMap = await profilesByIds([
    ...members.map((member) => member.profile_id),
    club.leader_profile_id,
  ])

  const memberViews: HubClubMemberView[] = members.map((member) => {
    const profile = profileMap.get(member.profile_id)
    return {
      profileId: member.profile_id,
      username: profile?.username ?? 'بازیکن',
      rating: Number(profile?.rating ?? 1200),
      role: member.role,
      joinedAt: member.joined_at,
    }
  })

  const myMember = viewer
    ? members.find((member) => member.profile_id === viewer.profileId) ?? null
    : null
  const otherMembership =
    viewer && !myMember ? await fetchHubMembership(viewer.profileId) : null
  const viewerMembership = myMember
    ? { clubId, role: myMember.role }
    : otherMembership
      ? { clubId: otherMembership.club_id, role: otherMembership.role }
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
    ...toHubClubSummary(club, {
      memberCount: members.length,
      leaderUsername,
      isMine: myMember !== null,
      rating,
    }),
    members: memberViews,
    myRole,
    viewerMembership,
    warEnabled: false,
    canManage: myRole === 'leader',
  }
}

export async function suggestAvailableHubClubNames(
  base: string,
  count = 3,
): Promise<string[]> {
  const candidates = clubNameCandidates(base)
  if (candidates.length === 0) return []
  const { data, error } = await table('club_hub_clubs')
    .select('normalized_name')
    .in(
      'normalized_name',
      candidates.map((candidate) => candidate.toLowerCase()),
    )
  if (error) throw error
  const taken = new Set(
    ((data ?? []) as { normalized_name: string }[]).map(
      (row) => row.normalized_name,
    ),
  )
  return candidates
    .filter((candidate) => !taken.has(candidate.toLowerCase()))
    .slice(0, count)
}

async function translateHubWriteError(
  error: unknown,
  name: string,
): Promise<HubClubError> {
  const hubError = translateHubClubError(error)
  if (hubError.code === 'CLUB_NAME_OR_TAG_TAKEN') {
    hubError.suggestions = await suggestAvailableHubClubNames(name).catch(
      () => [],
    )
  }
  return hubError
}

export async function getHubClubsOverview(
  request: Request,
  search = '',
): Promise<HubClubsOverview> {
  const [viewer, clubsResult] = await Promise.all([
    resolveHubClubViewer(request, { required: false }),
    table('club_hub_clubs')
      .select('*')
      .is('disbanded_at', null)
      .order('created_at', { ascending: true })
      .limit(300),
  ])
  const { data, error } = clubsResult
  if (error) throw error

  const allRows = (data ?? []) as HubClubRow[]
  const term = search.trim().toLowerCase()
  const rows = term
    ? allRows.filter((club) => club.name.toLowerCase().includes(term))
    : allRows

  const [memberRows, ratingResult, leaderMap, myMembership] =
    await Promise.all([
      memberRowsForHubClubs(rows.map((club) => club.id)),
      table('club_hub_rating_averages').select('club_id, rating'),
      profilesByIds(rows.map((club) => club.leader_profile_id)),
      viewer ? fetchHubMembership(viewer.profileId) : Promise.resolve(null),
    ])
  const { data: ratingData, error: ratingError } = ratingResult
  if (ratingError) throw ratingError

  const counts = new Map<string, number>()
  for (const member of memberRows) {
    counts.set(member.club_id, (counts.get(member.club_id) ?? 0) + 1)
  }
  const ratings = new Map(
    ((ratingData ?? []) as HubClubRatingRow[]).map((row) => [
      row.club_id,
      Number(row.rating ?? 1000),
    ]),
  )

  const clubs = rows
    .map((club) =>
      toHubClubSummary(club, {
        memberCount: counts.get(club.id) ?? 0,
        leaderUsername: leaderMap.get(club.leader_profile_id)?.username ?? null,
        isMine: myMembership?.club_id === club.id,
        rating: ratings.get(club.id),
      }),
    )
    .sort((left, right) => right.rating - left.rating)

  const myClub =
    viewer && myMembership
      ? await getHubClubDetail(myMembership.club_id, viewer)
      : null

  return {
    viewer: viewer
      ? { username: viewer.username, profileId: viewer.profileId }
      : null,
    myClub,
    clubs,
  }
}

async function validateHubClubWrite(
  viewer: HubClubViewer,
  input: { name: unknown; tag: unknown; description?: unknown; emblem?: unknown },
): Promise<HubClubFields> {
  const validation = validateHubClubInput(input)
  if (!validation.ok) {
    if (validation.error.moderationCategory) {
      await recordModerationBlock({
        scope: 'club-hub',
        category: validation.error.moderationCategory,
        actorKey: viewer.username,
        actorName: viewer.username,
      })
    }
    const code =
      validation.error.field === 'tag'
        ? 'CLUB_TAG_INVALID'
        : validation.error.field === 'description'
          ? 'CLUB_DESCRIPTION_INVALID'
          : 'CLUB_NAME_INVALID'
    throw new HubClubError(400, code, validation.error.message)
  }
  return validation.value
}

export async function createHubClub(
  viewer: HubClubViewer,
  input: { name: unknown; tag: unknown; description?: unknown; emblem?: unknown },
): Promise<HubClubDetail> {
  const validated = await validateHubClubWrite(viewer, input)

  try {
    const result = await rpc<{ club: HubClubRow }>('club_hub_create', {
      p_profile_id: viewer.profileId,
      p_username: viewer.username,
      p_name: validated.name,
      p_tag: validated.tag,
      p_description: validated.description,
      p_emblem: validated.emblem,
    })
    return getHubClubDetail(result.club.id, viewer)
  } catch (error: unknown) {
    throw await translateHubWriteError(error, validated.name)
  }
}

export async function updateHubClub(
  viewer: HubClubViewer,
  clubId: string,
  input: { name: unknown; tag: unknown; description?: unknown; emblem?: unknown },
): Promise<HubClubDetail> {
  const validated = await validateHubClubWrite(viewer, input)

  try {
    await rpc('club_hub_update', {
      p_club_id: clubId,
      p_profile_id: viewer.profileId,
      p_name: validated.name,
      p_tag: validated.tag,
      p_description: validated.description,
      p_emblem: validated.emblem,
    })
    return getHubClubDetail(clubId, viewer)
  } catch (error: unknown) {
    throw await translateHubWriteError(error, validated.name)
  }
}

export async function joinHubClub(
  viewer: HubClubViewer,
  clubId: string,
): Promise<HubClubDetail> {
  try {
    await rpc('club_hub_join', { p_club_id: clubId, p_profile_id: viewer.profileId })
    return getHubClubDetail(clubId, viewer)
  } catch (error: unknown) {
    throw translateHubClubError(error)
  }
}

export async function deleteHubClub(
  viewer: HubClubViewer,
  clubId: string,
): Promise<void> {
  try {
    await rpc('club_hub_delete', {
      p_club_id: clubId,
      p_profile_id: viewer.profileId,
    })
  } catch (error: unknown) {
    throw translateHubClubError(error)
  }
}
