import type { RegistrationResponseJSON } from '@simplewebauthn/server'
import { verifyRegistrationResponse } from '@simplewebauthn/server'
import { jsonResponse } from '@/lib/chess/http'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { recordAdminAudit } from '@/lib/admin/audit'
import {
  AdminTeamError,
  findInviteByToken,
  registerInviteAccount,
} from '@/lib/admin/users'
import {
  challengeSecret,
  verifyInviteChallenge,
  webauthnOrigin,
  webauthnRpId,
} from '@/lib/admin/webauthn'

export const dynamic = 'force-dynamic'

const TRANSPORTS = new Set(['usb', 'nfc', 'ble', 'internal', 'hybrid', 'smart-card'])

function safeTransports(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (transport): transport is string => typeof transport === 'string' && TRANSPORTS.has(transport),
  )
}

function hexBytea(bytes: Uint8Array): string {
  return `\\x${Buffer.from(bytes).toString('hex')}`
}

/**
 * Verifying the device the invite was claimed with.
 *
 * Three checks matter here beyond the normal WebAuthn verification:
 *
 * 1. The challenge is bound to this invite (`verifyInviteChallenge`), so options minted
 *    for one invite cannot register another.
 * 2. User verification is required — a biometric or device PIN, never mere presence.
 * 3. `credentialDeviceType` must be `singleDevice` unless the deployment explicitly opts
 *    into synced passkeys. A multi-device credential can be used on the person's other
 *    devices, which is exactly what "only this device" is meant to exclude.
 *
 * The account is created `pending`. Nothing about this request grants access: the super
 * administrator still has to read the six-digit activation code off the new device and
 * enter it in the panel.
 */
export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  let body: {
    token?: unknown
    credential?: RegistrationResponseJSON
    challengeToken?: unknown
    deviceName?: unknown
  }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
  }

  const token = typeof body.token === 'string' ? body.token.trim() : ''
  const { credential, challengeToken, deviceName } = body
  if (!token || !credential || typeof challengeToken !== 'string') {
    return jsonResponse({ error: { code: 'MISSING', message: 'اطلاعات ثبت کامل نیست.' } }, 400)
  }

  let invite
  try {
    invite = await findInviteByToken(token)
  } catch (error) {
    const message = error instanceof AdminTeamError ? error.message : 'ارتباط با سرور برقرار نشد.'
    return jsonResponse({ error: { code: 'UNAVAILABLE', message } }, 503)
  }

  if (!invite) {
    return jsonResponse({ error: { code: 'INVITE_NOT_FOUND', message: 'دعوت معتبر نیست.' } }, 404)
  }
  if (invite.used_at || invite.admin_id) {
    return jsonResponse({ error: { code: 'INVITE_USED', message: 'این دعوت قبلاً استفاده شده است.' } }, 409)
  }
  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return jsonResponse({ error: { code: 'INVITE_EXPIRED', message: 'عمر این دعوت تمام شده است.' } }, 410)
  }

  const challenge = verifyInviteChallenge(challengeSecret(), challengeToken)
  if (!challenge.valid || !challenge.challenge || challenge.inviteId !== invite.id) {
    return jsonResponse({ error: { code: 'INVALID_CHALLENGE', message: 'چالش ثبت معتبر نیست.' } }, 401)
  }

  let verification
  try {
    verification = await verifyRegistrationResponse({
      response: credential,
      expectedChallenge: challenge.challenge,
      expectedOrigin: webauthnOrigin(request),
      expectedRPID: webauthnRpId(request),
      requireUserVerification: true,
    })
  } catch (error) {
    console.warn('[admin/join/verify] verification failed:', error)
    return jsonResponse(
      { error: { code: 'VERIFICATION_FAILED', message: 'ثبت اثر انگشت تأیید نشد. دوباره تلاش کنید.' } },
      400,
    )
  }

  if (!verification.verified || !verification.registrationInfo) {
    return jsonResponse({ error: { code: 'VERIFICATION_FAILED', message: 'ثبت اثر انگشت تأیید نشد.' } }, 400)
  }

  const info = verification.registrationInfo
  const allowSynced = process.env.ADMIN_ALLOW_SYNCED_PASSKEYS === '1'
  if (info.credentialDeviceType !== 'singleDevice' && !allowSynced) {
    return jsonResponse(
      {
        error: {
          code: 'SYNCED_PASSKEY',
          message:
            'این کلید روی چند دستگاه همگام می‌شود و شرط «فقط همین دستگاه» را برآورده نمی‌کند. از Windows Hello، اثر انگشت دستگاه اندروید بدون همگام‌سازی، یا یک کلید سخت‌افزاری FIDO2 استفاده کنید.',
        },
      },
      400,
    )
  }

  const name =
    typeof deviceName === 'string' && deviceName.trim()
      ? deviceName.trim().slice(0, 80)
      : 'دستگاه ادمین'

  try {
    const result = await registerInviteAccount({
      invite,
      credential: {
        credentialId: info.credential.id,
        publicKeyHex: hexBytea(info.credential.publicKey),
        counter: info.credential.counter,
        transports: safeTransports(credential.response?.transports),
        deviceType: info.credentialDeviceType,
        backupState: info.credentialBackedUp,
        attestationType: info.fmt,
        aaguid: info.aaguid,
        deviceName: name,
      },
    })

    await recordAdminAudit({
      actorName: invite.created_by_name || 'owner',
      action: 'admin.invite.claimed',
      targetType: 'admin_user',
      targetId: result.admin.id,
      detail: {
        username: result.admin.username,
        role: result.admin.role,
        deviceName: name,
        deviceType: info.credentialDeviceType,
      },
      request,
    })

    return jsonResponse(
      {
        adminId: result.admin.id,
        username: result.admin.username,
        activationCode: result.activationCode,
        codeExpiresAt: result.codeExpiresAt,
      },
      200,
    )
  } catch (error) {
    if (error instanceof AdminTeamError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    console.error('[admin/join/verify]', error)
    return jsonResponse(
      { error: { code: 'JOIN_FAILED', message: 'ساخت حساب ناموفق بود. دوباره تلاش کنید.' } },
      500,
    )
  }
}
