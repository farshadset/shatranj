import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * The daily allowance of engine seconds this deployment may spend.
 *
 * Every engine search costs real CPU on the Arvan box that also serves the site,
 * so the one hard stop against a runaway loop, an abusive burst or a bug is a
 * counter the searches are checked against before they run.
 *
 * The default is deliberately small (180 seconds); a deployment that owns its
 * machine sets its own number in the environment, and the production file does
 * (14400 seconds, four hours a day, on a 2 vCPU / 2GB server). Overridable because
 * a day the traffic doubles should be answered by raising a number rather than by
 * editing code.
 */
export const ENGINE_DAILY_BUDGET_SECONDS = readBudgetEnv()

function readBudgetEnv(): number {
  const parsed = Number(process.env.ENGINE_DAILY_BUDGET_SECONDS)
  if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed)
  return 180
}

/**
 * The share of the daily engine seconds the free plan may spend.
 *
 * The counter is shared, so this is a floor on what is left for paid plans rather
 * than a separate wallet: once the site has spent this much, free requests are
 * refused while paid requests may keep going up to the full daily budget. Half the
 * total by default; overridable for a deployment that wants a different split.
 */
export const ENGINE_FREE_DAILY_BUDGET_SECONDS = readFreeBudgetEnv()

function readFreeBudgetEnv(): number {
  const parsed = Number(process.env.ENGINE_FREE_DAILY_BUDGET_SECONDS)
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.min(Math.round(parsed), ENGINE_DAILY_BUDGET_SECONDS)
  }
  return Math.max(1, Math.round(ENGINE_DAILY_BUDGET_SECONDS / 2))
}

/**
 * The free share that applies right now.
 *
 * The split exists only to leave room for paid plans, so while no paid profile
 * exists there is nobody to reserve that room for and the free share is the whole
 * day instead of half of it. The count is cached for a few minutes because it is
 * read on every engine-gated request; a purchase made in between starts reserving
 * its share a few minutes later. An unreadable count keeps the configured split -
 * the side that cannot starve somebody who paid.
 */
const PAID_PLAN_CHECK_MS = 5 * 60 * 1000
let paidPlanCache: { checkedAt: number; paid: boolean } | null = null

async function paidPlansExist(): Promise<boolean | null> {
  const now = Date.now()
  if (paidPlanCache && now - paidPlanCache.checkedAt < PAID_PLAN_CHECK_MS) {
    return paidPlanCache.paid
  }
  const client = getSupabaseAdmin()
  if (!client) return null
  try {
    const { count, error } = await client
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .in('plan', ['bronze', 'silver', 'gold'])
    if (error) {
      console.warn('[engine-budget] paid plans could not be counted:', error.message)
      return null
    }
    const paid = (count ?? 0) > 0
    paidPlanCache = { checkedAt: now, paid }
    return paid
  } catch (error: unknown) {
    console.warn(
      '[engine-budget] paid plans could not be counted:',
      error instanceof Error ? error.message : String(error)
    )
    return null
  }
}

export async function freeEngineBudgetSeconds(): Promise<number> {
  const paid = await paidPlansExist()
  return paid === false ? ENGINE_DAILY_BUDGET_SECONDS : ENGINE_FREE_DAILY_BUDGET_SECONDS
}

/**
 * Thrown before a search runs, so the cost is never paid for a request that will
 * answer with nothing.
 *
 * Carries the status and code a route's own `asApiError` maps to a 503, which is the
 * shape the browser checks to decide that the search is worth doing there instead.
 */
export class EngineBudgetExhaustedError extends Error {
  readonly status = 503
  readonly code = 'ENGINE_BUDGET_EXCEEDED'

  constructor(readonly spentSeconds: number, readonly budgetSeconds: number) {
    super("the day's engine seconds are spent")
    this.name = 'EngineBudgetExhaustedError'
  }
}

/**
 * The seconds still allowed today, or null when the counter could not be read.
 *
 * Null is a permit rather than a denial, deliberately. The counter lives in the same
 * database as the games themselves; if that database is unreachable the site is
 * broken everywhere else too, and turning the engine off additionally would trade a
 * partially working site for a fully silent one. A read failure is logged loudly
 * instead — the same choice the caches below make, for the same reason made loudly.
 */
export async function engineSecondsRemaining(
  budgetSeconds = ENGINE_DAILY_BUDGET_SECONDS
): Promise<number | null> {
  const client = getSupabaseAdmin()
  if (!client) return null

  try {
    const { data, error } = await (client.rpc as unknown as (
      name: string,
      args: Record<string, unknown>
    ) => Promise<{ data: unknown; error: { message: string } | null }>)('read_engine_seconds', {})
    if (error) {
      console.warn("[engine-budget] the day's engine seconds could not be read:", error.message)
      return null
    }
    const spent = typeof data === 'number' ? data : Number(data)
    if (!Number.isFinite(spent)) return null
    return Math.max(0, budgetSeconds - spent)
  } catch (error: unknown) {
    console.warn(
      "[engine-budget] the day's engine seconds could not be read:",
      error instanceof Error ? error.message : String(error)
    )
    return null
  }
}

/**
 * Adds a finished search's cost to the day.
 *
 * Charged after the search, because the caller is holding the answer either way and
 * the charge must not spoil it. Never thrown: an unrecorded cost is a smaller harm
 * than a request that already paid its CPU dying on the way out, but it is logged
 * rather than swallowed, because a budget that quietly stops counting is a budget.
 */
export async function chargeEngineSearch(seconds: number): Promise<void> {
  const spent = Math.max(0, Math.round(seconds * 100) / 100)
  if (spent <= 0) return

  const client = getSupabaseAdmin()
  if (!client) return

  try {
    const { error } = await (client.rpc as unknown as (
      name: string,
      args: Record<string, unknown>
    ) => Promise<{ error: { message: string } | null }>)('charge_engine_seconds', {
      p_seconds: spent,
    })
    if (error) {
      console.warn('[engine-budget] a finished charge did not record:', error.message)
    }
  } catch (error: unknown) {
    console.warn(
      '[engine-budget] a finished charge did not record:',
      error instanceof Error ? error.message : String(error)
    )
  }
}

/**
 * The gate a search passes before it is allowed to run.
 *
 * Throws before the search when the day's allowance is gone — before the CPU is
 * spent, not after. A remaining value of null (counter unreadable) permits, per the
 * reasoning on `engineSecondsRemaining`.
 */
export async function assertEngineBudgetAvailable(
  budgetSeconds = ENGINE_DAILY_BUDGET_SECONDS
): Promise<void> {
  const remaining = await engineSecondsRemaining(budgetSeconds)
  if (remaining !== null && remaining <= 0) {
    throw new EngineBudgetExhaustedError(budgetSeconds - remaining, budgetSeconds)
  }
}
