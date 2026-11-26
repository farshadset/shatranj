import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore, saveProfileStore } from '@/lib/profile/persistence'
import {
  guardPlayerSession,
  noSessionResponse,
  playerSessionUsername,
  sessionMismatchResponse,
} from '@/lib/auth/player-session-guard'

export async function GET(request: Request): Promise<Response> {
  try {
    const { searchParams } = new URL(request.url)
    const sessionUsername = await playerSessionUsername(request)
    if (!sessionUsername) {
      return noSessionResponse()
    }

    const requested = (searchParams.get('username') ?? '').trim()
    if (requested && requested.toLowerCase() !== sessionUsername.toLowerCase()) {
      return sessionMismatchResponse()
    }

    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    const result = getUserStore().getNotifications({ username: sessionUsername })
    return Response.json(result, { status: 200 })
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}

interface MarkNotificationsReadBody {
  username: string
  notificationIds?: string[]
}

export async function POST(request: Request): Promise<Response> {
  try {
    let body: MarkNotificationsReadBody
    try {
      body = (await request.json()) as MarkNotificationsReadBody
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

    const result = getUserStore().markNotificationsRead({
      username: body.username ?? '',
      notificationIds: Array.isArray(body.notificationIds) ? body.notificationIds : [],
    })

    const saveError = await saveProfileStore()
    if (saveError) {
      return saveError
    }

    return Response.json(result, { status: 200 })
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
