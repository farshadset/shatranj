import { clientIp } from '@/lib/security/request-guards'

export type CredentialScope =
  | 'login'
  | 'register'
  | 'change-password'
  | 'admin-login'
  | 'discount-validate'
  | 'phone-start'
  | 'phone-verify'
  | 'phone-complete'

interface ScopeLimits {
  perIp: number
  perIdentity: number
  windowMs: number
  blockMs: number
}

const MINUTE = 60 * 1000

const LIMITS: Record<CredentialScope, ScopeLimits> = {
  login: {
    perIp: 30,
    perIdentity: 5,
    windowMs: 15 * MINUTE,
    blockMs: 15 * MINUTE,
  },
  'change-password': {
    perIp: 15,
    perIdentity: 5,
    windowMs: 15 * MINUTE,
    blockMs: 15 * MINUTE,
  },
  'admin-login': {
    perIp: 5,
    perIdentity: 0,
    windowMs: 15 * MINUTE,
    blockMs: 30 * MINUTE,
  },
  register: {
    perIp: 60,
    perIdentity: 0,
    windowMs: 60 * MINUTE,
    blockMs: 60 * MINUTE,
  },
  'discount-validate': {
    perIp: 60,
    perIdentity: 20,
    windowMs: 15 * MINUTE,
    blockMs: 15 * MINUTE,
  },
  // One OTP request is one paid SMS, so the per-identity budget is the strict
  // one; the table in phone-otp.ts enforces the same cap again in the database.
  'phone-start': {
    perIp: 20,
    perIdentity: 5,
    windowMs: 15 * MINUTE,
    blockMs: 15 * MINUTE,
  },
  'phone-verify': {
    perIp: 40,
    perIdentity: 10,
    windowMs: 15 * MINUTE,
    blockMs: 15 * MINUTE,
  },
  'phone-complete': {
    perIp: 20,
    perIdentity: 0,
    windowMs: 60 * MINUTE,
    blockMs: 60 * MINUTE,
  },
}

interface Bucket {
  count: number
  resetAt: number
  blockedUntil: number
}

export interface RateLimitDecision {
  allowed: boolean
  retryAfterSeconds: number
}

interface RateLimitInput {
  scope: CredentialScope
  request: Request
  username?: unknown
}

const buckets = new Map<string, Bucket>()
const MAX_BUCKETS = 10_000

function requestIp(request: Request): string {
  return (clientIp(request) ?? 'unknown').slice(0, 80)
}

function identityKey(scope: CredentialScope, ip: string, username: unknown): string | null {
  if (typeof username !== 'string') return null
  const normalized = username.trim().toLowerCase().slice(0, 80)
  if (!normalized) return null
  return `${scope}:identity:${ip}:${normalized}`
}

function ipKey(scope: CredentialScope, ip: string): string {
  return `${scope}:ip:${ip}`
}

function freshBucket(now: number, windowMs: number): Bucket {
  return { count: 0, resetAt: now + windowMs, blockedUntil: 0 }
}

function currentBucket(key: string, now: number, windowMs: number): Bucket {
  const existing = buckets.get(key)
  if (!existing || existing.resetAt <= now) {
    const bucket = freshBucket(now, windowMs)
    buckets.set(key, bucket)
    return bucket
  }
  return existing
}

function pruneBuckets(now: number): void {
  if (buckets.size <= MAX_BUCKETS) return
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now && bucket.blockedUntil <= now) {
      buckets.delete(key)
    }
  }
  if (buckets.size <= MAX_BUCKETS) return
  let remove = buckets.size - MAX_BUCKETS
  for (const key of buckets.keys()) {
    buckets.delete(key)
    remove -= 1
    if (remove <= 0) break
  }
}

function blockedFor(bucket: Bucket, now: number): number {
  return bucket.blockedUntil > now ? bucket.blockedUntil - now : 0
}

function checkKeys(keys: string[], now: number): RateLimitDecision {
  let retryAfterMs = 0
  for (const key of keys) {
    const bucket = buckets.get(key)
    if (!bucket) continue
    if (bucket.resetAt <= now) {
      buckets.delete(key)
      continue
    }
    retryAfterMs = Math.max(retryAfterMs, blockedFor(bucket, now))
  }
  return {
    allowed: retryAfterMs === 0,
    retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
  }
}

function bump(
  key: string,
  limit: number,
  scope: CredentialScope,
  ip: string,
  now: number,
  limits: ScopeLimits,
): void {
  const bucket = currentBucket(key, now, limits.windowMs)
  if (bucket.blockedUntil > now) return
  bucket.count += 1
  if (bucket.count >= limit) {
    bucket.blockedUntil = Math.max(now + limits.blockMs, bucket.resetAt)
    console.warn('[security] credential rate limit reached', { scope, ip })
  }
  buckets.set(key, bucket)
  pruneBuckets(now)
}

export function checkCredentialRateLimit(
  input: RateLimitInput,
  now: number = Date.now(),
): RateLimitDecision {
  const limits = LIMITS[input.scope]
  const ip = requestIp(input.request)
  const keys = [ipKey(input.scope, ip)]
  if (limits.perIdentity > 0) {
    const key = identityKey(input.scope, ip, input.username)
    if (key) keys.push(key)
  }
  return checkKeys(keys, now)
}

export function recordCredentialFailure(
  input: RateLimitInput,
  now: number = Date.now(),
): void {
  const limits = LIMITS[input.scope]
  const ip = requestIp(input.request)
  bump(ipKey(input.scope, ip), limits.perIp, input.scope, ip, now, limits)
  if (limits.perIdentity <= 0) return
  const key = identityKey(input.scope, ip, input.username)
  if (key) bump(key, limits.perIdentity, input.scope, ip, now, limits)
}

export function recordCredentialSuccess(input: RateLimitInput): void {
  const limits = LIMITS[input.scope]
  if (limits.perIdentity <= 0) return
  const key = identityKey(input.scope, requestIp(input.request), input.username)
  if (key) buckets.delete(key)
}

export function consumeRegistrationBudget(
  input: RateLimitInput,
  now: number = Date.now(),
): RateLimitDecision {
  const limits = LIMITS[input.scope]
  const ip = requestIp(input.request)
  const key = ipKey(input.scope, ip)
  const bucket = currentBucket(key, now, limits.windowMs)

  if (bucket.blockedUntil > now) {
    return { allowed: false, retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000) }
  }
  if (bucket.count >= limits.perIp) {
    bucket.blockedUntil = Math.max(now + limits.blockMs, bucket.resetAt)
    buckets.set(key, bucket)
    console.warn('[security] registration rate limit reached', { ip })
    return { allowed: false, retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000) }
  }

  bucket.count += 1
  buckets.set(key, bucket)
  pruneBuckets(now)
  return { allowed: true, retryAfterSeconds: 0 }
}

export function tooManyRequests(decision: RateLimitDecision): Response {
  const retryAfter = Math.max(1, decision.retryAfterSeconds)
  return Response.json(
    {
      error: {
        code: 'RATE_LIMITED',
        message: 'تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.',
      },
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfter),
        'Cache-Control': 'no-store',
      },
    },
  )
}
