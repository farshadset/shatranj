import { createDiskNewsStore } from './disk-store'
import type { NewsStore } from './store'

/**
 * Which store the news is kept in.
 *
 * The disk store for now. The site owner has not approved the database schema yet, so
 * news lives in `.news-data/news.json` — the same local-file trade the profile store made
 * before Supabase existed, and a real store in the meantime: articles survive a restart
 * and are not fetched or translated twice.
 *
 * When the database is signed off this function returns that store instead. Nothing else
 * changes: the news pipeline only ever sees a `NewsStore`, which is the reason the
 * interface was written down before the first implementation rather than after.
 */
export function getNewsStore(): NewsStore {
  return createDiskNewsStore()
}