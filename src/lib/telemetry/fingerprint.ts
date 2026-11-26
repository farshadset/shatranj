/**
 * The grouping key for one failure, computed on the server.
 *
 * Two different players hitting the same bug must land in one row of the admin
 * panel, and one player hitting it twice must not. The parts that vary between
 * otherwise identical failures — ids, timestamps, durations, URLs — are replaced
 * before hashing, because a fingerprint that includes `timeout after 1204ms`
 * groups by timing rather than by cause.
 *
 * Numbers are matched without `\b` on purpose: in `1204ms` the boundary between
 * the digit and the unit is not a word boundary, so `\b\d+\b` leaves the two
 * durations in separate groups. The detail target/endpoint is part of the key
 * too, otherwise every dead click on one page collapses into a single row and
 * the panel loses the control that is actually broken.
 *
 * FNV-1a rather than a cryptographic hash on purpose: this value chooses a row in
 * the panel, it is not a security boundary, and a 64-bit digest of a bounded
 * message is more than enough to keep groups apart. It also keeps this module
 * free of `node:crypto`, which the edge build of `instrumentation.ts` cannot
 * resolve — a hash that drags a Node scheme into a browser graph is a build
 * failure waiting for the first page compile.
 */

import { redactDetailValue, redactRoute, redactText } from './redact'

export function normaliseMessage(message: string | null): string {
  if (!message) return ''
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/(?:https?|wss?):\/\/\S+/gi, '<url>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300)
}

function fnv1a64(input: string): string {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index))
    hash = (hash * prime) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

function detailKey(detail: Record<string, unknown> | null | undefined): string {
  if (!detail) return ''
  const target =
    typeof detail.target === 'string' ? normaliseMessage(redactText(detail.target)) : ''
  const endpoint =
    typeof detail.endpoint === 'string' ? redactDetailValue('endpoint', detail.endpoint) ?? '' : ''
  return target || endpoint ? `${target}|${endpoint}` : ''
}

export function fingerprintOf(
  kind: string,
  name: string,
  route: string | null,
  message: string | null,
  detail?: Record<string, unknown> | null
): string {
  const context = detailKey(detail)
  const base = `${kind}|${name}|${redactRoute(route) ?? ''}|${normaliseMessage(redactText(message))}`
  return fnv1a64(context ? `${base}|${context}` : base)
}
