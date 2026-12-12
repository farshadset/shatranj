import { asApiError } from '@/lib/chess/http'
import { runImport } from './import'
import { DEFAULT_IMPORT_GAMES } from './link-store'
import { invalidateMergedRatingGames } from './merged-ratings'
import { recomputeMergedRatings } from './rating-merge'
import {
  claimNextImportJob,
  failImportJob,
  finishImportJob,
  updateImportJobProgress,
} from './job-store'
import type { ImportJob, ImportProgress } from './types'

/**
 * How often a running job writes its counters.
 *
 * The card polls every few seconds; writing on every streamed chunk or batch would be
 * more database traffic than the import itself. The final counts are written by
 * `finishImportJob`, so skipping intermediate writes never loses the summary.
 */
const PROGRESS_INTERVAL_MS = 1500

/**
 * Runs at most one queued import.
 *
 * One at a time on purpose: each import holds a provider connection and writes in
 * bursts, and keeping them serial keeps the database load predictable on the
 * 2 vCPU Arvan box. The cron container calls this in its own loop; the database
 * claim is what decides whether there is work, so a second caller finds nothing
 * and returns immediately.
 *
 * A job written before `max_games` was enforced has NULL there; those rows are read at
 * the same 300-game ceiling as everything else rather than reopening whole history. A
 * job with the all-games sentinel is mapped back to `'all'` by the store.
 */
export async function runNextImportJob(): Promise<{ ran: boolean; job: ImportJob | null }> {
  const job = await claimNextImportJob()
  if (!job) return { ran: false, job: null }

  let lastWrite = 0
  const report = (progress: ImportProgress) => {
    const now = Date.now()
    if (now - lastWrite < PROGRESS_INTERVAL_MS) return
    lastWrite = now
    void updateImportJobProgress(job.id, progress).catch(() => undefined)
  }

  try {
    const summary = await runImport({
      ownerUsername: job.ownerUsername,
      provider: job.provider,
      maxGames: job.maxGames ?? DEFAULT_IMPORT_GAMES,
      onProgress: report,
    })
    await finishImportJob(job.id, {
      scanned: summary.scanned,
      stored: summary.stored,
      skipped: summary.skipped,
    })
    invalidateMergedRatingGames(job.ownerUsername)
    await recomputeMergedRatings(job.ownerUsername)
    return {
      ran: true,
      job: {
        ...job,
        status: 'done',
        scanned: summary.scanned,
        stored: summary.stored,
        skipped: summary.skipped,
        error: null,
        finishedAt: summary.finishedAt,
      },
    }
  } catch (error) {
    const apiError = asApiError(error)
    await failImportJob(job.id, apiError.message).catch(() => undefined)
    return {
      ran: true,
      job: {
        ...job,
        status: 'error',
        error: apiError.message,
        finishedAt: new Date().toISOString(),
      },
    }
  }
}
