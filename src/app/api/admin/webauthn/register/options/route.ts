import { jsonResponse } from '@/lib/chess/http'
import { isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { RP_NAME, RP_ID, generateChallenge, createChallenge } from '@/lib/admin/webauthn'
import { requireClient } from '@/lib/supabase/admin'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE } from '@/lib/admin/session'

export const dynamic = 'force-dynamic'

export async function GET() {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)
  if (!signedIn) return jsonResponse({ error: { message: 'Unauthorized' } }, 401)
  if (!isAdminConfigured()) return jsonResponse({ error: { message: 'Not configured' } }, 503)

  const challenge = generateChallenge()
  const secret = process.env.ADMIN_PASSWORD || ''
  const challengeToken = createChallenge(secret, challenge)

  const excludeCredentials: any[] = []
  try {
    const admin = requireClient()
    // Same escape as auth/options: admin_passkeys is ahead of the generated types.
    const { data } = await admin
      .from('admin_passkeys' as never)
      .select('credential_id')
    for (const row of ((data ?? []) as unknown) as Array<{ credential_id: string }>) {
      excludeCredentials.push({ id: row.credential_id, type: 'public-key', transports: [] })
    }
  } catch {}

  const options = {
    challenge,
    rp: { name: RP_NAME, id: RP_ID },
    user: { id: Buffer.from('admin').toString('base64url'), name: 'admin', displayName: 'Admin' },
    pubKeyCredParams: [
      { alg: -7, type: 'public-key' },
      { alg: -257, type: 'public-key' }
    ],
    timeout: 60000,
    attestation: 'none',
    excludeCredentials,
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required', authenticatorAttachment: 'platform' }
  }

  return jsonResponse({ options, challengeToken }, 200)
}
