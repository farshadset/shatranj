import { jsonResponse } from '@/lib/chess/http'
import { isAdminConfigured, verifyAdminToken, createAdminToken, adminCookieOptions, SESSION_TTL_SECONDS } from '@/lib/admin/session'
import { ORIGIN, verifyChallenge, base64urlDecode } from '@/lib/admin/webauthn'
import { requireClient } from '@/lib/supabase/admin'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE } from '@/lib/admin/session'

export const dynamic = 'force-dynamic'

function serializeCookie(name: string, value: string, options: Record<string, unknown>): string {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    `HttpOnly`,
    `SameSite=${options.sameSite}`,
  ]
  if (options.secure) attributes.push('Secure')
  return attributes.join('; ')
}

export async function POST(request: Request) {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)
  if (!signedIn) return jsonResponse({ error: { message: 'Unauthorized' } }, 401)
  if (!isAdminConfigured()) return jsonResponse({ error: { message: 'Not configured' } }, 503)

  let body: any
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ error: { message: 'Invalid body' } }, 400)
  }

  const { credential, challengeToken } = body || {}
  if (!credential || !challengeToken) return jsonResponse({ error: { message: 'Missing' } }, 400)

  const secret = process.env.ADMIN_PASSWORD || ''
  const verified = verifyChallenge(secret, challengeToken)
  if (!verified.valid) return jsonResponse({ error: { message: 'Invalid challenge' } }, 401)

  try {
    const response = credential.response || {}
    const clientDataJSON = base64urlDecode(response.clientDataJSON || '')
    const clientData = JSON.parse(clientDataJSON.toString())
    if (clientData.type !== 'webauthn.get') return jsonResponse({ error: { message: 'Invalid type' } }, 400)
    if (clientData.origin !== ORIGIN && clientData.origin !== 'http://localhost:3001') return jsonResponse({ error: { message: 'Invalid origin' } }, 400)
    if (clientData.challenge !== verified.challenge) return jsonResponse({ error: { message: 'Invalid challenge' } }, 400)

    const admin = requireClient()
    // admin_passkeys is ahead of the generated types; reads and writes here keep
    // their column contracts local, the way site-games.ts types its ladder rows.
    const { data } = await admin
      .from('admin_passkeys' as never)
      .select('*')
      .eq('credential_id', credential.id)
      .maybeSingle()
    const passkey = data as { id: string } | null
    if (!passkey) return jsonResponse({ error: { message: 'Not registered' } }, 401)

    await admin
      .from('admin_passkeys' as never)
      .update({ last_used_at: new Date().toISOString() } as never)
      .eq('id', passkey.id)

    const token = await createAdminToken()
    if (!token) return jsonResponse({ error: { message: 'Failed' } }, 500)
    const res = jsonResponse({ success: true }, 200)
    res.headers.append('Set-Cookie', serializeCookie(ADMIN_COOKIE, token, adminCookieOptions(SESSION_TTL_SECONDS)))
    return res
  } catch (e) {
    console.error('[admin/webauthn/auth]', e)
    return jsonResponse({ error: { message: 'Failed' } }, 500)
  }
}
