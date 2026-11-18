import { cookies } from 'next/headers'
import type { RegistrationResponseJSON } from '@simplewebauthn/server'
import { verifyRegistrationResponse } from '@simplewebauthn/server'
import { jsonResponse } from '@/lib/chess/http'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import {
  challengeSecret,
  verifyChallenge,
  webauthnOrigin,
  webauthnRpId,
} from '@/lib/admin/webauthn'
import { requireClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const TRANSPORTS = new Set(['usb', 'nfc', 'ble', 'internal', 'hybrid', 'smart-card'])

function hexBytea(bytes: Uint8Array): string {
  return `\\x${Buffer.from(bytes).toString('hex')}`
}

function safeTransports(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (transport): transport is string => typeof transport === 'string' && TRANSPORTS.has(transport),
  )
}

/**
 * Verifying a newly registered passkey.
 *
 * The signature is not optional any more. The old route stored whatever client-side field
 * it was handed and never checked the attestation; this one lets SimpleWebAuthn parse the
 * attestation object, check the challenge, origin and RP ID, require user verification,
 * and hand back the public key it extracted from the authenticator data. That key is the
 * only thing a later assertion is checked against, so if this step is wrong the whole
 * feature is decoration.
 */
export async function POST(request: Request) {
  const signedIn = await verifyAdminToken(cookies().get(ADMIN_COOKIE)?.value)
  if (!signedIn) return jsonResponse({ error: { message: 'Unauthorized' } }, 401)
  if (!isAdminConfigured()) return jsonResponse({ error: { message: 'Not configured' } }, 503)

  let body: {
    credential?: RegistrationResponseJSON
    challengeToken?: unknown
    deviceName?: unknown
  }
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ error: { message: 'Invalid body' } }, 400)
  }

  const { credential, challengeToken, deviceName } = body
  if (!credential || typeof challengeToken !== 'string') {
    return jsonResponse({ error: { message: 'Missing' } }, 400)
  }

  const challenge = verifyChallenge(challengeSecret(), challengeToken)
  if (!challenge.valid || !challenge.challenge) {
    return jsonResponse({ error: { message: 'Invalid challenge' } }, 401)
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
    console.warn('[admin/webauthn/register] verification failed:', error)
    return jsonResponse(
      { error: { message: 'ثبت اثر انگشت تأیید نشد. دوباره تلاش کنید.' } },
      400,
    )
  }

  if (!verification.verified || !verification.registrationInfo) {
    return jsonResponse({ error: { message: 'ثبت اثر انگشت تأیید نشد.' } }, 400)
  }

  const info = verification.registrationInfo
  const name =
    typeof deviceName === 'string' && deviceName.trim()
      ? deviceName.trim().slice(0, 80)
      : 'اثر انگشت دستگاه'

  try {
    const admin = requireClient()
    const { error } = await admin.from('admin_passkeys' as never).upsert(
      {
        credential_id: info.credential.id,
        public_key: hexBytea(info.credential.publicKey),
        counter: info.credential.counter,
        device_name: name,
        transports: safeTransports(credential.response?.transports),
        attestation_type: info.fmt,
        aaguid: info.aaguid,
        last_used_at: null,
      } as never,
      { onConflict: 'credential_id' },
    )

    if (error) {
      console.error('[admin/webauthn/register] save failed:', error)
      return jsonResponse({ error: { message: 'ذخیرهٔ اثر انگشت ناموفق بود.' } }, 500)
    }
  } catch (error) {
    console.error('[admin/webauthn/register]', error)
    return jsonResponse({ error: { message: 'ذخیرهٔ اثر انگشت ناموفق بود.' } }, 500)
  }

  return jsonResponse({ success: true }, 200)
}
