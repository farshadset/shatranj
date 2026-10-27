import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { AdminDataUnavailableError, deleteChatMessage, listChat } from '@/lib/admin/data'

/**
 * The chat log, and the one thing an administrator may do to it: remove a message.
 *
 * Messages are ordinary rows, so removal is real deletion — there is nothing behind it
 * to restore. The panel shows the newest window of messages, scoped to one room when a
 * room id is given, because that is how a complaint usually arrives.
 */

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const params = new URL(request.url).searchParams
  const limitRaw = Number(params.get('limit'))
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 100

  try {
    const messages = await listChat({ roomId: params.get('room') ?? '', limit })
    return jsonResponse({ messages }, 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/chat] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/chat] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const id = new URL(request.url).searchParams.get('id') ?? ''
  if (id.trim().length === 0) {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'شناسه پیام ارسال نشده است.' } },
      400,
    )
  }

  try {
    const deleted = await deleteChatMessage(id)
    if (deleted === 0) {
      return jsonResponse(
        { error: { code: 'NOT_FOUND', message: 'پیامی با این شناسه پیدا نشد.' } },
        404,
      )
    }
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/chat] delete failed', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/chat] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
