import { jsonResponse } from '@/lib/chess/http'
import { isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { RP_ID, generateChallenge, createChallenge } from '@/lib/admin/webauthn'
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

  const allowCredentials: any[] = []
  try {
    const admin = requireClient()
    // The generated client's table union does not list admin_passkeys yet, so the
    // read is typed through the same escape site-games.ts uses for its ladder table.
    const { data } = await admin
      .from('admin_passkeys' as never)
      .select('credential_id')
    for (const row of ((data ?? []) as unknown) as Array<{ credential_id: string }>) {
      allowCredentials.push({ id: row.credential_id, type: 'public-key', transports: [] })
    }
  } catch {}

  const options = {
    challenge,
    timeout: 60000,
    rpId: RP_ID,
    allowCredentials,
    userVerification: 'required'
  }

  return jsonResponse({ options, challengeToken }, 200)
}
