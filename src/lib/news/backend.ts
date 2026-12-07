import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Where the news pipeline keeps what it has: articles, bodies and rewrites.
 *
 * One answer for all three. An archive whose list is in the database and whose bodies
 * are on a disk the server cannot see is a page that links to articles it cannot open,
 * so the list and its bodies must not be allowed to choose differently.
 *
 * `NEWS_STORE` forces the answer, which is what the laptop scripts use: their own
 * `.env.local` points at the local stack, while the work they do belongs in the hosted
 * project. Otherwise a configured database wins over the disk, and a machine with
 * neither keeps its news in files.
 */
export type NewsBackend = 'supabase' | 'disk'

export function resolveNewsBackend(): NewsBackend {
  const forced = process.env.NEWS_STORE?.trim().toLowerCase()
  if (forced === 'disk') return 'disk'
  if (getSupabaseAdmin()) return 'supabase'
  if (forced === 'supabase') {
    throw new Error(
      'NEWS_STORE=supabase but Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
    )
  }
  return 'disk'
}
