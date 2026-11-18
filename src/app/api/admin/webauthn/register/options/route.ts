import { cookies } from 'next/headers'
import { jsonResponse } from '@/lib/chess/http'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import {
  RP_NAME,
  challengeSecret,
  createChallenge,
  generateChallenge,
  webauthnRpId,
} from '@/lib/admin/webauthn'
import { requireClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Options for registering a new passkey.
 *
 * This is the signed-in half of the old pair: registering happens from the settings page,
 * after the password has been given. Login with an existing passkey is the other route,
 * and is deliberately allowed while signed out.
 */
export async function GET(request: Request) {
  const signedIn = await verifyAdminToken(cookies().get(ADMIN_COOKIE)?.value)
  if (!signedIn) return jsonResponse({ error: { message: 'Unauthorized' } }, 401)
  if (!isAdminConfigured()) return jsonResponse({ error: { message: 'Not configured' } }, 503)

  const challenge = generateChallenge()
  const challengeToken = createChallenge(challengeSecret(), challenge)

  const excludeCredentials: Array<{ id: string; type: 'public-key'; transports: string[] }> = []
  try {
    const admin = requireClient()
    const { data } = await admin.from('admin_passkeys' as never).select('credential_id')
    for (const row of ((data ?? []) as unknown) as Array<{ credential_id: string }>) {
      excludeCredentials.push({ id: row.credential_id, type: 'public-key', transports: [] })
    }
  } catch (error) {
    console.warn('[admin/webauthn/register/options]', error)
  }

  const options = {
    challenge,
    rp: { name: RP_NAME, id: webauthnRpId(request) },
    user: {
      id: Buffer.from('chillichess-admin').toString('base64url'),
      name: 'admin',
      displayName: 'مدیر ChilliChess',
    },
    pubKeyCredParams: [
      { alg: -7, type: 'public-key' },
      { alg: -257, type: 'public-key' },
    ],
    timeout: 60000,
    attestation: 'none',
    excludeCredentials,
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'required',
      authenticatorAttachment: 'platform',
    },
  }

  return jsonResponse({ options, challengeToken }, 200)
}
