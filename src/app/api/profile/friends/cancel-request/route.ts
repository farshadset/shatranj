import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore, saveProfileStore } from '@/lib/profile/persistence'
import { guardPlayerSession } from '@/lib/auth/player-session-guard'

interface CancelFriendRequestBody {
  username: string
  toUsername: string
}

export async function POST(request: Request): Promise<Response> {
  try {
    let body: CancelFriendRequestBody
    try {
      body = (await request.json()) as CancelFriendRequestBody
    } catch {
      return Response.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        { status: 400 }
      )
    }

    const guard = await guardPlayerSession(request, body.username, { mutation: true })
    if (guard) {
      return guard
    }

    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    const result = getUserStore().cancelOutgoingRequest({
      username: body.username ?? '',
      toUsername: body.toUsername ?? '',
    })

    const saveError = await saveProfileStore()
    if (saveError) {
      return saveError
    }

    return Response.json({ request: result }, { status: 200 })
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
