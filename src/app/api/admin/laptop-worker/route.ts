import { jsonResponse, parseJson } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import {
  readLaptopWorkerState,
  setLaptopWorkerEnabled,
} from '@/lib/chess/anti-cheat/laptop-worker'
import { summariseLaptopJobs } from '@/lib/chess/anti-cheat/laptop-jobs'

/**
 * The laptop worker switch, read and written from the anti-cheat panel.
 *
 * Reading needs `anti-cheat.view`; turning it on or off needs
 * `anti-cheat.manage`. The heartbeat in the same row is written by the worker on
 * the manager's machine, not here.
 */
export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const guard = await requireAdminApi('anti-cheat.view')
  if (!guard.ok) return guard.response
  try {
    const [state, jobs] = await Promise.all([
      readLaptopWorkerState(),
      summariseLaptopJobs(),
    ])
    return jsonResponse({ state, jobs }, 200)
  } catch (error) {
    console.warn('[admin/laptop-worker] read failed', error)
    return jsonResponse(
      { error: { code: 'DATA_UNAVAILABLE', message: 'خواندن وضعیت ماشین مدیر ممکن نشد.' } },
      503,
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  const guard = await requireAdminApi('anti-cheat.manage')
  if (!guard.ok) return guard.response

  const body = await parseJson<{ enabled?: unknown }>(request)
  if (typeof body.enabled !== 'boolean') {
    return jsonResponse(
      { error: { code: 'INVALID_REQUEST', message: 'وضعیت روشن/خاموش مشخص نیست.' } },
      400,
    )
  }

  try {
    const state = await setLaptopWorkerEnabled(body.enabled, guard.principal.username)
    return jsonResponse({ state, jobs: await summariseLaptopJobs() }, 200)
  } catch (error) {
    console.warn('[admin/laptop-worker] write failed', error)
    return jsonResponse(
      { error: { code: 'WRITE_FAILED', message: 'ثبت وضعیت ممکن نشد.' } },
      503,
    )
  }
}
