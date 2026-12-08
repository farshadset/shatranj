import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore, saveProfileStore } from '@/lib/profile/persistence'
import { guardCredentialAuth } from '@/lib/auth/login-guard'
import { attachPlayerSession } from '@/lib/auth/session'
import {
  consumeRegistrationBudget,
  tooManyRequests,
} from '@/lib/security/rate-limit'
import { passwordSignupRefusal } from '@/lib/auth/password-signup'

interface RegisterBody {
  username: string
  password: string
  confirmPassword: string
  captchaToken?: string
}

export async function POST(request: Request): Promise<Response> {
  const refusal = passwordSignupRefusal()
  if (refusal) return refusal
  try {
    let body: RegisterBody
    try {
      body = (await request.json()) as RegisterBody
    } catch {
      return Response.json(
        { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } },
        { status: 400 }
      )
    }

    // Checked before hydration so a flood of credential attempts cannot queue up
    // database work behind the profile lock.
    const budget = consumeRegistrationBudget({ scope: 'register', request })
    if (!budget.allowed) {
      return tooManyRequests(budget)
    }

    const guard = await guardCredentialAuth(request, body, 'register')
    if (guard) {
      return guard
    }

    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    const result = getUserStore().register({
      username: body.username ?? '',
      password: body.password ?? '',
      confirmPassword: body.confirmPassword ?? '',
    })

    const saveError = await saveProfileStore()
    if (saveError) {
      return saveError
    }

    return attachPlayerSession(Response.json({ user: result }, { status: 201 }), result.username)
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
