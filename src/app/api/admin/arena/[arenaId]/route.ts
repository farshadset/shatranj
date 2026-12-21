import { jsonResponse } from '@/lib/chess/http'
import { requireAdminApi } from '@/lib/admin/guard'
import { arenaErrorResponse } from '@/lib/arena/errors'
import {
  cancelArenaEvent,
  deleteArenaHistory,
  setArenaPublished,
  updateArenaEvent,
  type ArenaInput,
} from '@/lib/arena/admin'

export const dynamic = 'force-dynamic'

export async function PATCH(request: Request, props: { params: Promise<{ arenaId: string }> }): Promise<Response> {
  const params = await props.params;
  const guard = await requireAdminApi('arena.manage')
  if (!guard.ok) return guard.response
  try {
    const body = (await request.json().catch(() => ({}))) as ArenaInput & { action?: unknown }
    if (body.action === 'publish' || body.action === 'unpublish') {
      await setArenaPublished(params.arenaId, body.action === 'publish')
      return jsonResponse({ ok: true }, 200)
    }
    const arena = await updateArenaEvent(params.arenaId, body)
    return jsonResponse({ arena }, 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}

export async function DELETE(request: Request, props: { params: Promise<{ arenaId: string }> }): Promise<Response> {
  const params = await props.params;
  const guard = await requireAdminApi('arena.manage')
  if (!guard.ok) return guard.response
  try {
    const action = new URL(request.url).searchParams.get('action')
    if (action === 'delete-history') {
      await deleteArenaHistory(params.arenaId)
    } else {
      await cancelArenaEvent(params.arenaId)
    }
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
