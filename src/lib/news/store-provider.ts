import { createDiskNewsStore } from './disk-store'
import { createSupabaseNewsStore } from './supabase-news-store'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { resolveNewsBackend } from './backend'
import type { NewsStore } from './store'

/**
 * Which store the news is kept in.
 *
 * Three implementations now, chosen here and nowhere else. The news pipeline only ever
 * sees a `NewsStore`, which is the reason the interface was written down before the
 * first implementation rather than after.
 *
 *  - **Supabase**, when the database is configured and reachable. Survives a serverless
 *    deployment, where a filesystem is thrown away between invocations, and is shared
 *    between instances.
 *  - **Disk**, otherwise. A machine with no database configured still keeps its articles,
 *    and keeps them across a restart. It cannot be shared and cannot survive a cold
 *    start, which is why it is the fallback rather than the answer.
 *
 * The choice is by environment rather than by a flag, so that a deployment which forgets
 * to set one gets the store that works rather than an error. `NEWS_STORE` can force it
 * either way, which is what makes the failure testable: a machine that meant to use the
 * database and cannot reach it should be able to say so in a log line rather than
 * quietly serving a stale file.
 */
export function getNewsStore(): NewsStore {
  // The backend decision is shared with the body store, so the list and the bodies it
  // points at can never end up in two different places. `resolveNewsBackend` also keeps
  // the "asked for by name and not available" case a loud error rather than a silent
  // fallback to a disk the next process cannot see.
  const backend = resolveNewsBackend()
  if (backend === 'supabase') {
    const client = getSupabaseAdmin()
    if (!client) {
      throw new Error(
        'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      )
    }
    return createSupabaseNewsStore(client)
  }

  if (!getSupabaseAdmin()) {
    console.warn('[news] no database configured; keeping news on disk')
  }
  return createDiskNewsStore()
}