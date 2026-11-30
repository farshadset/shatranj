import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import {
  AdminDataUnavailableError,
  BackupAlreadyQueuedError,
  requestBackupRun,
} from '@/lib/admin/data'

export const dynamic = 'force-dynamic'

/**
 * Queues a backup or restore test for the host-side script.
 *
 * The request is deliberately small: it writes one row and returns. `pg_dump` and the
 * temporary restore container run on the host, where the database URL and backup disk
 * live, not inside the web container.
 */
export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  let kind: 'backup' | 'restore_test' = 'backup'
  try {
    const body = (await request.json()) as { kind?: unknown }
    if (body.kind === 'restore_test') kind = 'restore_test'
  } catch {
    return jsonResponse(
      { error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } },
      400,
    )
  }

  try {
    const run = await requestBackupRun(kind)
    return jsonResponse({ ok: true, run }, 202)
  } catch (error) {
    if (error instanceof BackupAlreadyQueuedError) {
      return jsonResponse(
        { error: { code: 'ALREADY_QUEUED', message: error.message } },
        409,
      )
    }
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/backups] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/backups] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
