import { jsonResponse } from '@/lib/chess/http'
import { arenaErrorResponse } from '@/lib/arena/errors'
import { joinArenaQueue, leaveArenaQueue } from '@/lib/arena/service'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const arenaId = String(body.arenaId ?? '').trim()
    if (!arenaId) {
      return jsonResponse(
        { error: { code: 'INVALID_REQUEST', message: 'آرنا انتخاب نشده است.' } },
        400,
      )
    }
    return jsonResponse(await joinArenaQueue(request, arenaId), 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    let arenaId = url.searchParams.get('arenaId') ?? ''
    if (!arenaId) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
      arenaId = String(body.arenaId ?? '')
    }
    if (!arenaId) {
      return jsonResponse(
        { error: { code: 'INVALID_REQUEST', message: 'آرنا انتخاب نشده است.' } },
        400,
      )
    }
    return jsonResponse(await leaveArenaQueue(request, arenaId), 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
