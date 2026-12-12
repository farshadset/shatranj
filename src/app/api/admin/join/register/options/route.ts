import { jsonResponse } from '@/lib/chess/http'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { requireClient } from '@/lib/supabase/admin'
import { AdminTeamError, findInviteByToken } from '@/lib/admin/users'
import {
  RP_NAME,
  challengeSecret,
  createInviteChallenge,
  generateChallenge,
  webauthnRpId,
} from '@/lib/admin/webauthn'

export const dynamic = 'force-dynamic'

const TRANSPORTS = new Set(['usb', 'nfc', 'ble', 'internal', 'hybrid', 'smart-card'])

/**
 * Registration options for the person who scanned the invite QR.
 *
 * Public on purpose: the invite token is the credential. The options exclude every
 * credential already registered on this site (owner or another administrator) so a device
 * cannot reuse a key that already belongs to someone else, and they require a
 * discoverable, user-verified platform credential — the "one device, its own biometrics"
 * part of the design.
 */
export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  let token = ''
  try {
    const body = (await request.json()) as { token?: unknown }
    token = typeof body.token === 'string' ? body.token.trim() : ''
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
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

  const excludeCredentials: Array<{ id: string; type: 'public-key'; transports: string[] }> = []
  try {
    const admin = requireClient()
    const { data } = await admin
      .from('admin_passkeys' as never)
      .select('credential_id, transports')
    for (const row of ((data ?? []) as unknown) as Array<{
      credential_id: string
      transports: string[] | null
    }>) {
      excludeCredentials.push({
        id: row.credential_id,
        type: 'public-key',
        transports: Array.isArray(row.transports)
          ? row.transports.filter((item) => TRANSPORTS.has(item))
          : [],
      })
    }
  } catch (error) {
    console.warn('[admin/join/options] passkey list failed:', error)
  }

  const challenge = generateChallenge()
  const challengeToken = createInviteChallenge(challengeSecret(), invite.id, challenge)

  const options = {
    challenge,
    rp: { name: RP_NAME, id: webauthnRpId(request) },
    user: {
      // Stable per invite, and opaque: the authenticator only needs a unique handle, not
      // the username.
      id: Buffer.from(`admin-invite:${invite.id}`).toString('base64url'),
      name: invite.username,
      displayName: invite.display_name || invite.username,
    },
    pubKeyCredParams: [
      { alg: -7, type: 'public-key' },
      { alg: -257, type: 'public-key' },
    ],
    timeout: 90000,
    attestation: 'none',
    excludeCredentials,
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
      authenticatorAttachment: 'platform',
    },
  }

  return jsonResponse({ options, challengeToken }, 200)
}
