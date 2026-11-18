import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readStoredPasswordHash } from '@/lib/admin/credentials'
import { passwordMatches } from '@/lib/admin/session'

/**
 * Hashing for the password the administrator changes in the panel.
 *
 * scrypt rather than a bare hash: this is a single human-chosen password, so the defence
 * that matters is making each guess expensive in memory as well as time. The parameters
 * are encoded into the stored value, so raising them later does not invalidate the
 * password already saved.
 */

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_BYTES = 32
const SALT_BYTES = 16

// N=16384, r=8 needs ~16 MB; the default 32 MB ceiling is close enough to fail on some
// Node builds, and this ceiling is still cheap for one sign-in attempt.
const MAX_MEM = 64 * 1024 * 1024

function derive(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

/** Why this password cannot be saved, or null when it can. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'رمز جدید باید حداقل ۸ نویسه باشد.'
  if (password.length > 200) return 'رمز جدید بیش از حد بلند است.'
  return null
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const key = await derive(password, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: MAX_MEM,
  })
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join(
    '$',
  )
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  try {
    const [scheme, n, r, p, saltValue, keyValue] = encoded.split('$')
    if (scheme !== 'scrypt') return false

    const N = Number(n)
    const rr = Number(r)
    const pp = Number(p)
    if (!Number.isInteger(N) || !Number.isInteger(rr) || !Number.isInteger(pp)) return false
    if (N <= 0 || rr <= 0 || pp <= 0 || N > 1 << 20) return false

    const salt = Buffer.from(saltValue, 'base64')
    const expected = Buffer.from(keyValue, 'base64')
    if (salt.length === 0 || expected.length === 0) return false

    const derived = await derive(password, salt, expected.length, {
      N,
      r: rr,
      p: pp,
      maxmem: MAX_MEM,
    })
    return derived.length === expected.length && timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

/**
 * The current administrator password: the saved one if there is one, the environment's
 * otherwise. Keeping the fallback here rather than in the sign-in route means the panel
 * and the password-change form cannot disagree about which credential is current.
 */
export async function verifyAdminPassword(candidate: string): Promise<boolean> {
  const stored = await readStoredPasswordHash()
  if (stored) return verifyPassword(candidate, stored)
  return passwordMatches(candidate)
}
