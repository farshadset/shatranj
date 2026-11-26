import {
  clearPlayerSessionCookie,
  readPlayerSessionToken,
  verifyPlayerToken,
} from '@/lib/auth/session'
import { crossOriginRejection } from '@/lib/security/request-guards'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request): Promise<Response> {
  const username = await verifyPlayerToken(readPlayerSessionToken(request))
  if (!username) {
    return Response.json(
      { error: { code: 'NO_SESSION', message: 'نشست فعالی وجود ندارد.' } },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  return Response.json(
    { username },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function DELETE(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const response = Response.json(
    { ok: true },
    { headers: { 'Cache-Control': 'no-store' } },
  )
  response.headers.append('Set-Cookie', clearPlayerSessionCookie())
  return response
}
