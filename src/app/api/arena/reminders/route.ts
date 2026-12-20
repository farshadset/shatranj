import { jsonResponse } from '@/lib/chess/http'
import { arenaErrorResponse } from '@/lib/arena/errors'
import { setArenaReminder } from '@/lib/arena/service'

export const dynamic = 'force-dynamic'

async function arenaIdFrom(request: Request, bodyNeeded: boolean): Promise<string> {
  if (!bodyNeeded) {
    const url = new URL(request.url)
    const fromQuery = url.searchParams.get('arenaId')
    if (fromQuery) return fromQuery.trim()
  }
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  return String(body.arenaId ?? '').trim()
}

export async function POST(request: Request): Promise<Response> {
  try {
    const arenaId = await arenaIdFrom(request, true)
    if (!arenaId) {
      return jsonResponse(
        { error: { code: 'INVALID_REQUEST', message: 'آرنا انتخاب نشده است.' } },
        400,
      )
    }
    return jsonResponse(await setArenaReminder(request, arenaId, true), 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const arenaId = await arenaIdFrom(request, false)
    if (!arenaId) {
      return jsonResponse(
        { error: { code: 'INVALID_REQUEST', message: 'آرنا انتخاب نشده است.' } },
        400,
      )
    }
    return jsonResponse(await setArenaReminder(request, arenaId, false), 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
