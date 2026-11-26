import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore, saveProfileStore } from '@/lib/profile/persistence'
import { guardPlayerSession } from '@/lib/auth/player-session-guard'
import {
  checkCredentialRateLimit,
  recordCredentialFailure,
  recordCredentialSuccess,
  tooManyRequests,
} from '@/lib/security/rate-limit'

interface ChangePasswordBody {
  username: string
  currentPassword: string
  newPassword: string
  confirmNewPassword: string
}

export async function POST(request: Request): Promise<Response> {
  try {
    let body: ChangePasswordBody
    try {
      body = (await request.json()) as ChangePasswordBody
    } catch {
      return Response.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        { status: 400 }
      )
    }

    const rate = checkCredentialRateLimit({
      scope: 'change-password',
      request,
      username: body.username,
    })
    if (!rate.allowed) {
      return tooManyRequests(rate)
    }

    const guard = await guardPlayerSession(request, body.username, { mutation: true })
    if (guard) {
      return guard
    }

    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    let result: { username: string }
    try {
      result = getUserStore().changePassword({
        username: body.username ?? '',
        currentPassword: body.currentPassword ?? '',
        nextPassword: body.newPassword ?? '',
        confirmNextPassword: body.confirmNewPassword ?? '',
      })
    } catch (error: unknown) {
      const apiError = asProfileApiError(error)
      if (apiError.code === 'INVALID_CREDENTIALS' || apiError.code === 'USER_NOT_FOUND') {
        recordCredentialFailure({
          scope: 'change-password',
          request,
          username: body.username,
        })
      }
      return Response.json(
        { error: { code: apiError.code, message: apiError.message } },
        { status: apiError.status }
      )
    }

    const saveError = await saveProfileStore()
    if (saveError) {
      return saveError
    }

    recordCredentialSuccess({ scope: 'change-password', request, username: body.username })
    return Response.json({ user: result }, { status: 200 })
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
