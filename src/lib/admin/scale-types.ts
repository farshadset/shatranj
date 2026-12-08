import type { Json } from '@/lib/profile/database.types'
import type { PaidPlanId, PlanPrice } from '@/lib/plans/prices'

export const CAPACITY_LIMIT_METRICS = [
  'profiles',
  'daily_analyses',
  'daily_keys',
  'daily_games',
  'daily_puzzles',
  'active_games',
  'queue_depth',
  'engine_seconds',
  'online_sessions',
] as const

export type CapacityLimitMetric = (typeof CAPACITY_LIMIT_METRICS)[number]

export type ScaleMetric =
  | 'profiles'
  | 'bronze_profiles'
  | 'silver_profiles'
  | 'gold_profiles'
  | 'paid_profiles'
  | 'daily_analyses'
  | 'daily_keys'
  | 'daily_games'
  | 'daily_puzzles'
  | 'active_games'
  | 'queue_depth'
  | 'engine_seconds'
  | 'online_sessions'

export type CapacityUsage = Partial<Record<ScaleMetric, number>>

export type CapacityLimit = {
  metric: CapacityLimitMetric
  label: string
  limitValue: number
  warningPercent: number
  criticalPercent: number
  updatedAt: string
}

export type PlanPriceChangeStatus = 'pending' | 'approved' | 'rejected'

export type PlanPriceChange = {
  id: string
  planId: PaidPlanId
  monthlyToman: number
  yearlyToman: number
  discountPercent: number
  discountNote: string | null
  discountEndsAt: string | null
  note: string | null
  status: PlanPriceChangeStatus
  proposedAt: string
  decidedAt: string | null
}

export type ArvanCostSource = 'manual' | 'api'
export type ArvanCostStatus = 'pending' | 'approved' | 'rejected'

export type ArvanCostSnapshot = {
  id: string
  capturedAt: string
  source: ArvanCostSource
  planName: string
  monthlyToman: number
  status: ArvanCostStatus
  note: string | null
  details: Json
  approvedAt: string | null
}

export const SCALE_SERIES_RANGES = [7, 14, 30, 90, 365] as const

export type ScaleSeriesRange = (typeof SCALE_SERIES_RANGES)[number]

export const SCALE_SERIES_MAX_DAYS = 365

export type ScaleSeriesPoint = {
  day: string
  label?: string
  games: number
  analyses: number
  keys: number
  puzzles: number
  engineSeconds: number
}

export type PlanUsageRow = {
  plan: string
  analyses: number
  keys: number
}

export type EngineCacheStats = {
  hits: number
  misses: number
  memoryHits: number
  deeperHits: number
  hitRate: number
}

export type ScaleData = {
  planPrices: Record<PaidPlanId, PlanPrice>
  planChanges: PlanPriceChange[]
  arvanCurrent: ArvanCostSnapshot | null
  arvanPending: ArvanCostSnapshot[]
  arvanHistory: ArvanCostSnapshot[]
  limits: CapacityLimit[]
  usage: CapacityUsage
  series: ScaleSeriesPoint[]
  planUsage: PlanUsageRow[]
  engineCache: EngineCacheStats
  revenuePotentialToman: number
  paidProfiles: number
  arvanApiConfigured: boolean
  arvanRegion: string
  arvanPlanName: string
}
