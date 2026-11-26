import { ChessApiError } from '@/lib/chess/http'
import type { Database } from '@/lib/profile/database.types'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ALL_GAMES, DEFAULT_IMPORT_GAMES } from './link-store'
import type { ImportJob, ImportLimit, ImportProgress, SyncProvider } from './types'

type JobRow = Database['public']['Tables']['sync_import_jobs']['Row']
type JobInsert = Database['public']['Tables']['sync_import_jobs']['Insert']

/**
 * The queue behind a whole-history import, and the counters its card reads.
 *
 * Only one job may be waiting or running per link; the database enforces that with a
 * partial unique index, so a second click cannot start a second reader. Claiming is a
 * compare-and-swap on `status`, which is what makes it safe for two workers to look at
 * the same queue without a lock.
 *
 * Everything here goes through the service role, like the rest of the sync store.
 */

/**
 * How long a running job may go without a progress write before it is presumed dead.
 *
 * The worker writes at most every couple of seconds while it reads, so a silence this
 * long means the process was killed rather than that the provider is slow. The row is
 * closed as an error and the reader can ask again; the games already written stay.
 */
const STALE_RUNNING_MINUTES = 20

const STALE_ERROR = 'اجرای این واردسازی نیمه‌کاره ماند و به‌عنوان خطا بسته شد.'

function admin() {
  const client = getSupabaseAdmin()
  if (!client) {
    throw new ChessApiError(
      503,
      'PERSISTENCE_UNAVAILABLE',
      'ذخیره‌سازی همگام‌سازی در دسترس نیست.'
    )
  }
  return client
}

function toJob(row: JobRow): ImportJob {
  return {
    id: row.id,
    linkId: row.link_id,
    ownerUsername: row.owner_username,
    provider: row.provider as SyncProvider,
    maxGames: row.max_games === ALL_GAMES ? 'all' : row.max_games,
    status: row.status as ImportJob['status'],
    scanned: row.scanned,
    stored: row.stored,
    skipped: row.skipped,
    error: row.error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }
}

/** The active job for a link, if one is waiting or running. */
async function findActiveJob(linkId: string): Promise<ImportJob | null> {
  const { data, error } = await admin()
    .from('sync_import_jobs')
    .select('*')
    .eq('link_id', linkId)
    .in('status', ['queued', 'running'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
  return data ? toJob(data) : null
}

/**
 * Queues a background import, or returns the one already waiting.
 *
 * Reusing the active job is the intended answer to a second request, not an error: the
 * same history is already being read, and a second reader of it would only compete with
 * the first. The caller decides how many games the run may read; the daily catch-up stays
 * at 100, while a paid plan's first import may ask for the whole history.
 */
export async function enqueueImportJob(params: {
  linkId: string
  ownerUsername: string
  ownerKind: 'account' | 'guest'
  provider: SyncProvider
  /** How many games the run may read, or `'all'` for the whole history. */
  maxGames?: ImportLimit
}): Promise<ImportJob> {
  const existing = await findActiveJob(params.linkId)
  if (existing) return existing

  const insert: JobInsert = {
    link_id: params.linkId,
    owner_username: params.ownerUsername,
    owner_kind: params.ownerKind,
    provider: params.provider,
    max_games:
      params.maxGames === 'all'
        ? ALL_GAMES
        : params.maxGames === undefined
          ? DEFAULT_IMPORT_GAMES
          : Math.min(ALL_GAMES, Math.max(1, Math.floor(params.maxGames))),
  }
  const { data, error } = await admin()
    .from('sync_import_jobs')
    .insert(insert)
    .select('*')
    .single()

  if (error) {
    // Another request inserted between the read above and this write; the partial unique
    // index refused ours, and the one that won is the job to show.
    if (error.code === '23505') {
      const winner = await findActiveJob(params.linkId)
      if (winner) return winner
    }
    throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
  }
  return toJob(data)
}

/** What the screen polls while a job is active. */
export async function listActiveImportJobs(ownerUsername: string): Promise<ImportJob[]> {
  const { data, error } = await admin()
    .from('sync_import_jobs')
    .select('*')
    .eq('owner_username', ownerUsername)
    .in('status', ['queued', 'running'])
    .order('created_at', { ascending: true })
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
  return (data ?? []).map(toJob)
}

/**
 * The last few jobs for an owner, newest first.
 *
 * The screen asks for these in the same poll as the active ones so that a job which
 * finished between two polls can still be reported as done or failed, instead of simply
 * disappearing from the card.
 */
export async function listLatestImportJobs(ownerUsername: string): Promise<ImportJob[]> {
  const { data, error } = await admin()
    .from('sync_import_jobs')
    .select('*')
    .eq('owner_username', ownerUsername)
    .order('created_at', { ascending: false })
    .limit(10)
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
  return (data ?? []).map(toJob)
}

/**
 * Takes the oldest waiting job, or (null) when there is nothing to do.
 *
 * A running row that has stopped writing is closed first: that is how a worker killed by
 * a deploy or a reboot is accounted for, without a second mechanism to clean up after it.
 */
export async function claimNextImportJob(): Promise<ImportJob | null> {
  const client = admin()
  const now = new Date()
  const staleBefore = new Date(now.getTime() - STALE_RUNNING_MINUTES * 60 * 1000).toISOString()

  await client
    .from('sync_import_jobs')
    .update({
      status: 'error',
      error: STALE_ERROR,
      finished_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq('status', 'running')
    .lt('updated_at', staleBefore)

  const { data: next, error } = await client
    .from('sync_import_jobs')
    .select('*')
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
  if (!next) return null

  const startedAt = new Date().toISOString()
  const { data: claimed, error: claimError } = await client
    .from('sync_import_jobs')
    .update({ status: 'running', started_at: startedAt, updated_at: startedAt })
    .eq('id', next.id)
    .eq('status', 'queued')
    .select('*')
    .maybeSingle()
  if (claimError) throw new ChessApiError(500, 'SYNC_STORE_FAILED', claimError.message)
  return claimed ? toJob(claimed) : null
}

/**
 * Writes where the run has got to.
 *
 * Best effort: the caller watches a card, and failing to update a counter must never fail
 * the import it is describing. The filter on `running` keeps a late call from overwriting
 * the counts `finishImportJob` wrote after it.
 */
export async function updateImportJobProgress(
  id: string,
  progress: ImportProgress
): Promise<void> {
  const { error } = await admin()
    .from('sync_import_jobs')
    .update({
      scanned: progress.scanned,
      stored: progress.stored,
      skipped: progress.skipped,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('status', 'running')
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
}

export async function finishImportJob(id: string, progress: ImportProgress): Promise<void> {
  const finishedAt = new Date().toISOString()
  const { error } = await admin()
    .from('sync_import_jobs')
    .update({
      status: 'done',
      scanned: progress.scanned,
      stored: progress.stored,
      skipped: progress.skipped,
      error: null,
      finished_at: finishedAt,
      updated_at: finishedAt,
    })
    .eq('id', id)
    .eq('status', 'running')
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
}

export async function failImportJob(id: string, message: string): Promise<void> {
  const finishedAt = new Date().toISOString()
  const { error } = await admin()
    .from('sync_import_jobs')
    .update({
      status: 'error',
      error: message.slice(0, 500),
      finished_at: finishedAt,
      updated_at: finishedAt,
    })
    .eq('id', id)
    .eq('status', 'running')
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)
}

/**
 * How often a link whose reader asked for the daily catch-up is read again.
 */
const AUTO_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * What a catch-up reads: enough for a day's games, cheap when the day was empty.
 */
const AUTO_SYNC_GAMES = 100

/**
 * How many catch-ups one tick may queue, and how far down the due list it looks.
 *
 * The worker drains one job at a time anyway, so queueing every due link at once would
 * only lengthen the queue. Looking further than it queues keeps links whose attempt
 * failed from occupying the head of the list forever.
 */
const AUTO_SYNC_PER_TICK = 25
const AUTO_SYNC_SCAN_LIMIT = 100

/**
 * Queues a bounded catch-up for every link whose reader asked for one and whose last
 * successful import is a day old.
 *
 * A link with any job from the last day is skipped rather than retried every tick: a
 * provider that keeps failing would otherwise write a new error row every minute and
 * bury the failure that caused it. The failed link tries again on the next day's run.
 */
export async function enqueueDueAutoSyncJobs(): Promise<number> {
  const client = admin()
  const dueBefore = new Date(Date.now() - AUTO_SYNC_INTERVAL_MS).toISOString()

  const { data: links, error } = await client
    .from('account_links')
    .select('id, owner_username, owner_kind, provider, verified')
    .eq('auto_sync', true)
    .or(`last_imported_at.is.null,last_imported_at.lt.${dueBefore}`)
    .order('last_imported_at', { ascending: true, nullsFirst: true })
    .limit(AUTO_SYNC_SCAN_LIMIT)
  if (error) throw new ChessApiError(500, 'SYNC_STORE_FAILED', error.message)

  // Verification is what a link needs to be automated. A lichess token is not required:
  // its public profile and export serve the same history, so a dead token must not stop
  // the daily catch-up.
  const due = (links ?? []).filter((link) => link.verified)
  if (due.length === 0) return 0

  const { data: recent, error: recentError } = await client
    .from('sync_import_jobs')
    .select('link_id')
    .in('link_id', due.map((link) => link.id))
    .gte('created_at', dueBefore)
  if (recentError) throw new ChessApiError(500, 'SYNC_STORE_FAILED', recentError.message)

  const recentlyTried = new Set((recent ?? []).map((job) => job.link_id))
  let queued = 0
  for (const link of due) {
    if (queued >= AUTO_SYNC_PER_TICK) break
    if (recentlyTried.has(link.id)) continue
    await enqueueImportJob({
      linkId: link.id,
      ownerUsername: link.owner_username,
      ownerKind: link.owner_kind === 'guest' ? 'guest' : 'account',
      provider: link.provider as SyncProvider,
      maxGames: AUTO_SYNC_GAMES,
    })
    queued += 1
  }
  return queued
}
