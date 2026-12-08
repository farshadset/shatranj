/**
 * One-time codes for phone sign-in, and the table that holds them.
 *
 * Rules that make this safe to expose on the open internet:
 *
 * - The code is six random digits and is stored only as an HMAC with the server
 *   secret. A database dump does not hand out live codes.
 * - A challenge lives two minutes, accepts five wrong guesses, and is marked
 *   consumed the moment a right one is used. Guessing blind is 5 in a million.
 * - A phone can request three codes an hour with a minute between them, so the
 *   SMS bill (and the victim's phone) cannot be flooded.
 * - The comparison is constant time, and the challenge is re-read with an
 *   attempt increment first, so two racing verifies cannot both spend the same
 *   remaining attempt.
 *
 * The table is service-role only (see supabase/migrations/20261208150000_phone_otp_auth.sql).
 */

import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

const CODE_TTL_MS = 2 * 60 * 1000
const PROOF_TTL_MS = 10 * 60 * 1000
const MAX_ATTEMPTS = 5
const SEND_COOLDOWN_MS = 60 * 1000
const MAX_SENDS_PER_HOUR = 3
const CLEANUP_AGE_MS = 24 * 60 * 60 * 1000

export type OtpStartFailure = 'cooldown' | 'too_many' | 'storage'
export type OtpVerifyResult = 'ok' | 'invalid' | 'expired' | 'exhausted' | 'storage'

interface ChallengeRow {
  id: string
  code_hash: string
  expires_at: string
  attempts: number
  max_attempts: number
}

function otpSecret(): string | null {
  const secret = process.env.AUTH_SESSION_SECRET?.trim()
  return secret ? `${secret}:phone-otp` : null
}

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const withPadding = padded + '='.repeat((4 - (padded.length % 4)) % 4)
  const binary = atob(withPadding)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

async function hmacHex(message: string): Promise<string | null> {
  const secret = otpSecret()
  if (!secret) return null
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function equalInConstantTime(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}

/** Six digits from the CSPRNG, rejection-sampled so every code is equally likely. */
export function generateOtpCode(): string {
  const range = 1_000_000
  const limit = Math.floor(0x1_0000_0000 / range) * range
  const buffer = new Uint32Array(1)
  for (;;) {
    crypto.getRandomValues(buffer)
    if (buffer[0] < limit) return String(buffer[0] % range).padStart(6, '0')
  }
}

async function codeHash(phone: string, code: string): Promise<string | null> {
  return hmacHex(`code:${phone}:${code}`)
}

export async function createOtpChallenge(
  phone: string,
): Promise<{ code: string; id: string } | { error: OtpStartFailure }> {
  const admin = getSupabaseAdmin()
  if (!admin || !otpSecret()) return { error: 'storage' }

  const now = Date.now()
  const hourAgo = new Date(now - 60 * 60 * 1000).toISOString()

  const { data: recent, error: recentError } = await admin
    .from('phone_otp_challenges' as never)
    .select('created_at')
    .eq('phone', phone)
    .gte('created_at', hourAgo)
    .order('created_at', { ascending: false })
    .limit(MAX_SENDS_PER_HOUR)
  if (recentError) {
    console.warn('[auth] otp challenge read failed', { message: recentError.message })
    return { error: 'storage' }
  }

  const rows = (recent ?? []) as unknown as Array<{ created_at: string }>
  if (rows.length >= MAX_SENDS_PER_HOUR) return { error: 'too_many' }
  const latest = rows[0] ? Date.parse(rows[0].created_at) : 0
  if (latest && now - latest < SEND_COOLDOWN_MS) return { error: 'cooldown' }

  const code = generateOtpCode()
  const hash = await codeHash(phone, code)
  if (!hash) return { error: 'storage' }

  const { data: inserted, error: insertError } = await admin
    .from('phone_otp_challenges' as never)
    .insert({
      phone,
      code_hash: hash,
      expires_at: new Date(now + CODE_TTL_MS).toISOString(),
      max_attempts: MAX_ATTEMPTS,
    } as never)
    .select('id')
  if (insertError) {
    console.warn('[auth] otp challenge insert failed', { message: insertError.message })
    return { error: 'storage' }
  }
  const insertedRow = ((inserted ?? []) as unknown as Array<{ id: string }>)[0]
  if (!insertedRow) return { error: 'storage' }

  // Housekeeping, best effort: expired challenges are dead weight and hold no
  // value for an attacker who already has the database.
  const cutoff = new Date(now - CLEANUP_AGE_MS).toISOString()
  void admin
    .from('phone_otp_challenges' as never)
    .delete()
    .lt('created_at', cutoff)
    .then(({ error }: { error: { message: string } | null }) => {
      if (error) console.warn('[auth] otp cleanup failed', { message: error.message })
    })

  return { code, id: insertedRow.id }
}

/** Drops a challenge whose SMS never went out, so the cooldown does not punish a retry. */
export async function discardOtpChallenge(id: string): Promise<void> {
  const admin = getSupabaseAdmin()
  if (!admin) return
  const { error } = await admin.from('phone_otp_challenges' as never).delete().eq('id', id)
  if (error) console.warn('[auth] otp discard failed', { message: error.message })
}

export async function consumeOtpChallenge(phone: string, code: string): Promise<OtpVerifyResult> {
  const admin = getSupabaseAdmin()
  if (!admin || !otpSecret()) return 'storage'

  const { data, error } = await admin
    .from('phone_otp_challenges' as never)
    .select('id,code_hash,expires_at,attempts,max_attempts')
    .eq('phone', phone)
    .is('consumed_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) {
    console.warn('[auth] otp challenge lookup failed', { message: error.message })
    return 'storage'
  }
  const challenge = ((data ?? []) as unknown as ChallengeRow[])[0]
  if (!challenge) return 'invalid'

  if (Date.parse(challenge.expires_at) <= Date.now()) {
    await admin
      .from('phone_otp_challenges' as never)
      .update({ consumed_at: new Date().toISOString() } as never)
      .eq('id', challenge.id)
    return 'expired'
  }
  if (challenge.attempts >= challenge.max_attempts) return 'exhausted'

  // Claim one attempt first: if another request already spent it, this one
  // fails even if its code would have matched.
  const { data: claimed, error: claimError } = await admin
    .from('phone_otp_challenges' as never)
    .update({ attempts: challenge.attempts + 1 } as never)
    .eq('id', challenge.id)
    .eq('attempts', challenge.attempts)
    .select('id')
  if (claimError) {
    console.warn('[auth] otp attempt claim failed', { message: claimError.message })
    return 'storage'
  }
  if (((claimed ?? []) as unknown as Array<{ id: string }>).length === 0) return 'invalid'

  const hash = await codeHash(phone, code)
  if (!hash || !equalInConstantTime(hash, challenge.code_hash)) return 'invalid'

  await admin
    .from('phone_otp_challenges' as never)
    .update({ consumed_at: new Date().toISOString() } as never)
    .eq('id', challenge.id)
  return 'ok'
}

/**
 * Proof that this browser verified the phone, for the step that picks a
 * username. Signed with the server secret and ten minutes long, so the
 * account-creation route never has to trust a bare phone in the request body.
 */
export async function createPhoneProof(phone: string): Promise<string | null> {
  const expiresAt = Date.now() + PROOF_TTL_MS
  const payload = `${expiresAt}.${base64url(new TextEncoder().encode(phone))}`
  const signature = await hmacHex(`proof:${payload}`)
  if (!signature) return null
  return `${payload}.${signature}`
}

export async function verifyPhoneProof(token: unknown): Promise<string | null> {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [expiresRaw, encodedPhone, signature] = parts
  const expiresAt = Number(expiresRaw)
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null
  const expected = await hmacHex(`proof:${expiresRaw}.${encodedPhone}`)
  if (!expected || !equalInConstantTime(signature, expected)) return null
  try {
    return new TextDecoder().decode(fromBase64url(encodedPhone))
  } catch {
    return null
  }
}
