import { createHash } from 'node:crypto'

import { clientIp } from './request-guards'

/**
 * Request budgets for the classroom API.
 *
 * The classroom is the one feature where an unauthenticated-looking request can
 * still start real work: a join writes a seat, a chat writes a row every reader
 * fetches, and a call writes one row per ICE candidate. These buckets stop one
 * browser or one address from turning that into a sustained flood, while the
 * plan caps in the classroom service decide how much capacity a coach bought.
 *
 * In memory on purpose, like the credential limiter: the deployment runs one web
 * process, and a shared store would add a database round-trip to every move.
 */

export type ApiRateScope =
  | 'classroom-create'
  | 'classroom-join'
  | 'classroom-chat'
  | 'classroom-signal'
  | 'classroom-action'
  | 'classroom-turn'
  | 'appeal-submit'
  | 'chat-report'
  | 'account-delete'
  | 'bot-star'

interface ScopeLimits {
  perIp: number
  perIdentity: number
  windowMs: number
  blockMs: number
}

const MINUTE = 60_000

const LIMITS: Record<ApiRateScope, ScopeLimits> = {
  'classroom-create': {
    perIp: 30,
    perIdentity: 10,
    windowMs: 60 * MINUTE,
    blockMs: 15 * MINUTE,
  },
  'classroom-join': {
    perIp: 120,
    perIdentity: 60,
    windowMs: 10 * MINUTE,
    blockMs: 10 * MINUTE,
  },
  'classroom-chat': {
    perIp: 240,
    perIdentity: 120,
    windowMs: MINUTE,
    blockMs: MINUTE,
  },
  // A call is legitimately chatty: every peer connection trickles candidates.
  // The ceiling is for abuse, not for a normal lesson.
  'classroom-signal': {
    perIp: 6_000,
    perIdentity: 3_000,
    windowMs: MINUTE,
    blockMs: MINUTE,
  },
  'classroom-action': {
    perIp: 300,
    perIdentity: 150,
    windowMs: MINUTE,
    blockMs: MINUTE,
  },
  // One fetch when a participant joins the call. The credential itself is valid for
  // hours, so a tab that reconnects should not need a fresh row every minute.
  'classroom-turn': {
    perIp: 30,
    perIdentity: 10,
    windowMs: 10 * MINUTE,
    blockMs: 5 * MINUTE,
  },
  'appeal-submit': {
    perIp: 5,
    perIdentity: 3,
    windowMs: 60 * MINUTE,
    blockMs: 30 * MINUTE,
  },
  'chat-report': {
    perIp: 20,
    perIdentity: 10,
    windowMs: 60 * MINUTE,
    blockMs: 10 * MINUTE,
  },
  'account-delete': {
    perIp: 5,
    perIdentity: 3,
    windowMs: 60 * MINUTE,
    blockMs: 30 * MINUTE,
  },
  // A star review is a depth-8 engine pass over a whole game, so it is the one
  // cost a player can ask for repeatedly by finishing bot games. The window
  // allows normal play and stops a loop from filling the review queue.
  'bot-star': {
    perIp: 40,
    perIdentity: 12,
    windowMs: 10 * MINUTE,
    blockMs: 5 * MINUTE,
  },
}

export interface ApiRateLimitDecision {
  allowed: boolean
  retryAfterSeconds: number
}

interface Bucket {
  count: number
  resetAt: number
  blockedUntil: number
}

const buckets = new Map<string, Bucket>()
const MAX_BUCKETS = 20_000

function keyFor(scope: ApiRateScope, kind: 'ip' | 'identity', value: string): string {
  const digest = createHash('sha256').update(value).digest('hex').slice(0, 32)
  return `${scope}:${kind}:${digest}`
}

function currentBucket(key: string, now: number, windowMs: number): Bucket {
  const existing = buckets.get(key)
  if (!existing) {
    const fresh: Bucket = { count: 0, resetAt: now + windowMs, blockedUntil: 0 }
    buckets.set(key, fresh)
    return fresh
  }
  if (existing.resetAt > now) return existing

  // Keep a block that outlives its counting window; otherwise a burst at the
  // end of one window would be unblocked by the next window's reset.
  const rolled: Bucket = {
    count: 0,
    resetAt: now + windowMs,
    blockedUntil: existing.blockedUntil,
  }
  buckets.set(key, rolled)
  return rolled
}

function prune(now: number): void {
  if (buckets.size <= MAX_BUCKETS) return
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now && bucket.blockedUntil <= now) buckets.delete(key)
  }
  if (buckets.size <= MAX_BUCKETS) return
  let excess = buckets.size - MAX_BUCKETS
  for (const key of buckets.keys()) {
    buckets.delete(key)
    excess -= 1
    if (excess <= 0) break
  }
}

function take(
  key: string,
  limit: number,
  limits: ScopeLimits,
  now: number,
): { allowed: boolean; retryAfterMs: number } {
  const bucket = currentBucket(key, now, limits.windowMs)
  if (bucket.blockedUntil > now) {
    return { allowed: false, retryAfterMs: bucket.blockedUntil - now }
  }
  if (bucket.count >= limit) {
    bucket.blockedUntil = Math.max(now + limits.blockMs, bucket.resetAt)
    buckets.set(key, bucket)
    return { allowed: false, retryAfterMs: bucket.blockedUntil - now }
  }
  bucket.count += 1
  buckets.set(key, bucket)
  return { allowed: true, retryAfterMs: 0 }
}

/**
 * Spends one request from both the address's and the caller's budget.
 *
 * `identity` is a server-side handle (a signed-in viewer or a hashed classroom
 * token), never a raw secret; it is hashed again before it becomes a map key.
 */
export function consumeApiRateLimit(
  input: { scope: ApiRateScope; request: Request; identity?: string | null },
  now: number = Date.now(),
): ApiRateLimitDecision {
  const limits = LIMITS[input.scope]
  const ip = (clientIp(input.request) ?? 'unknown').slice(0, 80)
  const ipResult = take(keyFor(input.scope, 'ip', ip), limits.perIp, limits, now)

  let identityResult: { allowed: boolean; retryAfterMs: number } | null = null
  const identity = input.identity?.trim()
  if (limits.perIdentity > 0 && identity) {
    identityResult = take(
      keyFor(input.scope, 'identity', identity),
      limits.perIdentity,
      limits,
      now,
    )
  }

  prune(now)

  const retryAfterMs = Math.max(
    ipResult.allowed ? 0 : ipResult.retryAfterMs,
    identityResult && !identityResult.allowed ? identityResult.retryAfterMs : 0,
  )
  return {
    allowed: ipResult.allowed && (identityResult?.allowed ?? true),
    retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
  }
}

export function apiRateLimitResponse(decision: ApiRateLimitDecision): Response {
  return Response.json(
    {
      error: {
        code: 'RATE_LIMITED',
        message: 'تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.',
      },
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(Math.max(1, decision.retryAfterSeconds)),
        'Cache-Control': 'no-store',
      },
    },
  )
}
