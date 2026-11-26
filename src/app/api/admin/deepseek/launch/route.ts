import { isAdminApiRequest } from '@/lib/admin/guard'
import { jsonResponse } from '@/lib/chess/http'
import {
  isDeepSeekEnabled,
  launchDeepSeekChrome,
} from '@/lib/news/deepseek/cdp'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Starts the dedicated debug Chrome, or opens the DeepSeek tab in one that is already
 * running. The browser is intentionally visible: the administrator has to log in to
 * DeepSeek once, and a hidden browser would make that impossible to diagnose.
 */
export async function POST(): Promise<Response> {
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

  try {
    const result = await launchDeepSeekChrome()
    return jsonResponse(result, 200)
  } catch (error) {
    console.warn('[admin/deepseek] launch failed', error)
    return jsonResponse(
      {
        error: {
          code: 'DEEPSEEK_LAUNCH_FAILED',
          message: 'مرورگر دیباگ باز نشد. مسیر Chrome را بررسی کنید.',
          detail: error instanceof Error ? error.message : String(error),
        },
      },
      503,
    )
  }
}
