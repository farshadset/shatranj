import { getUserStore, type UserStoreSnapshot } from '@/lib/profile/user-store'
import { normalizeUsername } from '@/lib/profile/constants'
import {
  readSnapshotFromFile,
  writeSnapshotToFile,
  isFilePersistenceAvailable,
} from '@/lib/profile/file-persistence'
import {
  readSnapshotFromSupabase,
  readUserSnapshotFromSupabase,
  writeSnapshotToSupabase,
  isSupabasePersistenceAvailable,
} from '@/lib/profile/supabase-persistence'

const PROFILE_STORE_URL = process.env.PROFILE_STORE_URL?.trim() ?? ''
const PROFILE_STORE_TOKEN = process.env.PROFILE_STORE_TOKEN?.trim() ?? ''

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'
}

function persistenceError(code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status: 503 })
}

function persistenceHeaders(): HeadersInit {
  if (!PROFILE_STORE_TOKEN) {
    return {}
  }
  return { Authorization: `Bearer ${PROFILE_STORE_TOKEN}` }
}

let inFlightHydration: Promise<Response | null> | null = null

let storeQueue: Promise<unknown> = Promise.resolve()

/**
 * Bumped whenever the in-memory graph changes, so a per-user read that spent a
 * database round trip outside the lock can tell that a write landed while it was
 * waiting. Without this, a read that started before a friend request was accepted
 * could merge its older snapshot after the write and undo it in memory.
 */
let profileStoreEpoch = 0

/**
 * Runs a profile mutation with exclusive access to the store.
 *
 * The epoch is bumped on both sides of the lock: a read only has to know that a
 * write was in flight or has completed since it started, not which one it was.
 */
export function withProfileStoreWrite<T>(task: () => Promise<T>): Promise<T> {
  profileStoreEpoch += 1
  return withProfileStoreLock(task).finally(() => {
    profileStoreEpoch += 1
  })
}

/**
 * Runs a profile read-modify-write cycle with exclusive access to the store.
 *
 * The store keeps the whole user graph in memory, so a request hydrates it from
 * the durable source, mutates it, then writes the entire graph back. Two requests
 * overlapping that cycle both read the same pre-change state, and whichever saves
 * last discards the other's mutation. That is why accepting a friend request could
 * appear to do nothing: the accept was saved, then overwritten by a request that
 * had hydrated before it. Serialising the write cycle makes each write build on the
 * previous one. Per-user reads no longer hold this lock for their database round
 * trip; `withProfileUserRead` fetches outside it and only takes it to apply.
 */
export function withProfileStoreLock<T>(task: () => Promise<T>): Promise<T> {
  const run = storeQueue.then(task, task)
  // Swallow rejections on the chain itself so one failed request does not poison
  // every later one; callers still see their own rejection from `run`.
  storeQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function runHydration(): Promise<Response | null> {
  profileStoreEpoch += 1
  try {
    return await runHydrationUnlocked()
  } finally {
    profileStoreEpoch += 1
  }
}

async function runHydrationUnlocked(): Promise<Response | null> {
  if (isSupabasePersistenceAvailable()) {
    try {
      const snapshot = await readSnapshotFromSupabase()
      if (snapshot) {
        getUserStore().importSnapshot(snapshot)
        rememberBaseline(snapshot)
        graphComplete = true
        return null
      }
    } catch {
      if (isProduction()) {
        return persistenceError('PERSISTENCE_READ_FAILED', 'اتصال به دیتابیس ساپابیس انجام نشد.')
      }
      return null
    }
  }

  if (isFilePersistenceAvailable()) {
    try {
      const snapshot = await readSnapshotFromFile<UserStoreSnapshot>()
      if (snapshot) {
        getUserStore().importSnapshot(snapshot)
        rememberBaseline(snapshot)
        graphComplete = true
        return null
      }
    } catch {
      // فایل محلی در صورت خطا نادیده گرفته می‌شود
    }
  }

  if (!PROFILE_STORE_URL) {
    return null
  }

  try {
    const response = await fetch(PROFILE_STORE_URL, {
      method: 'GET',
      headers: persistenceHeaders(),
      cache: 'no-store',
    })
    if (!response.ok) {
      if (isProduction()) {
        return persistenceError('PERSISTENCE_READ_FAILED', 'خواندن دیتابیس پروفایل انجام نشد.')
      }
      return null
    }
    const snapshot = (await response.json()) as UserStoreSnapshot
    getUserStore().importSnapshot(snapshot)
    rememberBaseline(snapshot)
    graphComplete = true
    return null
  } catch {
    if (isProduction()) {
      return persistenceError('PERSISTENCE_READ_FAILED', 'اتصال به دیتابیس پروفایل انجام نشد.')
    }
    return null
  }
}

/**
 * How long a hydrated snapshot is trusted before being re-read.
 *
 * Every request used to re-read the whole user graph from the durable source. With
 * clients polling friends and notifications every few seconds that turned routine
 * reads into full-table scans, and combined with the serialised store lock it made
 * responses slow enough to time out. A short window keeps reads cheap while staying
 * far below the polling interval, so a change written by this process is already in
 * memory (writes mutate the store before persisting) and only another process's
 * change is delayed by at most this long.
 */
const HYDRATION_TTL_MS = 750

let hydratedAt = 0

/**
 * Whether the store currently holds a complete read of the graph.
 *
 * A per-user read is only safe after this is true: it patches one account's
 * relationships and joins other profiles for display, so those joined profiles
 * have empty social lists. If they were written back before a full read they
 * would take real friendships and notifications with them.
 */
let graphComplete = false

interface HydratedUserParts {
  at: number
  social: boolean
  notifications: boolean
}

/**
 * When this process last read each account on its own, and which of the parts a
 * friends or notifications poll needs were covered. The full hydration TTL covers
 * everyone; this map lets a poll for another account proceed without turning into
 * a full-table read.
 *
 * The parts matter: a friends read does not load notifications, so it must not
 * make a notifications poll within the TTL skip its own database read.
 */
const hydratedUsersAt = new Map<string, HydratedUserParts>()

function userPartsAreFresh(
  entry: HydratedUserParts | undefined,
  now: number,
  includeSocial: boolean | undefined,
  includeNotifications: boolean | undefined,
): boolean {
  if (!entry || now - entry.at >= HYDRATION_TTL_MS) {
    return false
  }
  if (includeSocial && !entry.social) {
    return false
  }
  if (includeNotifications && !entry.notifications) {
    return false
  }
  return Boolean(includeSocial || includeNotifications)
}

/**
 * A fingerprint per user of the graph as this process last read it.
 *
 * This is what lets a write name its own scope instead of rewriting everyone. The
 * alternative — having each mutation announce the users it touched — puts the
 * burden on every call site forever, and a site that forgets is a silently lost
 * write rather than a loud failure. Diffing against what was actually read has no
 * such failure mode: a mutation that announces nothing is still caught, because
 * its effect is still a difference.
 *
 * Held as strings rather than as the objects themselves, on purpose. The store
 * hands out clones, but a baseline that shared structure with what it was
 * measuring would move when the live state moved and report no change at exactly
 * the moment a change was made.
 *
 * Null means "nothing has been read yet", which is a write with no baseline to
 * compare against and so has to write everyone.
 */
let hydratedBaseline: Map<string, string> | null = null

function fingerprint(user: UserStoreSnapshot['users'][number]['user']): string {
  return JSON.stringify(user)
}

function rememberBaseline(snapshot: UserStoreSnapshot): void {
  hydratedBaseline = new Map(
    snapshot.users.map((entry) => [entry.normalizedUsername, fingerprint(entry.user)]),
  )
}

/**
 * The users this process has changed since it read the graph, or null when there
 * is no baseline and the answer has to be "everyone".
 *
 * Only additions and edits can show up here. Nothing in the store removes a user,
 * so no user present at hydration can be missing from the snapshot now, and the
 * orphaned-row question does not arise.
 */
function changedSinceHydration(snapshot: UserStoreSnapshot): Set<string> | null {
  if (!hydratedBaseline) {
    return null
  }
  const changed = new Set<string>()
  for (const entry of snapshot.users) {
    if (hydratedBaseline.get(entry.normalizedUsername) !== fingerprint(entry.user)) {
      changed.add(entry.normalizedUsername)
    }
  }
  return changed
}

/**
 * وضعیت استور را از منبع پایدار می‌خواند و در حافظه می‌گذارد.
 * اگر خطایی رخ دهد یک Response برمی‌گرداند که باید مستقیم به کلاینت داده شود.
 */
export async function hydrateProfileStore(): Promise<Response | null> {
  if (graphComplete && hydratedAt > 0 && Date.now() - hydratedAt < HYDRATION_TTL_MS) {
    return null
  }
  if (!inFlightHydration) {
    inFlightHydration = runHydration().finally(() => {
      inFlightHydration = null
    })
  }
  const result = await inFlightHydration
  if (!result) {
    hydratedAt = Date.now()
  }
  return result
}

/**
 * Reads one account and merges it into the store.
 *
 * The first request still performs one complete read, because a partial graph
 * cannot safely be written back (see `graphComplete`). After that, friends and
 * notifications polls only touch the rows they display instead of scanning every
 * profile, friendship, invite and notification.
 */
export async function hydrateProfileUser(input: {
  username: string
  includeSocial?: boolean
  includeNotifications?: boolean
}): Promise<Response | null> {
  const normalized = normalizeUsername(input.username)
  if (!normalized) {
    return null
  }

  if (!graphComplete) {
    const fullHydration = await hydrateProfileStore()
    if (fullHydration) {
      return fullHydration
    }
    if (!graphComplete) {
      return null
    }
  }

  const now = Date.now()
  if (hydratedAt > 0 && now - hydratedAt < HYDRATION_TTL_MS) {
    return null
  }
  if (userPartsAreFresh(hydratedUsersAt.get(normalized), now, input.includeSocial, input.includeNotifications)) {
    return null
  }

  if (!isSupabasePersistenceAvailable()) {
    return hydrateProfileStore()
  }

  try {
    const store = getUserStore()
    const result = await readUserSnapshotFromSupabase({
      username: normalized,
      includeSocial: input.includeSocial,
      includeNotifications: input.includeNotifications,
      resolveUsernameByProfileId: (profileId) => store.getUsernameByProfileId(profileId),
    })
    if (!result) {
      return hydrateProfileStore()
    }

    rememberHydratedUser(normalized, input)

    if (!result.found) {
      return Response.json(
        { error: { code: 'USER_NOT_FOUND', message: 'کاربر موردنظر پیدا نشد.' } },
        { status: 404 }
      )
    }

    getUserStore().mergeSnapshot(result.snapshot, {
      replaceSocialFor: input.includeSocial ? new Set([normalized]) : undefined,
      replaceNotificationsFor: input.includeNotifications ? new Set([normalized]) : undefined,
    })
    return null
  } catch {
    if (isProduction()) {
      return persistenceError('PERSISTENCE_READ_FAILED', 'اتصال به دیتابیس ساپابیس انجام نشد.')
    }
    return null
  }
}

export interface ProfileUserReadInput {
  username: string
  includeSocial?: boolean
  includeNotifications?: boolean
}

interface PreparedProfileUserRead {
  epoch: number
  found: boolean
  snapshot: UserStoreSnapshot
  replaceSocialFor?: string
  replaceNotificationsFor?: string
}

function rememberHydratedUser(
  normalized: string,
  input: { includeSocial?: boolean; includeNotifications?: boolean },
): void {
  const now = Date.now()
  const previous = hydratedUsersAt.get(normalized)
  const freshPrevious =
    previous && now - previous.at < HYDRATION_TTL_MS ? previous : undefined
  hydratedUsersAt.set(normalized, {
    at: now,
    social: Boolean(input.includeSocial) || Boolean(freshPrevious?.social),
    notifications:
      Boolean(input.includeNotifications) || Boolean(freshPrevious?.notifications),
  })
  if (hydratedUsersAt.size <= 2048) {
    return
  }
  const cutoff = now - HYDRATION_TTL_MS
  for (const [name, entry] of hydratedUsersAt) {
    if (entry.at < cutoff) {
      hydratedUsersAt.delete(name)
    }
  }
}

/**
 * Reads one account without holding the global store lock for the round trip.
 *
 * The friends and notifications polls are the profile path's hot path. Keeping the
 * network read inside the lock made every poll wait behind the previous one, so the
 * whole process could serve roughly one profile read per database round trip even
 * though the store itself lives in memory.
 *
 * The read is fetched first, then applied under the lock only if no write landed in
 * between. A stale patch is discarded rather than merged: the live store already has
 * the newer write, and the next poll will read the same account again.
 */
export async function withProfileUserRead<T>(
  input: ProfileUserReadInput,
  read: () => T,
): Promise<T | Response> {
  const normalized = normalizeUsername(input.username)
  const fallback = () =>
    withProfileStoreLock(async () => {
      const hydrationError = await hydrateProfileUser(input)
      if (hydrationError) {
        return hydrationError
      }
      return read()
    })

  // A partial graph cannot be read before the first complete hydration: the joined
  // profiles carry empty social lists that would be unsafe to write back.
  if (!normalized || !graphComplete) {
    return fallback()
  }

  const now = Date.now()
  if (hydratedAt > 0 && now - hydratedAt < HYDRATION_TTL_MS) {
    return read()
  }
  if (
    userPartsAreFresh(
      hydratedUsersAt.get(normalized),
      now,
      input.includeSocial,
      input.includeNotifications,
    )
  ) {
    return read()
  }
  if (!isSupabasePersistenceAvailable()) {
    return fallback()
  }

  const epoch = profileStoreEpoch
  let result: Awaited<ReturnType<typeof readUserSnapshotFromSupabase>>
  try {
    const store = getUserStore()
    result = await readUserSnapshotFromSupabase({
      username: normalized,
      includeSocial: input.includeSocial,
      includeNotifications: input.includeNotifications,
      resolveUsernameByProfileId: (profileId) => store.getUsernameByProfileId(profileId),
    })
  } catch {
    if (isProduction()) {
      return persistenceError('PERSISTENCE_READ_FAILED', 'اتصال به دیتابیس ساپابیس انجام نشد.')
    }
    return read()
  }

  if (!result) {
    return fallback()
  }

  const prepared: PreparedProfileUserRead = {
    epoch,
    found: result.found,
    snapshot: result.snapshot,
    replaceSocialFor: input.includeSocial ? normalized : undefined,
    replaceNotificationsFor: input.includeNotifications ? normalized : undefined,
  }

  return withProfileStoreLock(async () => {
    if (prepared.epoch !== profileStoreEpoch) {
      return read()
    }

    rememberHydratedUser(normalized, input)
    if (!prepared.found) {
      return Response.json(
        { error: { code: 'USER_NOT_FOUND', message: 'کاربر موردنظر پیدا نشد.' } },
        { status: 404 },
      )
    }

    getUserStore().mergeSnapshot(prepared.snapshot, {
      replaceSocialFor: prepared.replaceSocialFor
        ? new Set([prepared.replaceSocialFor])
        : undefined,
      replaceNotificationsFor: prepared.replaceNotificationsFor
        ? new Set([prepared.replaceNotificationsFor])
        : undefined,
    })
    return read()
  })
}

/**
 * کل گراف کاربران را در منبع پایدار ذخیره می‌کند.
 * اگر ذخیره انجام نشود یک Response برمی‌گرداند؛ نادیده گرفتن آن باعث
 * پاک شدن بی‌سروصدای داده‌ها می‌شود، پس باید همیشه بررسی شود.
 *
 * Only the users this process changed are written, when the durable source can
 * take a subset — see writeSnapshotToSupabase. The file and remote-blob fallbacks
 * are single blobs with no notion of a partial write, so they still receive the
 * whole graph; they are also not the ones that were slow, since they are a single
 * local file or a single PUT.
 */
export async function saveProfileStore(): Promise<Response | null> {
  profileStoreEpoch += 1
  try {
    return await saveProfileStoreUnlocked()
  } finally {
    profileStoreEpoch += 1
  }
}

async function saveProfileStoreUnlocked(): Promise<Response | null> {
  const snapshot = getUserStore().exportSnapshot()
  // The in-memory store is now the freshest view of the world, so the next request
  // must not overwrite it with a read that started before this write landed.
  hydratedAt = Date.now()

  if (isSupabasePersistenceAvailable()) {
    const changed = changedSinceHydration(snapshot)
    if (changed === null) {
      // No baseline: nothing has been read, so nothing can be said to be unchanged.
      const saved = await writeSnapshotToSupabase(snapshot)
      if (!saved) {
        return persistenceError('PERSISTENCE_WRITE_FAILED', 'ذخیره در دیتابیس ساپابیس انجام نشد.')
      }
    } else if (changed.size > 0) {
      const saved = await writeSnapshotToSupabase(snapshot, changed)
      if (!saved) {
        // The baseline is deliberately left where it was, so the same change is
        // still outstanding and a later write in this process picks it up rather
        // than silently treating it as saved.
        return persistenceError('PERSISTENCE_WRITE_FAILED', 'ذخیره در دیتابیس ساپابیس انجام نشد.')
      }
    }
    // An empty change set skips the database entirely: nothing about the durable
    // copy can be out of date, because this process holds what was read and has
    // not altered it.
    rememberBaseline(snapshot)
    return null
  }

  if (isFilePersistenceAvailable()) {
    const fileOk = await writeSnapshotToFile(snapshot)
    if (!fileOk) {
      console.error('[Profile] Failed to write snapshot to local file.')
    }
  }

  if (!PROFILE_STORE_URL) {
    return null
  }

  try {
    const response = await fetch(PROFILE_STORE_URL, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...persistenceHeaders(),
      },
      body: JSON.stringify(snapshot),
      cache: 'no-store',
    })
    if (!response.ok) {
      return persistenceError('PERSISTENCE_WRITE_FAILED', 'ذخیره دیتابیس پروفایل انجام نشد.')
    }
    return null
  } catch {
    return persistenceError('PERSISTENCE_WRITE_FAILED', 'اتصال به دیتابیس پروفایل برای ذخیره انجام نشد.')
  }
}

export function describePersistence(): { persistence: string; filePersistence: boolean; supabase: boolean } {
  if (isSupabasePersistenceAvailable()) {
    return { persistence: 'supabase', filePersistence: isFilePersistenceAvailable(), supabase: true }
  }
  if (PROFILE_STORE_URL) {
    return { persistence: 'remote+file', filePersistence: isFilePersistenceAvailable(), supabase: false }
  }
  return { persistence: 'file', filePersistence: isFilePersistenceAvailable(), supabase: false }
}
