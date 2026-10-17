import { getUserStore, type UserStoreSnapshot } from '@/lib/profile/user-store'
import {
  readSnapshotFromFile,
  writeSnapshotToFile,
  isFilePersistenceAvailable,
} from '@/lib/profile/file-persistence'
import {
  readSnapshotFromSupabase,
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
 * Runs a profile read-modify-write cycle with exclusive access to the store.
 *
 * The store keeps the whole user graph in memory, so a request hydrates it from
 * the durable source, mutates it, then writes the entire graph back. Two requests
 * overlapping that cycle both read the same pre-change state, and whichever saves
 * last discards the other's mutation. That is why accepting a friend request could
 * appear to do nothing: the accept was saved, then overwritten by a request that
 * had hydrated before it. Serialising the cycle makes each write build on the
 * previous one, at the cost of one profile request at a time.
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
  if (isSupabasePersistenceAvailable()) {
    try {
      const snapshot = await readSnapshotFromSupabase()
      if (snapshot) {
        getUserStore().importSnapshot(snapshot)
        rememberBaseline(snapshot)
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
  if (hydratedAt > 0 && Date.now() - hydratedAt < HYDRATION_TTL_MS) {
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
