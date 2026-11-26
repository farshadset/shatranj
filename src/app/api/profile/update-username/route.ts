import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore, saveProfileStore } from '@/lib/profile/persistence'
import { remapOAuthAccountsOnRename } from '@/lib/auth/google-account'
import { attachPlayerSession } from '@/lib/auth/session'
import { guardPlayerSession } from '@/lib/auth/player-session-guard'

interface UpdateUsernameBody {
  currentUsername: string
  newUsername: string
}

export async function POST(request: Request): Promise<Response> {
  try {
    let body: UpdateUsernameBody
    try {
      body = (await request.json()) as UpdateUsernameBody
    } catch {
      return Response.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        { status: 400 }
      )
    }

    const guard = await guardPlayerSession(request, body.currentUsername, { mutation: true })
    if (guard) {
      return guard
    }

    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    const currentUsername = body.currentUsername ?? ''
    const result = getUserStore().updateUsername({
      currentUsername,
      newUsername: body.newUsername ?? '',
    })

    const saveError = await saveProfileStore()
    if (saveError) {
      return saveError
    }

    await remapOAuthAccountsOnRename({
      fromUsername: currentUsername,
      toUsername: result.username,
    })

    const response = Response.json({ user: result }, { status: 200 })
    if (currentUsername.trim().toLowerCase() !== result.username.trim().toLowerCase()) {
      return attachPlayerSession(response, result.username)
    }
    return response
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
