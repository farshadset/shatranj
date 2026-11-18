import { jsonResponse } from '@/lib/chess/http'
import { isAdminConfigured } from '@/lib/admin/session'
import {
  challengeSecret,
  createChallenge,
  generateChallenge,
  webauthnRpId,
} from '@/lib/admin/webauthn'
import { requireClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Options for signing in with a passkey.
 *
 * Public by necessity: this runs before there is a cookie. The credential IDs it returns
 * are the same list the browser already knows how to ask the authenticator about, and
 * the actual gate is the signed challenge plus the signature checked in the verify route.
 */
export async function GET(request: Request) {
  if (!isAdminConfigured()) {
    return jsonResponse({ error: { message: 'Not configured' } }, 503)
  }

  const challenge = generateChallenge()
  const challengeToken = createChallenge(challengeSecret(), challenge)

  const allowCredentials: Array<{ id: string; type: 'public-key'; transports: string[] }> = []
  try {
    const admin = requireClient()
    const { data } = await admin
      .from('admin_passkeys' as never)
      .select('credential_id, transports')
    for (const row of ((data ?? []) as unknown) as Array<{
      credential_id: string
      transports: string[] | null
    }>) {
      allowCredentials.push({
        id: row.credential_id,
        type: 'public-key',
        transports: Array.isArray(row.transports) ? row.transports : [],
      })
    }
  } catch (error) {
    console.warn('[admin/webauthn/auth/options]', error)
  }

  const options = {
    challenge,
    timeout: 60000,
    rpId: webauthnRpId(request),
    allowCredentials,
    userVerification: 'required',
  }

  return jsonResponse({ options, challengeToken }, 200)
}
