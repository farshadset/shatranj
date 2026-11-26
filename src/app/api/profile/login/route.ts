import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore } from '@/lib/profile/persistence'
import { guardCredentialAuth } from '@/lib/auth/login-guard'
import { attachPlayerSession } from '@/lib/auth/session'
import {
  checkCredentialRateLimit,
  recordCredentialFailure,
  recordCredentialSuccess,
  tooManyRequests,
} from '@/lib/security/rate-limit'

interface LoginBody {
  username: string
  password: string
  captchaToken?: string
}

export async function POST(request: Request): Promise<Response> {
  try {
    let body: LoginBody
    try {
      body = (await request.json()) as LoginBody
    } catch {
      return Response.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        { status: 400 }
      )
    }

    // Checked before hydration so a flood of credential attempts cannot queue up
    // database work behind the profile lock.
    const rate = checkCredentialRateLimit({
      scope: 'login',
      request,
      username: body.username,
    })
    if (!rate.allowed) {
      return tooManyRequests(rate)
    }

    const guard = await guardCredentialAuth(request, body, 'login')
    if (guard) {
      return guard
    }

    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    let result: { username: string }
    try {
      result = getUserStore().login({
        username: body.username ?? '',
        password: body.password ?? '',
      })
    } catch (error: unknown) {
      const apiError = asProfileApiError(error)
      if (apiError.code === 'INVALID_CREDENTIALS' || apiError.code === 'USER_NOT_FOUND') {
        recordCredentialFailure({
          scope: 'login',
          request,
          username: body.username,
        })
      }
      return Response.json(
        { error: { code: apiError.code, message: apiError.message } },
        { status: apiError.status },
      )
    }

    recordCredentialSuccess({ scope: 'login', request, username: body.username })
    return attachPlayerSession(Response.json({ user: result }, { status: 200 }), result.username)
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
