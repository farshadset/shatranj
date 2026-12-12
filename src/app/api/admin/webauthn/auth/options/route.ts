import { jsonResponse } from '@/lib/chess/http'
import { isAdminConfigured } from '@/lib/admin/session'
import {
  challengeSecret,
  createChallenge,
  generateChallenge,
  webauthnRpId,
} from '@/lib/admin/webauthn'
import { activePasskeyCredentials } from '@/lib/admin/users'

export const dynamic = 'force-dynamic'

/**
 * Options for signing in with a passkey.
 *
 * Public by necessity: this runs before there is a cookie. The credential IDs it returns
 * are the same list the browser already knows how to ask the authenticator about, and
 * the actual gate is the signed challenge plus the signature checked in the verify route.
 *
 * Only credentials belonging to the owner or an `active` administrator are offered, so a
 * pending or disabled account cannot even begin a sign-in.
 */
export async function GET(request: Request) {
  if (!isAdminConfigured()) {
    return jsonResponse({ error: { message: 'Not configured' } }, 503)
  }

  const challenge = generateChallenge()
  const challengeToken = createChallenge(challengeSecret(), challenge)

  let allowCredentials: Array<{ id: string; type: 'public-key'; transports: string[] }> = []
  try {
    const credentials = await activePasskeyCredentials()
    allowCredentials = credentials.map((credential) => ({
      id: credential.credential_id,
      type: 'public-key' as const,
      transports: Array.isArray(credential.transports) ? credential.transports : [],
    }))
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
