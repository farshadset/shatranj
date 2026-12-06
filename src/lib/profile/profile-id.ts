import { createHash } from 'node:crypto'

/**
 * The legacy profile graph has no uuid, but `profiles.id` and every foreign key in
 * the graph are uuids. Deriving the id from the normalized username keeps the
 * mapping stable across writes and processes without adding a column.
 */
export function stableProfileId(normalizedUsername: string): string {
  const digest = createHash('sha256').update(`chillichess:profile:${normalizedUsername}`).digest()
  const bytes = Buffer.from(digest.subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
