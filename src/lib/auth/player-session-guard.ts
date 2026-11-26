import { crossOriginRejection } from '@/lib/security/request-guards'
import { readPlayerSessionToken, verifyPlayerToken } from '@/lib/auth/session'

const NO_SESSION_MESSAGE = 'برای این عملیات باید دوباره وارد حساب کاربری شوی.'
const MISMATCH_MESSAGE = 'این نشست با حساب درخواستی هم‌خوان نیست.'

export function noSessionResponse(): Response {
  return Response.json(
    { error: { code: 'NO_SESSION', message: NO_SESSION_MESSAGE } },
    { status: 401, headers: { 'Cache-Control': 'no-store' } },
  )
}

export function sessionMismatchResponse(): Response {
  return Response.json(
    { error: { code: 'SESSION_MISMATCH', message: MISMATCH_MESSAGE } },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function playerSessionUsername(request: Request): Promise<string | null> {
  return verifyPlayerToken(readPlayerSessionToken(request))
}

export async function guardPlayerSession(
  request: Request,
  expectedUsername: unknown,
  options: { mutation?: boolean } = {},
): Promise<Response | null> {
  if (options.mutation) {
    const crossOrigin = crossOriginRejection(request)
    if (crossOrigin) return crossOrigin
  }

  const username = await playerSessionUsername(request)
  if (!username) return noSessionResponse()

  if (typeof expectedUsername !== 'string' || !expectedUsername.trim()) {
    return sessionMismatchResponse()
  }
  if (username.trim().toLowerCase() !== expectedUsername.trim().toLowerCase()) {
    return sessionMismatchResponse()
  }
  return null
}
