import { createHash } from 'node:crypto'

import { readPlayerSessionToken, verifyPlayerToken } from '@/lib/auth/session'
import { ChessApiError } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { resolveClientId } from '@/lib/sync/owner'
import type { ImportLimit } from '@/lib/sync/types'

/**
 * What a plan may do today.
 *
 * The limits are product limits first and cost limits second. A review is the only
 * feature whose use costs minutes of one core, so its counter is consumed by the
 * server when a review is actually computed rather than when a page is opened. The
 * key counter is consumed by the one request that starts a key's line; the automatic
 * arrow on the analysis page is not a key press and does not spend one.
 */

export type PlanId = 'free' | 'bronze' | 'silver' | 'gold'
export type QuotaFeature = 'analysis' | 'key'

export interface PlanEntitlements {
  id: PlanId
  label: string
  analysisPerDay: number
  keysPerDay: number
  /**
   * The deepest review the reader's own browser may build.
   *
   * Split from the server's ceiling on purpose: the browser costs us nothing, so
   * each plan gets its full depth there, while the server - the fallback that has
   * to stay available for everyone - is held to a lower one.
   */
  maxLocalReviewDepth: 8 | 12 | 16 | 19 | 22
  /** The deepest review the server may build for this plan. */
  maxServerReviewDepth: 8 | 12 | 16 | 19 | 22
  maxKeyDepth: number
  syncAccounts: number
  importGames: ImportLimit
  /** Null means the whole history; a number is how many months back it may read. */
  historyMonths: number | null
  autoSync: boolean
  /** How many people (the coach included) may sit in one classroom. */
  classroomParticipants: number
}

const PLAN_LABELS: Record<PlanId, string> = {
  free: 'رایگان',
  bronze: 'برنزی',
  silver: 'نقره‌ای',
  gold: 'طلایی',
}

const FREE_ENTITLEMENTS: PlanEntitlements = {
  id: 'free',
  label: PLAN_LABELS.free,
  // The same for everyone: registration is a Google link or a phone code, so
  // there is no unverified free identity to give a smaller allowance to.
  analysisPerDay: 3,
  keysPerDay: 3,
  maxLocalReviewDepth: 8,
  maxServerReviewDepth: 8,
  maxKeyDepth: 8,
  syncAccounts: 0,
  importGames: 0,
  historyMonths: 12,
  autoSync: false,
  classroomParticipants: 8,
}

const FREE_GOOGLE_ENTITLEMENTS: PlanEntitlements = {
  ...FREE_ENTITLEMENTS,
  // Linking a provider account is what Google adds; the engine allowance is the
  // same as every other free account's.
  syncAccounts: 1,
  importGames: 300,
}

const PAID_ENTITLEMENTS: Record<Exclude<PlanId, 'free'>, PlanEntitlements> = {
  bronze: {
    id: 'bronze',
    label: PLAN_LABELS.bronze,
    analysisPerDay: 5,
    keysPerDay: 5,
    // The browser gets the balanced step; the server only the quickest one.
    // A deep review on the box costs many times a shallow one, and the entry
    // plan is where that would be spent without a matching price.
    maxLocalReviewDepth: 12,
    maxServerReviewDepth: 8,
    maxKeyDepth: 12,
    syncAccounts: 1,
    importGames: 1000,
    historyMonths: null,
    autoSync: false,
    classroomParticipants: 15,
  },
  silver: {
    id: 'silver',
    label: PLAN_LABELS.silver,
    // Cut from ten: a full-depth review is minutes of one core on the Arvan
    // server, so ten a day per subscriber was more CPU than the box has. The
    // difference between the plans is now depth, sync and classroom seats, not
    // an analysis count nobody can actually be served.
    analysisPerDay: 6,
    keysPerDay: 6,
    maxLocalReviewDepth: 16,
    maxServerReviewDepth: 12,
    maxKeyDepth: 16,
    syncAccounts: 1,
    importGames: 'all',
    historyMonths: null,
    autoSync: true,
    classroomParticipants: 25,
  },
  gold: {
    id: 'gold',
    label: PLAN_LABELS.gold,
    // Cut from thirty, for the same reason as silver: the daily count is a
    // promise about engine time, and thirty deep reviews a day is hours of the
    // one core. Then from ten to eight as the price rose: depth nineteen is the
    // most expensive step the engine has, so the top plan carries the tightest
    // engine count and leads on depth, two synced accounts and forty seats.
    analysisPerDay: 8,
    keysPerDay: 8,
    maxLocalReviewDepth: 19,
    maxServerReviewDepth: 16,
    // The live key's route caps its own search at eighteen, so a deeper number
    // here would promise an answer the engine cannot finish inside its timeout.
    maxKeyDepth: 18,
    syncAccounts: 2,
    importGames: 'all',
    historyMonths: null,
    autoSync: true,
    classroomParticipants: 40,
  },
}

export function normalizePlan(raw: unknown): PlanId {
  return raw === 'bronze' || raw === 'silver' || raw === 'gold' ? raw : 'free'
}

export function entitlementsFor(plan: PlanId, google: boolean): PlanEntitlements {
  if (plan === 'free') return google ? FREE_GOOGLE_ENTITLEMENTS : FREE_ENTITLEMENTS
  return PAID_ENTITLEMENTS[plan]
}

export interface Viewer {
  identity: string
  plan: PlanId
  google: boolean
  username: string | null
  clientId: string | null
  entitlements: PlanEntitlements
}

interface ProfilePlan {
  plan: PlanId
  google: boolean
}

async function readProfilePlan(normalizedUsername: string): Promise<ProfilePlan> {
  const admin = getSupabaseAdmin()
  if (!admin) return { plan: 'free', google: false }

  const [profile, oauth] = await Promise.all([
    admin
      .from('profiles')
      .select('plan')
      .eq('normalized_username', normalizedUsername)
      .maybeSingle(),
    admin
      .from('oauth_accounts')
      .select('profile_id')
      .eq('provider', 'google')
      .eq('normalized_username', normalizedUsername)
      .maybeSingle(),
  ])

  if (profile.error) {
    console.warn('[plans] profile plan lookup failed', {
      username: normalizedUsername,
      message: profile.error.message,
    })
  }
  if (oauth.error) {
    console.warn('[plans] google link lookup failed', {
      username: normalizedUsername,
      message: oauth.error.message,
    })
  }

  return {
    plan: normalizePlan(profile.data?.plan),
    google: Boolean(oauth.data),
  }
}

function ipIdentity(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const address = forwarded || request.headers.get('x-real-ip')?.trim() || 'unknown'
  const hash = createHash('sha256').update(address).digest('hex').slice(0, 24)
  return `ip:${hash}`
}

/**
 * Who is asking, and what their plan allows.
 *
 * `username` is passed explicitly where the route already trusts an owner (the sync
 * and history routes do); otherwise the signed player cookie is the identity. A
 * browser with neither is a guest, and a guest with no client id is counted by a
 * hash of its address so the free limits are not simply absent behind a missing
 * header.
 */
export async function resolveViewer(
  request: Request,
  options?: { username?: string | null; clientId?: string | null }
): Promise<Viewer> {
  let username = options?.username?.trim().toLowerCase() ?? ''
  if (!username) {
    const token = readPlayerSessionToken(request)
    const verified = token ? await verifyPlayerToken(token) : null
    username = verified?.trim().toLowerCase() ?? ''
  }

  if (username) {
    const profile = await readProfilePlan(username)
    return {
      identity: `u:${username}`,
      plan: profile.plan,
      google: profile.google,
      username,
      clientId: null,
      entitlements: entitlementsFor(profile.plan, profile.google),
    }
  }

  const rawClientId =
    options?.clientId ??
    new URL(request.url).searchParams.get('clientId') ??
    request.headers.get('x-client-id')
  const clientId = resolveClientId(rawClientId)

  return {
    identity: clientId ? `g:${clientId}` : ipIdentity(request),
    plan: 'free',
    google: false,
    username: null,
    clientId,
    entitlements: entitlementsFor('free', false),
  }
}

/**
 * Whether this viewer may spend the server's engine at all.
 *
 * A paid plan, or any signed-in account: registration is Google or a phone code,
 * so a signed-in identity has been verified one way or the other. Guests keep
 * the browser's engine, which costs the server nothing; the server's engine is
 * the one costly thing the site gives away, and a guest identity is free to mint.
 */
export function engineAccessFor(viewer: Viewer): boolean {
  return viewer.plan !== 'free' || viewer.google || viewer.username !== null
}

/** The refusal a route returns when the viewer has no engine access. */
export function requireEngineAccess(viewer: Viewer, feature: string): void {
  if (engineAccessFor(viewer)) return
  throw new ChessApiError(
    403,
    'ENGINE_REQUIRES_GOOGLE',
    'برای استفاده از تحلیل سرور و بازی با ربات باید با گوگل وارد شوید.',
    { details: { feature } }
  )
}

function quotaMessage(feature: QuotaFeature): string {
  const what = feature === 'analysis' ? 'تحلیل' : 'کلید'
  return `سهمیه ${what} امروز تمام شد.`
}

interface ConsumeQuotaResult {
  used: number
  limit: number
  resetAt: string | null
}

/**
 * Spends one use of a feature, or throws the error the page turns into the upgrade
 * prompt. A database that cannot answer fails open and logs: a quota outage must not
 * be the reason a reader cannot open a review that the engine can still produce.
 */
export async function consumeQuota(
  viewer: Viewer,
  feature: QuotaFeature,
  options?: { eventId?: string | null }
): Promise<ConsumeQuotaResult> {
  // Checked before the counter: an identity with no engine access is refused
  // whether or not it still has quota left.
  requireEngineAccess(viewer, feature)
  const limit =
    feature === 'analysis' ? viewer.entitlements.analysisPerDay : viewer.entitlements.keysPerDay
  const admin = getSupabaseAdmin()
  if (!admin) {
    console.warn('[plans] quota database unavailable; allowing', {
      feature,
      identity: viewer.identity,
    })
    return { used: 0, limit, resetAt: null }
  }

  const { data, error } = await admin.rpc('consume_daily_usage', {
    p_identity: viewer.identity,
    p_feature: feature,
    p_limit: limit,
    p_event_id: options?.eventId ?? null,
  })

  if (error) {
    console.warn('[plans] quota consume failed; allowing', {
      feature,
      identity: viewer.identity,
      message: error.message,
    })
    return { used: 0, limit, resetAt: null }
  }

  const row = data?.[0]
  if (!row) {
    console.warn('[plans] quota consume returned no row; allowing', {
      feature,
      identity: viewer.identity,
    })
    return { used: 0, limit, resetAt: null }
  }

  if (!row.allowed) {
    throw new ChessApiError(429, 'QUOTA_EXCEEDED', quotaMessage(feature), {
      details: {
        feature,
        plan: viewer.entitlements.id,
        limit: row.max_allowed,
        used: row.used,
        resetAt: row.reset_at,
      },
    })
  }

  return { used: row.used, limit: row.max_allowed, resetAt: row.reset_at }
}

export function requireSyncPlan(viewer: Viewer): void {
  if (viewer.entitlements.syncAccounts > 0) return
  throw new ChessApiError(
    403,
    'PLAN_REQUIRED',
    'همگام‌سازی برای طرح رایگان غیرفعال است. برای اتصال حساب، اشتراک را ارتقا بدهید.'
  )
}
