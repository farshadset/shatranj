import { asApiError, jsonResponse } from '@/lib/chess/http'
import {
  enqueueDueAutoSyncJobs,
  listActiveImportJobs,
  listLatestImportJobs,
} from '@/lib/sync/job-store'
import { runNextImportJob } from '@/lib/sync/job-worker'
import { resolveOwner } from '@/lib/sync/owner'

/**
 * The import queue: what the card polls, and what the cron worker drains.
 *
 * GET belongs to the reader's screen and needs no other authority than the owner name it
 * already uses for `/api/sync`. POST belongs to the server: it queues the daily catch-ups
 * whose links are due, then runs at most one waiting import. It takes long enough that its
 * caller is the cron container with a generous timeout, not a browser. Both answers are
 * about a run, never about a profile's games.
 */
export const dynamic = 'force-dynamic'

function isAuthorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false

  const bearer = request.headers.get('authorization') ?? ''
  if (bearer.replace(/^Bearer\s+/i, '') === secret) return true

  return request.headers.get('x-cron-secret')?.trim() === secret
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const owner = resolveOwner(params.get('owner'), params.get('ownerKind'))

    // The latest jobs are returned alongside the active ones so a run that finished
    // between two polls can be reported as done or failed, rather than disappearing.
    const [activeJobs, latestJobs] = await Promise.all([
      listActiveImportJobs(owner.username),
      listLatestImportJobs(owner.username),
    ])

    return jsonResponse({ activeJobs, latestJobs }, 200)
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isAuthorised(request)) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401
    )
  }

  try {
    // Scheduled first, so a link that became due can use this very call instead of
    // waiting for the next one a minute later.
    const scheduled = await enqueueDueAutoSyncJobs()
    const result = await runNextImportJob()
    return jsonResponse({ ...result, scheduled }, 200)
  } catch (error) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
