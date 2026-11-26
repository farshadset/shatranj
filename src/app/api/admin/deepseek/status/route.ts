import { isAdminApiRequest } from '@/lib/admin/guard'
import { jsonResponse } from '@/lib/chess/http'
import {
  getDeepSeekStatus,
  isDeepSeekEnabled,
} from '@/lib/news/deepseek/cdp'

export const dynamic = 'force-dynamic'

/**
 * Whether the rewrite panel should exist, and whether the browser is ready.
 *
 * `enabled` is false on the server that has no Chrome; the desk hides the whole panel
 * instead of offering a button that cannot work. A missing debug Chrome is not an error
 * worth a red badge until someone asks to launch it, so `running: false` is a normal
 * answer.
 */
export async function GET(): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  if (!isDeepSeekEnabled()) {
    return jsonResponse(
      { enabled: false, running: false, loggedIn: false, error: null },
      200,
    )
  }

  try {
    return jsonResponse(await getDeepSeekStatus(), 200)
  } catch (error) {
    console.warn('[admin/deepseek] status failed', error)
    return jsonResponse(
      {
        enabled: true,
        running: false,
        loggedIn: false,
        error: 'وضعیت مرورگر دیباگ خوانده نشد.',
      },
      200,
    )
  }
}
