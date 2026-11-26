import { isAdminApiRequest } from '@/lib/admin/guard'
import { jsonResponse } from '@/lib/chess/http'
import { undoNewsRewrite } from '@/lib/news/deepseek/job'

export const dynamic = 'force-dynamic'

/**
 * Restores the text the article had before the last DeepSeek rewrite.
 *
 * This is deliberately available even when `DEEPSEEK_BROWSER` is off: undo only touches
 * the database, and an administrator who deployed the rewritten text should be able to
 * take it back from a machine that is not the rewrite laptop.
 */
export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  let key = ''
  try {
    const body = (await request.json()) as { key?: unknown }
    if (typeof body.key === 'string') key = body.key.trim()
  } catch {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'بدنه‌ی درخواست خوانده نشد.' } },
      400,
    )
  }

  if (!key) {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'خبری برای بازگردانی انتخاب نشده است.' } },
      400,
    )
  }

  try {
    const restored = await undoNewsRewrite(key)
    if (!restored) {
      return jsonResponse(
        {
          error: {
            code: 'NOTHING_TO_UNDO',
            message: 'نسخهٔ قبلی برای این خبر ذخیره نشده است.',
          },
        },
        404,
      )
    }
    return jsonResponse({ restored }, 200)
  } catch (error) {
    console.warn('[admin/news] could not undo a rewrite', error)
    return jsonResponse(
      { error: { code: 'REWRITE_UNAVAILABLE', message: 'بازگردانی ممکن نشد.' } },
      503,
    )
  }
}
