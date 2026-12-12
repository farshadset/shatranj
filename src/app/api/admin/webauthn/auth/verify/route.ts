import type { AuthenticationResponseJSON } from '@simplewebauthn/server'
import { verifyAuthenticationResponse } from '@simplewebauthn/server'
import { jsonResponse } from '@/lib/chess/http'
import { crossOriginRejection } from '@/lib/security/request-guards'
import {
  ADMIN_COOKIE,
  SESSION_TTL_SECONDS,
  adminCookieOptions,
  createAdminToken,
  createAdminTokenFor,
  isAdminConfigured,
} from '@/lib/admin/session'
import {
  challengeSecret,
  verifyChallenge,
  webauthnOrigin,
  webauthnRpId,
} from '@/lib/admin/webauthn'
import { recordAdminAudit } from '@/lib/admin/audit'
import { loadAdmin, recordAdminLogin } from '@/lib/admin/users'
import { effectivePermissions } from '@/lib/admin/permissions'
import { requireClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type PasskeyRow = {
  id: string
  credential_id: string
  public_key: string
  counter: number | string | null
  admin_user_id: string | null
}

function publicKeyBytes(value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0) return null
  // PostgREST encodes bytea as `\x` followed by hex. The base64 branch is for rows
  // written by the old route, which stored a Buffer that serialised unpredictably; those
  // keys cannot verify anything, but returning null lets the caller say "register again"
  // rather than crashing on a parse.
  if (value.startsWith('\\x')) return Buffer.from(value.slice(2), 'hex')
  const decoded = Buffer.from(value, 'base64')
  return decoded.length > 0 ? decoded : null
}

/**
 * Verifying a passkey sign-in.
 *
 * The assertion is checked against the stored public key, the challenge from the options
 * route, the expected origin and RP ID, and the stored signature counter. The credential
 * then decides who signed in: a key with `admin_user_id` belongs to a team member and
 * mints a token carrying their role and permissions; the legacy owner key (null) mints
 * the owner token. A disabled account is refused here even if its credential survives in
 * the table.
 */
export async function POST(request: Request) {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  if (!isAdminConfigured()) {
    return jsonResponse({ error: { message: 'Not configured' } }, 503)
  }

  let body: { credential?: AuthenticationResponseJSON; challengeToken?: unknown }
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ error: { message: 'Invalid body' } }, 400)
  }

  const { credential, challengeToken } = body
  if (!credential || typeof challengeToken !== 'string') {
    return jsonResponse({ error: { message: 'Missing' } }, 400)
  }

  const challenge = verifyChallenge(challengeSecret(), challengeToken)
  if (!challenge.valid || !challenge.challenge) {
    return jsonResponse({ error: { message: 'Invalid challenge' } }, 401)
  }

  let passkey: PasskeyRow | null = null
  try {
    const admin = requireClient()
    const { data } = await admin
      .from('admin_passkeys' as never)
      .select('id, credential_id, public_key, counter, admin_user_id')
      .eq('credential_id', credential.id)
      .maybeSingle()
    passkey = (data as PasskeyRow | null) ?? null
  } catch (error) {
    console.error('[admin/webauthn/auth] lookup failed:', error)
    return jsonResponse({ error: { message: 'Lookup failed' } }, 503)
  }

  if (!passkey) return jsonResponse({ error: { message: 'Not registered' } }, 401)

  const publicKey = publicKeyBytes(passkey.public_key)
  if (!publicKey) {
    return jsonResponse({ error: { message: 'این اثر انگشت دوباره ثبت شود.' } }, 401)
  }

  let verification
  try {
    verification = await verifyAuthenticationResponse({
      response: credential,
      expectedChallenge: challenge.challenge,
      expectedOrigin: webauthnOrigin(request),
      expectedRPID: webauthnRpId(request),
      credential: {
        id: passkey.credential_id,
        publicKey: new Uint8Array(publicKey),
        counter: Number(passkey.counter ?? 0),
      },
      requireUserVerification: true,
    })
  } catch (error) {
    console.warn('[admin/webauthn/auth] verification failed:', error)
    return jsonResponse({ error: { message: 'ورود با اثر انگشت تأیید نشد.' } }, 401)
  }

  if (!verification.verified) {
    return jsonResponse({ error: { message: 'ورود با اثر انگشت تأیید نشد.' } }, 401)
  }

  const teamAdmin = passkey.admin_user_id ? await loadAdmin(passkey.admin_user_id) : null
  if (passkey.admin_user_id) {
    if (!teamAdmin) {
      return jsonResponse({ error: { message: 'حساب این دستگاه پیدا نشد.' } }, 403)
    }
    if (teamAdmin.status !== 'active') {
      return jsonResponse(
        { error: { message: 'این حساب هنوز فعال نشده یا غیرفعال شده است.' } },
        403,
      )
    }
  }

  try {
    const admin = requireClient()
    await admin
      .from('admin_passkeys' as never)
      .update({
        counter: verification.authenticationInfo.newCounter,
        last_used_at: new Date().toISOString(),
      } as never)
      .eq('id', passkey.id)
  } catch (error) {
    // The assertion was verified; failing to record the counter must not turn a valid
    // sign-in into an error, but it does mean the clone check is running on stale data.
    console.error('[admin/webauthn/auth] counter update failed:', error)
  }

  const token = teamAdmin
    ? await createAdminTokenFor({
        id: teamAdmin.id,
        username: teamAdmin.username,
        role: teamAdmin.role,
        permissions: effectivePermissions(teamAdmin.role, teamAdmin.permissions),
        tokenVersion: teamAdmin.token_version,
      })
    : await createAdminToken()
  if (!token) return jsonResponse({ error: { message: 'Failed' } }, 500)

  if (teamAdmin) {
    await recordAdminLogin(teamAdmin.id, request)
    await recordAdminAudit({
      actorName: teamAdmin.username,
      action: 'admin.login.passkey',
      targetType: 'admin_user',
      targetId: teamAdmin.id,
      detail: { device: passkey.id },
      request,
    })
  } else {
    await recordAdminAudit({
      actorName: 'owner',
      action: 'admin.login.passkey',
      targetType: 'owner',
      detail: { device: passkey.id },
      request,
    })
  }

  const response = jsonResponse({ success: true }, 200)
  response.headers.append(
    'Set-Cookie',
    serializeCookie(ADMIN_COOKIE, token, adminCookieOptions(SESSION_TTL_SECONDS)),
  )
  return response
}

function serializeCookie(name: string, value: string, options: Record<string, unknown>): string {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    'HttpOnly',
    `SameSite=${options.sameSite}`,
  ]
  if (options.secure) attributes.push('Secure')
  return attributes.join('; ')
}
