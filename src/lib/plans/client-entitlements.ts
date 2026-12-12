import { normalizeReviewDepth, type ReviewDepth } from '@/lib/chess/review-depth'

/**
 * The plan limits this browser may use.
 *
 * The server is still the authority and clamps every engine route again. This copy
 * exists so the settings panel can show only the depths the reader bought, and so a
 * browser review keys its cache on the depth the server would have run instead of
 * searching deeper and then being refused. It is deliberately small: the plan's name
 * and the two depth ceilings are all the browser needs.
 *
 * The fallback is the free plan. A plan lookup that fails must not hand a reader a
 * deeper search than they paid for; the server would refuse it anyway, and the page
 * would have spent the time twice.
 */
export interface ClientEntitlements {
  plan: string
  label: string
  /** Ceiling for a review this browser builds. */
  maxLocalReviewDepth: ReviewDepth
  /** Ceiling for a review the server builds as the fallback. */
  maxServerReviewDepth: ReviewDepth
  maxKeyDepth: number
  analysisPerDay: number
  keysPerDay: number
}

const STORAGE_KEY = 'chillichess.plan-entitlements.v1'
const TTL_MS = 5 * 60_000
const FAILED_TTL_MS = 30_000

const PLAN_DEPTHS: Record<
  string,
  { maxLocalReviewDepth: ReviewDepth; maxServerReviewDepth: ReviewDepth; maxKeyDepth: number }
> = {
  free: { maxLocalReviewDepth: 8, maxServerReviewDepth: 8, maxKeyDepth: 8 },
  bronze: { maxLocalReviewDepth: 12, maxServerReviewDepth: 8, maxKeyDepth: 12 },
  silver: { maxLocalReviewDepth: 16, maxServerReviewDepth: 12, maxKeyDepth: 16 },
  gold: { maxLocalReviewDepth: 19, maxServerReviewDepth: 16, maxKeyDepth: 18 },
}

export const FREE_CLIENT_ENTITLEMENTS: ClientEntitlements = {
  plan: 'free',
  label: 'رایگان',
  maxLocalReviewDepth: 8,
  maxServerReviewDepth: 8,
  maxKeyDepth: 8,
  analysisPerDay: 3,
  keysPerDay: 3,
}

let memory: ClientEntitlements | null = null
let memoryAt = 0
let pending: Promise<ClientEntitlements> | null = null

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

function clampKeyDepth(raw: unknown, fallback: number): number {
  const value = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10)
  if (!Number.isFinite(value)) return fallback
  return Math.max(1, Math.min(18, Math.round(value)))
}

function normalize(raw: unknown): ClientEntitlements {
  if (!raw || typeof raw !== 'object') return FREE_CLIENT_ENTITLEMENTS
  const value = raw as Record<string, unknown>
  const plan = typeof value.plan === 'string' ? value.plan : 'free'
  const known = PLAN_DEPTHS[plan] ?? PLAN_DEPTHS.free
  return {
    plan,
    label: typeof value.label === 'string' ? value.label : 'رایگان',
    maxLocalReviewDepth: normalizeReviewDepth(
      value.maxLocalReviewDepth ?? known.maxLocalReviewDepth,
    ),
    maxServerReviewDepth: normalizeReviewDepth(
      value.maxServerReviewDepth ?? known.maxServerReviewDepth,
    ),
    maxKeyDepth: clampKeyDepth(value.maxKeyDepth, known.maxKeyDepth),
    analysisPerDay:
      typeof value.analysisPerDay === 'number' && value.analysisPerDay >= 0
        ? value.analysisPerDay
        : 3,
    keysPerDay:
      typeof value.keysPerDay === 'number' && value.keysPerDay >= 0
        ? value.keysPerDay
        : 3,
  }
}

function readStored(): ClientEntitlements | null {
  const store = storage()
  if (!store) return null
  try {
    const raw = store.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: unknown; value?: unknown }
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > TTL_MS) return null
    return normalize(parsed.value)
  } catch {
    return null
  }
}

function writeStored(value: ClientEntitlements): void {
  const store = storage()
  if (!store) return
  try {
    store.setItem(STORAGE_KEY, JSON.stringify({ at: Date.now(), value }))
  } catch {
    // A full or private session storage is not a reason to refuse a review.
  }
}

/** The plan this tab already knows, or null when it has not asked yet. */
export function cachedClientEntitlements(): ClientEntitlements | null {
  if (memory) return memory
  const stored = readStored()
  if (stored) {
    memory = stored
    memoryAt = Date.now()
  }
  return stored
}

/** The plan to use when the reader has not waited for the lookup. */
export function clientEntitlementsOrDefault(): ClientEntitlements {
  return cachedClientEntitlements() ?? FREE_CLIENT_ENTITLEMENTS
}

/**
 * Reads the plan once per tab and keeps it for a few minutes.
 *
 * A failed lookup resolves to the last known plan, or to the free plan, rather than
 * rejecting: a review that can still be built at depth eight is better than a page
 * that refuses to build one at all. The short failure window lets a transient network
 * error recover without a reload.
 */
export function fetchClientEntitlements(options?: {
  force?: boolean
}): Promise<ClientEntitlements> {
  if (typeof window === 'undefined') return Promise.resolve(FREE_CLIENT_ENTITLEMENTS)

  const now = Date.now()
  if (!options?.force && memory && now - memoryAt < TTL_MS) {
    return Promise.resolve(memory)
  }
  if (!options?.force) {
    const stored = readStored()
    if (stored) {
      memory = stored
      memoryAt = now
      return Promise.resolve(stored)
    }
  }
  if (pending) return pending

  pending = fetch('/api/plans/me', {
    cache: 'no-store',
    credentials: 'same-origin',
  })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`plan lookup answered ${response.status}`)
      }
      return normalize(await response.json())
    })
    .catch(() => readStored() ?? FREE_CLIENT_ENTITLEMENTS)
    .then((value) => {
      memory = value
      // A free fallback is retried sooner than a real answer, so a signed-in reader
      // who was briefly offline does not stay capped for five minutes.
      memoryAt = value.plan === 'free' ? Date.now() - TTL_MS + FAILED_TTL_MS : Date.now()
      writeStored(value)
      pending = null
      return value
    })

  return pending
}

/** Drops the cached plan, for a sign-in or sign-out that changes it. */
export function clearClientEntitlements(): void {
  memory = null
  memoryAt = 0
  pending = null
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to clear.
  }
}
