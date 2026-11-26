import { isAdminApiRequest } from '@/lib/admin/guard'
import { jsonResponse } from '@/lib/chess/http'
import { isDeepSeekEnabled } from '@/lib/news/deepseek/cdp'
import {
  RewriteJobBusyError,
  startRewriteJob,
} from '@/lib/news/deepseek/job'

export const dynamic = 'force-dynamic'

/**
 * Starts one rewrite job. The job runs in the background and the desk polls it, because a
 * batch of long articles can take minutes and holding the HTTP request open would make
 * every browser or proxy timeout look like a failed rewrite.
 */
export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  if (!isDeepSeekEnabled()) {
    return jsonResponse(
      {
        error: {
          code: 'DEEPSEEK_DISABLED',
          message: 'این قابلیت فقط روی لپ‌تاپ مدیر و با DEEPSEEK_BROWSER=1 فعال است.',
        },
      },
      403,
    )
  }

  let keys: string[] = []
  try {
    const body = (await request.json()) as { keys?: unknown }
    if (Array.isArray(body.keys)) {
      keys = body.keys.filter(
        (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
      )
    }
  } catch {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'بدنه‌ی درخواست خوانده نشد.' } },
      400,
    )
  }

  if (keys.length === 0) {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'هیچ خبری برای بازنویسی انتخاب نشده است.' } },
      400,
    )
  }

  try {
    return jsonResponse({ job: startRewriteJob(keys) }, 202)
  } catch (error) {
    if (error instanceof RewriteJobBusyError) {
      return jsonResponse(
        {
          error: {
            code: 'REWRITE_JOB_BUSY',
            message: 'یک کار بازنویسی در حال اجراست؛ تا تمام شدن آن صبر کنید.',
          },
          job: error.job,
        },
        409,
      )
    }
    console.warn('[admin/news] could not start a rewrite job', error)
    return jsonResponse(
      {
        error: {
          code: 'REWRITE_UNAVAILABLE',
          message: error instanceof Error ? error.message : 'شروع بازنویسی ممکن نشد.',
        },
      },
      503,
    )
  }
}
