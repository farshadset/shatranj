import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { ArenaError, arenaErrorResponse } from '@/lib/arena/errors'
import { createArenaEvent, getAdminArenaData, type ArenaInput } from '@/lib/arena/admin'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const guard = await requireAdminApi('arena.view')
  if (!guard.ok) return guard.response
  try {
    return jsonResponse(await getAdminArenaData(), 200)
  } catch (error) {
    if (error instanceof ArenaError) return arenaErrorResponse(error)
    console.warn('[admin/arena] read failed', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}

export async function POST(request: Request): Promise<Response> {
  const guard = await requireAdminApi('arena.manage')
  if (!guard.ok) return guard.response
  try {
    const body = (await request.json().catch(() => ({}))) as ArenaInput
    const arena = await createArenaEvent(body)
    return jsonResponse({ arena }, 201)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
