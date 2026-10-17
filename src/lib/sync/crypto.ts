import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { ChessApiError } from '@/lib/chess/http'

/**
 * Keeping the lichess access token encrypted while it sits in the database.
 *
 * The token is only ever used to ask lichess for the owner's own games, and a token
 * sitting in plain text in a table is a token one leaked backup away from being anyone
 * else's. It is never sent to a browser, so what is protected here is the storage layer
 * rather than the interface.
 *
 * The key comes from `ACCOUNT_SYNC_SECRET`. Falling back to the Supabase service role key
 * keeps a deployment that already has a working secret from failing on a new requirement,
 * but it is a weaker answer: rotating the service role would then rotate every stored
 * token as well. A dedicated secret is preferred and is what the environment example
 * asks for.
 */

/** AES-256 wants 32 bytes. The digest is what turns any-length secret into that. */
const KEY_BYTES = 32
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16
/** Ciphertext is base64, so this is how much plaintext a stored token may occupy. */
const MAX_PLAINTEXT_BYTES = 4096

function resolveKey(): Buffer {
  const secret =
    process.env.ACCOUNT_SYNC_SECRET?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || ''
  if (!secret) {
    throw new ChessApiError(
      500,
      'SYNC_NOT_CONFIGURED',
      'Account sync needs a secret key on the server.'
    )
  }
  return createHash('sha256').update(secret).digest().subarray(0, KEY_BYTES)
}

/** True when there is a secret to encrypt with, so callers can say so rather than throw. */
export function isTokenEncryptionAvailable(): boolean {
  return Boolean(
    process.env.ACCOUNT_SYNC_SECRET?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  )
}

/**
 * Encrypts a token for storage.
 *
 * The nonce is random per call and prefixed to the ciphertext, so encrypting the same
 * token twice gives two different strings and the table cannot be used to tell which
 * players share a token.
 */
export function encryptToken(plaintext: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', resolveKey(), iv)
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [iv, tag, body].map((part) => part.toString('base64url')).join('.')
}

/**
 * Decrypts a stored token.
 *
 * Returns null rather than throwing on a token that will not open, because the two ways
 * that happens are not the reader's problem to hear about: a secret rotated since the
 * token was written, and a row written by hand. Either way the answer is the same — the
 * link has to be re-authorised — and the caller reports that in the interface's own words.
 */
export function decryptToken(ciphertext: string | null | undefined): string | null {
  if (!ciphertext) return null
  const parts = ciphertext.split('.')
  if (parts.length !== 3) return null

  try {
    const [iv, tag, body] = parts.map((part) => Buffer.from(part, 'base64url'))
    if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES || body.length > MAX_PLAINTEXT_BYTES) {
      return null
    }
    const decipher = createDecipheriv('aes-256-gcm', resolveKey(), iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}