import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore, saveProfileStore } from '@/lib/profile/persistence'

export async function GET(request: Request): Promise<Response> {
  try {
    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    const { searchParams } = new URL(request.url)
    const username = searchParams.get('username') ?? ''

    const result = getUserStore().getNotifications({ username })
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
    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    let body: MarkNotificationsReadBody
    try {
      body = (await request.json()) as MarkNotificationsReadBody
    } catch {
      return Response.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        { status: 400 }
      )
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
