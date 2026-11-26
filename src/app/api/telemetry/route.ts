import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { jsonResponse } from '@/lib/chess/http'
import { fingerprintOf } from '@/lib/telemetry/fingerprint'
import { redactDetailValue, redactRoute, redactText } from '@/lib/telemetry/redact'
import type { Json } from '@/lib/profile/database.types'

/**
 * Where the browser's failures land.
 *
 * The client half lives in `src/lib/telemetry/client.ts`; this side exists to make
 * the data safe to keep and cheap to read. It is a public, write-only endpoint, so
 * every field is bounded before it becomes a row: the browser may send a stack, a
 * message and a flat detail object, and nothing else — no arbitrary payloads, no
 * query strings, no cookies.
 *
 * `fingerprint` is computed here rather than in the browser. A client that could
 * choose its own fingerprint could split one bug into a thousand rows, which is
 * the opposite of what the admin panel groups by. Numbers and ids are normalised
 * out of the message first, so "timeout after 1204ms" and "timeout after 1198ms"
 * are one fingerprint.
 *
 * The endpoint always answers the beacon shape (202) for well-formed input, even
 * when every event is dropped: the client is told nothing it can act on, and a
 * reporting path must not become a second error path. Rejections are reserved for
 * malformed bodies, foreign origins and floods.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BODY_BYTES = 32 * 1024
const MAX_EVENTS = 20
const WINDOW_MS = 60_000
const PER_CLIENT_REQUESTS = 40
const PER_IP_REQUESTS = 80
const MAX_RATE_KEYS = 5_000

const KINDS = new Set(['error', 'frustration', 'network'])

/**
 * The names the client module is allowed to send. Kept here rather than derived
 * from the client so a compromised page cannot mint new event names, and a typo
 * in the client is dropped instead of becoming a permanent empty group.
 */
const NAMES = new Set([
  'client-error',
  'window-error',
  'unhandled-rejection',
  'route-error',
  'global-error',
  'rage-click',
  'dead-click',
  'reconnect-loop',
  'room-action-failed',
  'api-failed',
  'network-error',
])

interface RateEntry {
  count: number
  resetAt: number
}

interface RateStore {
  hits: Map<string, RateEntry>
}

const rateStore: RateStore =
  ((globalThis as unknown as { __chilliTelemetryRate?: RateStore }).__chilliTelemetryRate ??
    { hits: new Map() }) as RateStore
;(globalThis as unknown as { __chilliTelemetryRate?: RateStore }).__chilliTelemetryRate = rateStore

function rateLimited(key: string, limit: number): boolean {
  const now = Date.now()
  let bucket = key
  let entry = rateStore.hits.get(bucket)
  if (!entry && rateStore.hits.size >= MAX_RATE_KEYS) {
    // A rotating X-Forwarded-For used to mint an unbounded number of buckets in
    // one process. New keys share one overflow bucket once the map is full, so
    // memory is bounded even while the attack is still arriving.
    bucket = `__overflow__:${key.split(':')[0]}`
    entry = rateStore.hits.get(bucket)
  }
  if (!entry || entry.resetAt <= now) {
    rateStore.hits.set(bucket, { count: 1, resetAt: now + WINDOW_MS })
    if (rateStore.hits.size > 500) {
      for (const [storedKey, stored] of rateStore.hits) {
        if (stored.resetAt <= now) rateStore.hits.delete(storedKey)
      }
    }
    return false
  }
  entry.count += 1
  return entry.count > limit
}

function clip(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  return text.length > max ? text.slice(0, max) : text
}

function sanitiseDetail(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const source = value as Record<string, unknown>
  const detail: Record<string, unknown> = {}
  let keys = 0
  for (const [key, entry] of Object.entries(source)) {
    if (keys >= 10 || key.length > 40) break
    if (typeof entry === 'string') {
      const redacted = redactDetailValue(key, entry)
      if (redacted) detail[key] = redacted.slice(0, 200)
    } else if (typeof entry === 'number' && Number.isFinite(entry)) {
      detail[key] = entry
    } else if (typeof entry === 'boolean' || entry === null) {
      detail[key] = entry
    } else {
      continue
    }
    keys += 1
  }
  return keys > 0 ? detail : null
}

function clientIp(request: Request): string {
  // nginx overwrites X-Real-IP with the socket address. X-Forwarded-For is
  // appended by the proxy, so its first token is whatever the client sent and
  // must only be a fallback for a direct/local request.
  const real = request.headers.get('x-real-ip')?.split(',')[0]?.trim()
  if (real) return real
  const forwarded = request.headers.get('x-forwarded-for') ?? ''
  return forwarded.split(',')[0]?.trim() || 'unknown'
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return true
  const host = request.headers.get('host')
  try {
    return Boolean(host) && new URL(origin).host === host
  } catch {
    return false
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) {
    return jsonResponse({ error: { code: 'FORBIDDEN', message: 'Origin not allowed.' } }, 403)
  }

  const ip = clientIp(request)
  if (rateLimited(`ip:${ip}`, PER_IP_REQUESTS)) {
    return jsonResponse({ error: { code: 'RATE_LIMITED', message: 'Too many events.' } }, 429)
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0)
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: { code: 'TOO_LARGE', message: 'Body too large.' } }, 413)
  }

  let raw: string
  try {
    raw = await request.text()
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'Body unreadable.' } }, 400)
  }
  if (raw.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: { code: 'TOO_LARGE', message: 'Body too large.' } }, 413)
  }

  let payload: { clientId?: unknown; events?: unknown }
  try {
    payload = JSON.parse(raw) as { clientId?: unknown; events?: unknown }
  } catch {
    return jsonResponse({ error: { code: 'INVALID_JSON', message: 'Body must be JSON.' } }, 400)
  }
  if (!payload || !Array.isArray(payload.events) || payload.events.length < 1) {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'events must be a non-empty list.' } }, 400)
  }
  if (payload.events.length > MAX_EVENTS) {
    return jsonResponse({ error: { code: 'TOO_MANY_EVENTS', message: 'At most 20 events per request.' } }, 413)
  }

  const clientId =
    typeof payload.clientId === 'string' && /^[A-Za-z0-9._:-]{3,80}$/.test(payload.clientId)
      ? payload.clientId
      : null

  if (clientId && rateLimited(`client:${clientId}`, PER_CLIENT_REQUESTS)) {
    return jsonResponse({ error: { code: 'RATE_LIMITED', message: 'Too many events.' } }, 429)
  }

  const userAgent = clip(request.headers.get('user-agent'), 300)
  const rows: Array<{
    source: 'client'
    kind: string
    name: string
    fingerprint: string
    message: string | null
    stack: string | null
    route: string | null
    room_id: string | null
    client_id: string | null
    user_agent: string | null
    detail: Json
  }> = []

  for (const candidate of payload.events) {
    if (!candidate || typeof candidate !== 'object') continue
    const event = candidate as Record<string, unknown>
    const kind = typeof event.kind === 'string' ? event.kind : ''
    const name = typeof event.name === 'string' ? event.name : ''
    if (!KINDS.has(kind) || !NAMES.has(name)) continue

    const message = clip(redactText(clip(event.message, 500)), 500)
    const stack = clip(redactText(clip(event.stack, 4_000)), 4_000)
    const rawRoute = clip(event.route, 300)
    const route = rawRoute?.startsWith('/') ? redactRoute(rawRoute) : null
    const rawRoom = clip(event.roomId, 64)
    const roomId = rawRoom && /^[A-Za-z0-9_-]{1,64}$/.test(rawRoom) ? rawRoom : null
    const detail = sanitiseDetail(event.detail)

    rows.push({
      source: 'client',
      kind,
      name,
      fingerprint: fingerprintOf(kind, name, route, message, detail),
      message,
      stack,
      route,
      room_id: roomId,
      client_id: clientId,
      user_agent: userAgent,
      detail: (detail ?? {}) as Json,
    })
  }

  if (rows.length === 0) {
    // Well-formed request, nothing we recognise. Accepting quietly is right: the
    // client cannot fix a name that only the server knows.
    return jsonResponse({ ok: true, accepted: 0 }, 202)
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    console.warn('[telemetry] supabase admin is not configured; dropped', rows.length, 'event(s)')
    return jsonResponse({ error: { code: 'UNAVAILABLE', message: 'Storage unavailable.' } }, 503)
  }

  const { error } = await admin.from('client_events').insert(rows)
  if (error) {
    console.warn('[telemetry] insert failed:', error.message)
    return jsonResponse({ error: { code: 'STORAGE_FAILED', message: 'Could not store events.' } }, 503)
  }

  return jsonResponse({ ok: true, accepted: rows.length }, 202)
}
