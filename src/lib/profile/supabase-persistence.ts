import { createHash } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database, Tables } from './database.types'
import type { UserStoreSnapshot } from './user-store'

type ProfileRow = Tables<'profiles'>
type FriendshipRow = Tables<'friendships'>
type GameInviteRow = Tables<'game_invites'>
type NotificationRow = Tables<'profile_notifications'>
type StoredUser = UserStoreSnapshot['users'][number]['user']

const MAX_INVITES = 50
const MAX_NOTIFICATIONS = 200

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

export async function readSnapshotFromSupabase(): Promise<UserStoreSnapshot | null> {
  const client = getSupabaseAdmin()
  if (!client) {
    return null
  }

  const [profilesResult, friendshipsResult, invitesResult, notificationsResult] = await Promise.all([
    client.from('profiles').select('*'),
    client.from('friendships').select('*'),
    client.from('game_invites').select('*'),
    client.from('profile_notifications').select('*'),
  ])

  const firstError =
    profilesResult.error ?? friendshipsResult.error ?? invitesResult.error ?? notificationsResult.error
  if (firstError) {
    throw new Error(`supabase read failed: ${firstError.message}`)
  }

  const profiles = (profilesResult.data ?? []) as ProfileRow[]
  const friendships = (friendshipsResult.data ?? []) as FriendshipRow[]
  const invites = (invitesResult.data ?? []) as GameInviteRow[]
  const notifications = (notificationsResult.data ?? []) as NotificationRow[]

  if (profiles.length === 0) {
    return { users: [] }
  }

  const usernameById = new Map<string, string>()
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

/**
 * The legacy profile graph has no uuid, but `profiles.id` and every foreign key in
 * the graph are uuids. Deriving the id from the normalized username keeps the
 * mapping stable across writes and processes without adding a column.
 */
function stableProfileId(normalizedUsername: string): string {
  const digest = createHash('sha256').update(`chillichess:profile:${normalizedUsername}`).digest()
  const bytes = Buffer.from(digest.subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function toIso(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return null
  }
  return new Date(value).toISOString()
}

/**
 * How many profile ids go into one filter.
 *
 * Each id is a uuid, so 100 of them is roughly four kilobytes of query string
 * across the two id lists a single delete names. Well inside what a URL will carry.
 */
const PROFILE_ID_BATCH_SIZE = 100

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
 */
export async function writeSnapshotToSupabase(snapshot: UserStoreSnapshot): Promise<boolean> {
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
  const idList = [...idByName.values()]
  // PostgREST puts the whole filter in the query string, and a URL has a length
  // limit. One filter naming every user in the store stops being accepted once
  // there are a few hundred of them, which is what made registration start
  // failing with a bare "Bad Request". Splitting the same work into batches keeps
  // the semantics and stays under the limit.
  const idBatches = chunk(idList, PROFILE_ID_BATCH_SIZE)

  const profileRows = entries.map(({ normalizedUsername, user }) => ({
    id: idByName.get(normalizedUsername) as string,
    username: user.username,
    normalized_username: normalizedUsername,
    password_hash: user.passwordHash,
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

  for (const { normalizedUsername, user } of entries) {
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

  // Upserting in batches too: the request body is a JSON array of every user, which
  // grows without bound in the same way the filters did.
  for (let i = 0; i < profileRows.length; i += PROFILE_ID_BATCH_SIZE) {
    const batch = profileRows.slice(i, i + PROFILE_ID_BATCH_SIZE)
    const profileError = (await client.from('profiles').upsert(batch, { onConflict: 'id' })).error
    if (profileError) {
      console.error('[Profile] profiles upsert failed:', profileError.message)
      return false
    }
  }

  for (const batch of idBatches) {
    const idListLiteral = `(${batch.join(',')})`
    const friendshipDelete = await client
      .from('friendships')
      .delete()
      .or(`requester_id.in.${idListLiteral},addressee_id.in.${idListLiteral}`)
    if (friendshipDelete.error) {
      console.error('[Profile] friendships delete failed:', friendshipDelete.error.message)
      return false
    }
  }
  if (friendshipRows.length > 0) {
    const friendshipError = (await client.from('friendships').upsert(friendshipRows, { onConflict: 'requester_id,addressee_id' })).error
    if (friendshipError) {
      console.error('[Profile] friendships upsert failed:', friendshipError.message)
      return false
    }
  }

  for (const batch of idBatches) {
    const inviteDelete = await client.from('game_invites').delete().in('to_id', batch)
    if (inviteDelete.error) {
      console.error('[Profile] game_invites delete failed:', inviteDelete.error.message)
      return false
    }
  }
  if (inviteRows.length > 0) {
    const inviteError = (await client.from('game_invites').upsert(inviteRows, { onConflict: 'id' })).error
    if (inviteError) {
      console.error('[Profile] game_invites upsert failed:', inviteError.message)
      return false
    }
  }

  for (const batch of idBatches) {
    const notificationDelete = await client
      .from('profile_notifications')
      .delete()
      .in('user_id', batch)
    if (notificationDelete.error) {
      console.error(
        '[Profile] profile_notifications delete failed:',
        notificationDelete.error.message
      )
      return false
    }
  }
  if (notificationRows.length > 0) {
    const notificationError = (await client.from('profile_notifications').upsert(notificationRows, { onConflict: 'id' })).error
    if (notificationError) {
      console.error('[Profile] profile_notifications upsert failed:', notificationError.message)
      return false
    }
  }

  return true
}
