import { isAdminApiRequest } from '@/lib/admin/guard'
import { jsonResponse } from '@/lib/chess/http'
import { getActiveRewriteJob, getRewriteJob } from '@/lib/news/deepseek/job'

export const dynamic = 'force-dynamic'

/**
 * The job's progress. With no `jobId`, returns whatever is running: that is how a desk
 * that was reloaded in the middle of a batch finds the job again. A finished job is
 * still returned by its id for a while, so the final error list does not disappear the
 * instant the last article is done.
 */
export async function GET(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const jobId = new URL(request.url).searchParams.get('jobId')?.trim()
  const job = jobId ? getRewriteJob(jobId) : getActiveRewriteJob()

  if (jobId && !job) {
    return jsonResponse(
      { error: { code: 'REWRITE_JOB_NOT_FOUND', message: 'کار بازنویسی پیدا نشد.' } },
      404,
    )
  }

  return jsonResponse({ job }, 200)
}
