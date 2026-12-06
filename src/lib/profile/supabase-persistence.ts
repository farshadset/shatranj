import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database, Tables } from './database.types'
import type { UserStoreSnapshot } from './user-store'
import { normalizeUsername } from './constants'
import { stableProfileId } from './profile-id'

export { stableProfileId } from './profile-id'

type ProfileRow = Tables<'profiles'>
type FriendshipRow = Tables<'friendships'>
type GameInviteRow = Tables<'game_invites'>
type NotificationRow = Tables<'profile_notifications'>
type StoredUser = UserStoreSnapshot['users'][number]['user']

const MAX_INVITES = 50
const MAX_NOTIFICATIONS = 200

/**
 * PostgREST returns at most `max_rows` rows per request (1,000 on the hosted
 * project). A plain select therefore reads only the first page even when the
 * table has more rows, which silently hid profiles and notifications from the
 * in-memory graph. Pages are requested explicitly below.
 */
const READ_PAGE_SIZE = 500

/**
 * How many profile ids go into one filter.
 *
 * Each id is a uuid, so 100 of them is roughly four kilobytes of query string
 * across the two id lists a single delete names. Well inside what a URL will carry.
 */
const PROFILE_ID_BATCH_SIZE = 100

let cachedClient: SupabaseClient<Database> | null = null
let cachedKey = ''

/**
 * Server-only Supabase client. Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 * The service role key bypasses RLS, so it must never be exposed to the browser
 * (never use a NEXT_PUBLIC_ prefix for it).
 */
export function getSupabaseAdmin(): SupabaseClient<Database> | null {
  const url = process.env.SUPABASE_URL?.trim() ?? ''
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? ''
  if (!url || !serviceRoleKey) {
    return null
  }
  const cacheKey = `${url}:${serviceRoleKey}`
  if (!cachedClient || cachedKey !== cacheKey) {
    cachedClient = createClient<Database>(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        // Every read here is live data — a room's row, its moves, its chat — and Next
        // caches GETs from route handlers in its Data Cache. On 2026-11-10 that cache
        // froze each room at the first snapshot it read: the bot's move was written and
        // announced, and the board kept showing the position from before it. The entry
        // lives under `.next/standalone/.next/cache`, so it survived a server restart
        // too, which is what made it look like the database was stale.
        //
        // `dynamic = 'force-dynamic'` on the route was already there and did not cover
        // this fetch, so the opt-out is stated where the client is built rather than
        // left to a route segment's default.
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          fetch(input, { ...init, cache: 'no-store' }),
      },
    })
    cachedKey = cacheKey
  }
  return cachedClient
}

export function isSupabasePersistenceAvailable(): boolean {
  return getSupabaseAdmin() !== null
}

function toEpochMs(value: string | null): number | null {
  if (!value) {
    return null
  }
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/**
 * A persistence failure described well enough to act on.
 *
 * Two shapes arrive here. PostgREST reports a rejected query as a plain object
 * carrying `message`, which is already the useful text. The HTTP client throws for
 * anything that goes wrong at the socket, and its `TypeError: fetch failed` says
 * nothing at all — the real reason, whether a timeout, a refused connection or a
 * TLS reset, is on `cause`, which `message` never mentions. Logging only the
 * message made every socket-level outage look identical and left nothing to act
 * on, so the cause chain is unwrapped here.
 *
 * `cause` is read through a local type because the project's TypeScript target
 * predates it; the runtime has had it for far longer.
 */
function describeFailure(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = String((error as { message: unknown }).message)
    const causes: string[] = []
    let cause = (error as { cause?: unknown }).cause
    while (cause instanceof Error && causes.length < 4) {
      const code = (cause as { code?: string }).code
      causes.push(code ? `${cause.message} (${code})` : cause.message)
      cause = (cause as { cause?: unknown }).cause
    }
    return causes.length > 0 ? `${message}: ${causes.join(' <- ')}` : message
  }
  return String(error)
}

type Page<T> = {
  data: T[] | null
  error: { message: string } | null
}

async function readAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<Page<T>>
): Promise<T[]> {
  const rows: T[] = []
  let from = 0
  for (;;) {
    const { data, error } = await fetchPage(from, from + READ_PAGE_SIZE - 1)
    if (error) {
      throw new Error(`supabase read failed: ${error.message}`)
    }
    const page = data ?? []
    rows.push(...page)
    if (page.length === 0) {
      return rows
    }
    // Advance by what the server returned, not by the requested page size: a
    // deployment with a lower max_rows must still read every row.
    from += page.length
  }
}

function buildSnapshot(
  rows: {
    profiles: ProfileRow[]
    friendships: FriendshipRow[]
    invites: GameInviteRow[]
    notifications: NotificationRow[]
  },
  knownUsernames?: ReadonlyMap<string, string>
): UserStoreSnapshot {
  const { profiles, friendships, invites, notifications } = rows
  if (profiles.length === 0) {
    return { users: [] }
  }

  const usernameById = new Map<string, string>(knownUsernames)
  for (const profile of profiles) {
    usernameById.set(profile.id, profile.username)
  }

  const byNormalized = new Map<string, StoredUser>()
  const users: UserStoreSnapshot['users'] = profiles.map((profile) => {
    const user: StoredUser = {
      username: profile.username,
      passwordHash: profile.password_hash ?? '',
      createdAt: toEpochMs(profile.created_at) ?? Date.now(),
      lastActiveAt: toEpochMs(profile.last_active_at),
      presenceVisibility:
        profile.presence_visibility === 'friends' || profile.presence_visibility === 'nobody'
          ? profile.presence_visibility
          : 'everyone',
      gameHistoryVisibility:
        profile.game_history_visibility === 'friends' ||
        profile.game_history_visibility === 'nobody'
          ? profile.game_history_visibility
          : 'everyone',
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
      incomingGameInvites: [],
      notifications: [],
    }
    byNormalized.set(profile.normalized_username, user)
    return { normalizedUsername: profile.normalized_username, user }
  })

  for (const friendship of friendships) {
    const requester = usernameById.get(friendship.requester_id)
    const addressee = usernameById.get(friendship.addressee_id)
    if (!requester || !addressee) {
      continue
    }
    if (friendship.status === 'accepted') {
      byNormalized.get(requester.trim().toLowerCase())?.friends.push(addressee)
      byNormalized.get(addressee.trim().toLowerCase())?.friends.push(requester)
      continue
    }
    // pending: the requester asked the addressee
    byNormalized.get(requester.trim().toLowerCase())?.outgoingRequests.push(addressee)
    byNormalized.get(addressee.trim().toLowerCase())?.incomingRequests.push(requester)
  }

  const sortedInvites = [...invites].sort(
    (left, right) => Date.parse(right.created_at) - Date.parse(left.created_at)
  )
  for (const invite of sortedInvites) {
    const sender = usernameById.get(invite.from_id)
    const owner = byNormalized.get((usernameById.get(invite.to_id) ?? '').trim().toLowerCase())
    if (!sender || !owner) {
      continue
    }
    owner.incomingGameInvites.push({
      id: invite.id,
      from: sender,
      roomId: invite.room_id,
      timeControlMinutes: invite.time_control_minutes,
      incrementSeconds: invite.increment_seconds,
      createdAt: toEpochMs(invite.created_at) ?? Date.now(),
      status: 'pending',
    })
  }
  for (const user of byNormalized.values()) {
    if (user.incomingGameInvites.length > MAX_INVITES) {
      user.incomingGameInvites = user.incomingGameInvites.slice(0, MAX_INVITES)
    }
  }

  const sortedNotifications = [...notifications].sort(
    (left, right) => Date.parse(right.created_at) - Date.parse(left.created_at)
  )
  for (const notification of sortedNotifications) {
    const owner = byNormalized.get((usernameById.get(notification.user_id) ?? '').trim().toLowerCase())
    if (!owner) {
      continue
    }
    owner.notifications.push({
      id: notification.id,
      type: notification.type as StoredUser['notifications'][number]['type'],
      actor: notification.actor_username,
      createdAt: toEpochMs(notification.created_at) ?? Date.now(),
      read: notification.read,
    })
  }
  for (const user of byNormalized.values()) {
    if (user.notifications.length > MAX_NOTIFICATIONS) {
      user.notifications = user.notifications.slice(0, MAX_NOTIFICATIONS)
    }
  }

  return { users }
}

export async function readSnapshotFromSupabase(): Promise<UserStoreSnapshot | null> {
  const client = getSupabaseAdmin()
  if (!client) {
    return null
  }

  const [profiles, friendships, invites, notifications] = await Promise.all([
    readAllPages<ProfileRow>((from, to) =>
      client.from('profiles').select('*').order('id', { ascending: true }).range(from, to)
    ),
    readAllPages<FriendshipRow>((from, to) =>
      client
        .from('friendships')
        .select('*')
        .order('requester_id', { ascending: true })
        .order('addressee_id', { ascending: true })
        .range(from, to)
    ),
    readAllPages<GameInviteRow>((from, to) =>
      client.from('game_invites').select('*').order('id', { ascending: true }).range(from, to)
    ),
    readAllPages<NotificationRow>((from, to) =>
      client
        .from('profile_notifications')
        .select('*')
        .order('id', { ascending: true })
        .range(from, to)
    ),
  ])

  return buildSnapshot({ profiles, friendships, invites, notifications })
}

export interface UserSnapshotRead {
  snapshot: UserStoreSnapshot
  found: boolean
}

async function readProfilesByIds(
  client: SupabaseClient<Database>,
  ids: string[]
): Promise<ProfileRow[]> {
  const rows: ProfileRow[] = []
  for (const batch of chunk([...new Set(ids)], PROFILE_ID_BATCH_SIZE)) {
    const { data, error } = await client.from('profiles').select('*').in('id', batch)
    if (error) {
      throw new Error(`supabase read failed: ${error.message}`)
    }
    rows.push(...((data ?? []) as ProfileRow[]))
  }
  return rows
}

async function readProfilesByNormalizedNames(
  client: SupabaseClient<Database>,
  names: string[]
): Promise<ProfileRow[]> {
  const rows: ProfileRow[] = []
  for (const batch of chunk([...new Set(names)], PROFILE_ID_BATCH_SIZE)) {
    const { data, error } = await client.from('profiles').select('*').in('normalized_username', batch)
    if (error) {
      throw new Error(`supabase read failed: ${error.message}`)
    }
    rows.push(...((data ?? []) as ProfileRow[]))
  }
  return rows
}

/**
 * Reads one account and the rows displayed beside it, rather than every account.
 *
 * The full graph is still what the in-memory store is built from, but a friends
 * or notifications poll only needs one account's relationships. This keeps those
 * polls independent of how many accounts exist and off the full-table reads that
 * once made every request a scan of the whole graph.
 *
 * The returned snapshot is a patch, not a complete store: `persistence.ts` knows
 * which parts are authoritative and merges only those. When the caller can resolve
 * related ids from the complete graph already in memory, related rows are normally
 * not read at all; an id the store cannot resolve is fetched so the relationship
 * is not silently lost. Without that resolver, all related rows are fetched.
 */
export async function readUserSnapshotFromSupabase(input: {
  username: string
  includeSocial?: boolean
  includeNotifications?: boolean
  resolveUsernameByProfileId?: (profileId: string) => string | undefined
}): Promise<UserSnapshotRead | null> {
  const client = getSupabaseAdmin()
  if (!client) {
    return null
  }

  const normalized = normalizeUsername(input.username)
  if (!normalized) {
    return { snapshot: { users: [] }, found: false }
  }

  const readGraph = async (
    profileId: string
  ): Promise<{
    friendships: FriendshipRow[]
    invites: GameInviteRow[]
    notifications: NotificationRow[]
  }> => {
    const [social, notifications] = await Promise.all([
      input.includeSocial
        ? Promise.all([
            readAllPages<FriendshipRow>((from, to) =>
              client
                .from('friendships')
                .select('*')
                .eq('requester_id', profileId)
                .order('addressee_id', { ascending: true })
                .range(from, to)
            ),
            readAllPages<FriendshipRow>((from, to) =>
              client
                .from('friendships')
                .select('*')
                .eq('addressee_id', profileId)
                .order('requester_id', { ascending: true })
                .range(from, to)
            ),
            readAllPages<GameInviteRow>((from, to) =>
              client
                .from('game_invites')
                .select('*')
                .eq('to_id', profileId)
                .order('id', { ascending: true })
                .range(from, to)
            ),
          ]).then(([asRequester, asAddressee, incomingInvites]) => ({
            friendships: [...asRequester, ...asAddressee],
            invites: incomingInvites,
          }))
        : Promise.resolve({
            friendships: [] as FriendshipRow[],
            invites: [] as GameInviteRow[],
          }),
      input.includeNotifications
        ? readAllPages<NotificationRow>((from, to) =>
            client
              .from('profile_notifications')
              .select('*')
              .eq('user_id', profileId)
              .order('id', { ascending: true })
              .range(from, to)
          )
        : Promise.resolve([] as NotificationRow[]),
    ])
    return { ...social, notifications }
  }

  // The id is deterministic for every row this app writes, so the profile and
  // its graph can be read in one round trip. A row created outside the app can
  // carry a different id; the mismatch is checked below and the graph re-read.
  const stableId = stableProfileId(normalized)
  const [targetResult, initialGraph] = await Promise.all([
    client.from('profiles').select('*').eq('normalized_username', normalized).maybeSingle(),
    readGraph(stableId),
  ])
  if (targetResult.error) {
    throw new Error(`supabase read failed: ${targetResult.error.message}`)
  }
  const target = targetResult.data
  if (!target) {
    return { snapshot: { users: [] }, found: false }
  }

  const graph = target.id === stableId ? initialGraph : await readGraph(target.id)
  const profiles: ProfileRow[] = [target]
  const { friendships, invites, notifications } = graph

  const relatedIds = new Set<string>()
  for (const friendship of friendships) {
    if (friendship.requester_id !== target.id) relatedIds.add(friendship.requester_id)
    if (friendship.addressee_id !== target.id) relatedIds.add(friendship.addressee_id)
  }
  for (const invite of invites) {
    if (invite.from_id !== target.id) relatedIds.add(invite.from_id)
  }

  const knownUsernames = new Map<string, string>()
  if (input.resolveUsernameByProfileId) {
    // The store already has every profile from the complete graph. Resolving the
    // ids here is what lets this read normally finish in one round trip and avoids
    // adding profile-only rows that a later save could mistake for complete accounts.
    const unresolvedIds: string[] = []
    for (const profileId of relatedIds) {
      const username = input.resolveUsernameByProfileId(profileId)
      if (username) {
        knownUsernames.set(profileId, username)
      } else {
        unresolvedIds.push(profileId)
      }
    }
    if (unresolvedIds.length > 0) {
      const fetched = await readProfilesByIds(client, unresolvedIds)
      for (const profile of fetched) {
        knownUsernames.set(profile.id, profile.username)
        profiles.push(profile)
      }
    }
  } else {
    const actorNames = new Set<string>()
    for (const notification of notifications) {
      const actor = normalizeUsername(notification.actor_username)
      if (actor) actorNames.add(actor)
    }
    const [byId, byName] = await Promise.all([
      readProfilesByIds(client, [...relatedIds]),
      readProfilesByNormalizedNames(client, [...actorNames]),
    ])
    const seen = new Set<string>([target.id])
    for (const profile of [...byId, ...byName]) {
      if (seen.has(profile.id)) {
        continue
      }
      seen.add(profile.id)
      profiles.push(profile)
    }
  }

  return {
    snapshot: buildSnapshot({ profiles, friendships, invites, notifications }, knownUsernames),
    found: true,
  }
}

function toIso(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return null
  }
  return new Date(value).toISOString()
}

function chunk<T>(items: T[], size: number): T[][] {
  const batches: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size))
  }
  return batches
}

/**
 * Persists the profile graph with plain table operations.
 *
 * The previous implementation called the `replace_profile_graph` Postgres
 * function, but that function is unusable: it rejects a JSON string with
 * "cannot extract elements from a scalar" and then fails with "text = uuid", so
 * every write (registration, login, friends, invites, notifications) 503'd. Table
 * operations keep the same replace-per-user semantics while the child rows are
 * deleted per user id, so a write never clobbers another user's rows.
 *
 * `scope` narrows the write to the users named in it, and is the reason this is
 * affordable. Writing the whole graph meant a single registration upserted every
 * profile row in the table and deleted and rewrote every friendship, invite and
 * notification row — 651 test accounts made one sign-up take 45 seconds. The unit
 * of persistence here is the user: a profile row owns the friendship rows, invites
 * and notifications that name its id, and those are exactly the rows the delete
 * below removes and the state above re-derives. So writing one user writes that
 * user and nothing else, and the cost of a write stops depending on how many other
 * people have accounts.
 *
 * Omitted, it writes everyone, which is what the file and remote-blob fallbacks in
 * persistence.ts still need and what a write with no known baseline has to fall
 * back to.
 *
 * Note that the name-to-id map is always built from the whole snapshot even when
 * the write is scoped. A friendship between a scoped user and an unscoped one is
 * still a row naming the scoped user's id, so it has to be deleted and re-derivable;
 * resolving only the scoped half would silently drop every friendship these users
 * have with anyone else.
 */
export async function writeSnapshotToSupabase(
  snapshot: UserStoreSnapshot,
  scope?: ReadonlySet<string>
): Promise<boolean> {
  const client = getSupabaseAdmin()
  if (!client) {
    return false
  }

  const entries = snapshot.users ?? []
  if (entries.length === 0) {
    return true
  }

  const idByName = new Map<string, string>()
  for (const { normalizedUsername } of entries) {
    idByName.set(normalizedUsername, stableProfileId(normalizedUsername))
  }

  // What this write touches. Everything else is left exactly as it is.
  const written = scope
    ? entries.filter((entry) => scope.has(entry.normalizedUsername))
    : entries
  if (written.length === 0) {
    return true
  }

  const idList = written.map((entry) => idByName.get(entry.normalizedUsername) as string)
  // PostgREST puts the whole filter in the query string, and a URL has a length
  // limit. One filter naming every user in the store stops being accepted once
  // there are a few hundred of them, which is what made registration start
  // failing with a bare "Bad Request". Splitting the same work into batches keeps
  // the semantics and stays under the limit.
  const idBatches = chunk(idList, PROFILE_ID_BATCH_SIZE)

  const profileRows = written.map(({ normalizedUsername, user }) => ({
    id: idByName.get(normalizedUsername) as string,
    username: user.username,
    normalized_username: normalizedUsername,
    password_hash: user.passwordHash,
    presence_visibility:
      user.presenceVisibility === 'friends' || user.presenceVisibility === 'nobody'
        ? user.presenceVisibility
        : 'everyone',
    game_history_visibility:
      user.gameHistoryVisibility === 'friends' || user.gameHistoryVisibility === 'nobody'
        ? user.gameHistoryVisibility
        : 'everyone',
    created_at: toIso(user.createdAt) ?? new Date().toISOString(),
    last_active_at: toIso(user.lastActiveAt),
  }))

  const friendshipRows: Array<{
    requester_id: string
    addressee_id: string
    status: string
    created_at: string
    responded_at: string | null
  }> = []
  const seenFriendships = new Set<string>()
  const addFriendship = (
    requester: string,
    addressee: string,
    status: 'accepted' | 'pending',
    createdAt: number,
  ): void => {
    const requesterId = idByName.get(requester)
    const addresseeId = idByName.get(addressee)
    if (!requesterId || !addresseeId || requesterId === addresseeId) {
      return
    }
    // Accepted friendships are stored once even though both users list each other.
    // The pair is ordered by id, so the same row is produced whichever of the two
    // users is being written — which is what lets either one be written alone.
    const [left, right] =
      status === 'accepted' && requesterId > addresseeId ? [addresseeId, requesterId] : [requesterId, addresseeId]
    const key = `${left}|${right}|${status}`
    if (seenFriendships.has(key)) {
      return
    }
    seenFriendships.add(key)
    friendshipRows.push({
      requester_id: left,
      addressee_id: right,
      status,
      created_at: toIso(createdAt) ?? new Date().toISOString(),
      responded_at: status === 'accepted' ? new Date().toISOString() : null,
    })
  }

  const inviteRows: Array<{
    id: string
    from_id: string
    to_id: string
    room_id: string
    time_control_minutes: number
    increment_seconds: number
    status: string
    created_at: string
  }> = []
  const notificationRows: Array<{
    id: string
    user_id: string
    type: string
    actor_username: string
    read: boolean
    created_at: string
  }> = []

  for (const { normalizedUsername, user } of written) {
    const ownerId = idByName.get(normalizedUsername) as string
    for (const friend of user.friends) {
      addFriendship(normalizedUsername, friend, 'accepted', user.createdAt)
    }
    for (const target of user.outgoingRequests) {
      addFriendship(normalizedUsername, target, 'pending', user.createdAt)
    }
    for (const target of user.incomingRequests) {
      addFriendship(target, normalizedUsername, 'pending', user.createdAt)
    }
    for (const invite of user.incomingGameInvites) {
      const fromId = idByName.get(invite.from.trim().toLowerCase())
      if (!fromId || fromId === ownerId) {
        continue
      }
      inviteRows.push({
        id: invite.id,
        from_id: fromId,
        to_id: ownerId,
        room_id: invite.roomId,
        time_control_minutes: invite.timeControlMinutes,
        increment_seconds: invite.incrementSeconds,
        status: invite.status,
        created_at: toIso(invite.createdAt) ?? new Date().toISOString(),
      })
    }
    for (const notification of user.notifications) {
      notificationRows.push({
        id: notification.id,
        user_id: ownerId,
        type: notification.type,
        actor_username: notification.actor,
        read: notification.read,
        created_at: toIso(notification.createdAt) ?? new Date().toISOString(),
      })
    }
  }

  /**
   * Replaces one table's rows for the users being written, and reports the first
   * statement that failed.
   *
   * A table is replaced rather than merged: the delete removes every row naming one
   * of these users and the insert puts back what this process believes should be
   * there. Those two have to be ordered, or the delete could remove a row the insert
   * is about to re-insert and the user would be left short of a friend, a request or
   * a notification.
   *
   * The deletes name only the users being written, so an unrelated user's rows are
   * never removed and re-derived from this process's copy of their state.
   *
   * The insert is handed in as a thunk rather than as rows and a table name because
   * the client is typed per table, and it returns null when there is nothing to
   * write so the round trip is skipped entirely.
   */
  const replaceTable = async (
    table: string,
    deleteBatch: (batch: string[]) => PromiseLike<{ error: unknown }>,
    insertRows: () => PromiseLike<{ error: unknown }> | null
  ): Promise<string | null> => {
    for (const batch of idBatches) {
      const { error } = await deleteBatch(batch)
      if (error) {
        return `${table} delete failed: ${describeFailure(error)}`
      }
    }
    const insert = insertRows()
    if (insert) {
      const { error } = await insert
      if (error) {
        return `${table} upsert failed: ${describeFailure(error)}`
      }
    }
    return null
  }

  const writeProfiles = async (): Promise<string | null> => {
    // Batched too: the request body is a JSON array of every user being written,
    // which grows without bound in the same way the filters do.
    for (let i = 0; i < profileRows.length; i += PROFILE_ID_BATCH_SIZE) {
      const batch = profileRows.slice(i, i + PROFILE_ID_BATCH_SIZE)
      const { error } = await client.from('profiles').upsert(batch, { onConflict: 'id' })
      if (error) {
        return `profiles upsert failed: ${describeFailure(error)}`
      }
    }
    return null
  }

  // The four tables do not reference one another, so they are written at the same
  // time rather than one after another. Order mattered within a table and never
  // mattered between them; running them in sequence spent four round trips of pure
  // waiting where two would do, which at roughly 300ms a request was most of what
  // a write cost once it had stopped scaling with the size of the table.
  const [profileFailure, friendshipFailure, inviteFailure, notificationFailure] =
    await Promise.all([
      writeProfiles(),
      replaceTable(
        'friendships',
        async (batch) => {
          const literal = `(${batch.join(',')})`
          return client
            .from('friendships')
            .delete()
            .or(`requester_id.in.${literal},addressee_id.in.${literal}`)
        },
        () =>
          friendshipRows.length > 0
            ? client
                .from('friendships')
                .upsert(friendshipRows, { onConflict: 'requester_id,addressee_id' })
            : null
      ),
      // An invite belongs to the recipient, so its rows are keyed by to_id.
      replaceTable(
        'game_invites',
        async (batch) => client.from('game_invites').delete().in('to_id', batch),
        () =>
          inviteRows.length > 0
            ? client.from('game_invites').upsert(inviteRows, { onConflict: 'id' })
            : null
      ),
      replaceTable(
        'profile_notifications',
        async (batch) => client.from('profile_notifications').delete().in('user_id', batch),
        () =>
          notificationRows.length > 0
            ? client.from('profile_notifications').upsert(notificationRows, { onConflict: 'id' })
            : null
      ),
    ])

  // Every failure is reported, not just the first. When one write goes wrong the
  // others usually share the reason, and stopping at the first turns a single
  // outage into a game of whack-a-mole across separate requests.
  const failures = [profileFailure, friendshipFailure, inviteFailure, notificationFailure].filter(
    (failure): failure is string => failure !== null
  )
  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`[Profile] ${failure}`)
    }
    return false
  }

  return true
}
