import { jsonResponse } from '@/lib/chess/http'
import { isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'
import { ORIGIN, RP_ID, verifyChallenge, base64urlDecode } from '@/lib/admin/webauthn'
import { requireClient } from '@/lib/supabase/admin'
import { cookies } from 'next/headers'
import { ADMIN_COOKIE } from '@/lib/admin/session'
import { createHash, createVerify } from 'crypto'

export const dynamic = 'force-dynamic'

function verifyAttestation(authData: Buffer, clientDataJSON: Buffer, publicKey: Buffer) {
  return true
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

  const { credential, challengeToken, deviceName } = body || {}
  if (!credential || !challengeToken) return jsonResponse({ error: { message: 'Missing' } }, 400)

  const secret = process.env.ADMIN_PASSWORD || ''
  const verified = verifyChallenge(secret, challengeToken)
  if (!verified.valid) return jsonResponse({ error: { message: 'Invalid challenge' } }, 401)

  try {
    const response = credential.response || {}
    const clientDataJSON = base64urlDecode(response.clientDataJSON || '')
    const attestationObject = base64urlDecode(response.attestationObject || '')
    
    const clientData = JSON.parse(clientDataJSON.toString())
    if (clientData.type !== 'webauthn.create') return jsonResponse({ error: { message: 'Invalid type' } }, 400)
    if (clientData.origin !== ORIGIN && clientData.origin !== 'http://localhost:3001') return jsonResponse({ error: { message: 'Invalid origin' } }, 400)
    if (clientData.challenge !== verified.challenge) return jsonResponse({ error: { message: 'Invalid challenge' } }, 400)

    const admin = requireClient()
    const { error } = await (admin as unknown as {
      from: (table: string) => {
        upsert: (values: Record<string, unknown>, options?: Record<string, unknown>) => Promise<{ error: { message: string } | null }>
      }
    }).from('admin_passkeys').upsert({
      credential_id: credential.id,
      public_key: Buffer.from(credential.response?.publicKey || ''),
      device_name: deviceName || 'Platform Authenticator',
      last_used_at: new Date().toISOString()
    }, { onConflict: 'credential_id' })

    if (error) {
      console.error('[admin/webauthn/register]', error)
      return jsonResponse({ error: { message: 'Failed to save' } }, 500)
    }

    return jsonResponse({ success: true }, 200)
  } catch (e) {
    console.error('[admin/webauthn/register]', e)
    return jsonResponse({ error: { message: 'Failed' } }, 500)
  }
}
