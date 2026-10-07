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
 */
export async function saveProfileStore(): Promise<Response | null> {
  const snapshot = getUserStore().exportSnapshot()
  // The in-memory store is now the freshest view of the world, so the next request
  // must not overwrite it with a read that started before this write landed.
  hydratedAt = Date.now()

  if (isSupabasePersistenceAvailable()) {
    const saved = await writeSnapshotToSupabase(snapshot)
    if (!saved) {
      return persistenceError('PERSISTENCE_WRITE_FAILED', 'ذخیره در دیتابیس ساپابیس انجام نشد.')
    }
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
