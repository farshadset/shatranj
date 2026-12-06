import type { PaidPlanId } from '@/lib/plans/prices'

/**
 * The discount vocabulary shared by the panel, the public pricing page and the
 * checkout-facing validation route.
 *
 * Kept free of server imports so a client component can use the same labels and
 * types without pulling the service-role client into the browser bundle.
 */

export type DiscountAudience = 'public' | 'targeted'
export type DiscountType = 'percent' | 'amount'
export type DiscountBillingPeriod = 'both' | 'monthly' | 'yearly'

export type DiscountGroupId =
  | 'all'
  | 'free'
  | 'bronze'
  | 'silver'
  | 'gold'
  | 'active_30d'
  | 'new_30d'
  | 'players_10'

export const DISCOUNT_GROUPS: Array<{ id: DiscountGroupId; label: string; hint: string }> = [
  { id: 'all', label: 'همهٔ حساب‌ها', hint: 'هر پروفایل ثبت‌شده' },
  { id: 'free', label: 'کاربران رایگان', hint: 'پلن free' },
  { id: 'bronze', label: 'برنزی', hint: 'پلن bronze' },
  { id: 'silver', label: 'نقره‌ای', hint: 'پلن silver' },
  { id: 'gold', label: 'طلایی', hint: 'پلن gold' },
  { id: 'active_30d', label: 'فعال در ۳۰ روز اخیر', hint: 'last_active_at' },
  { id: 'new_30d', label: 'ثبت‌نام ۳۰ روز اخیر', hint: 'created_at' },
  { id: 'players_10', label: 'بازیکنان با ۱۰ بازی یا بیشتر', hint: 'games_played' },
]

export const DISCOUNT_GROUP_LABELS: Record<DiscountGroupId, string> = Object.fromEntries(
  DISCOUNT_GROUPS.map((group) => [group.id, group.label]),
) as Record<DiscountGroupId, string>

export const BILLING_LABELS: Record<DiscountBillingPeriod, string> = {
  both: 'ماهانه و سالانه',
  monthly: 'فقط ماهانه',
  yearly: 'فقط سالانه',
}

export const PLAN_LABELS: Record<PaidPlanId, string> = {
  bronze: 'برنزی',
  silver: 'نقره‌ای',
  gold: 'طلایی',
}

export type AdminDiscountCode = {
  id: string
  code: string
  label: string | null
  audience: DiscountAudience
  isFeatured: boolean
  publicNote: string | null
  discountType: DiscountType
  percentOff: number | null
  amountOffToman: number | null
  maxDiscountToman: number | null
  minSubtotalToman: number
  planIds: PaidPlanId[]
  billingPeriod: DiscountBillingPeriod
  startsAt: string
  endsAt: string | null
  maxRedemptions: number | null
  maxRedemptionsPerUser: number
  redeemedCount: number
  active: boolean
  createdAt: string
  assignedCount: number
}

export type AdminDiscountRedemption = {
  id: string
  codeId: string
  code: string
  profileId: string
  username: string | null
  planId: PaidPlanId
  billingPeriod: 'monthly' | 'yearly'
  subtotalToman: number
  discountToman: number
  status: 'completed' | 'cancelled'
  createdAt: string
}

export type DiscountGroupCount = {
  id: DiscountGroupId
  label: string
  count: number
}

export type AdminDiscountsData = {
  codes: AdminDiscountCode[]
  redemptions: AdminDiscountRedemption[]
  groups: DiscountGroupCount[]
  totals: {
    activeCodes: number
    featuredCodes: number
    redemptions: number
    discountToman: number
  }
}

export type PublicDiscountCode = {
  code: string
  label: string | null
  publicNote: string | null
  discountType: DiscountType
  percentOff: number | null
  amountOffToman: number | null
  maxDiscountToman: number | null
  minSubtotalToman: number
  planIds: PaidPlanId[]
  billingPeriod: DiscountBillingPeriod
  endsAt: string | null
}

export type DiscountValidationView = {
  valid: boolean
  reason: string | null
  message: string
  code: string
  discountToman: number
  finalToman: number
  subtotalToman: number
  percentOff: number | null
  amountOffToman: number | null
  endsAt: string | null
}

export type DiscountRecipientPreview = {
  group: DiscountGroupId
  count: number
  sample: string[]
}

export function discountOfferLabel(code: {
  discountType: DiscountType
  percentOff: number | null
  amountOffToman: number | null
}): string {
  if (code.discountType === 'percent') {
    return `${(code.percentOff ?? 0).toLocaleString('fa-IR')}٪ تخفیف`
  }
  return `${(code.amountOffToman ?? 0).toLocaleString('fa-IR')} تومان تخفیف`
}

export function discountPlanScopeLabel(planIds: PaidPlanId[]): string {
  if (planIds.length === 0) return 'همهٔ پلن‌ها'
  return planIds.map((planId) => PLAN_LABELS[planId]).join('، ')
}

export function discountStatusLabel(
  code: Pick<AdminDiscountCode, 'active' | 'startsAt' | 'endsAt' | 'maxRedemptions' | 'redeemedCount'>,
  now = Date.now(),
): { label: string; state: 'active' | 'scheduled' | 'expired' | 'exhausted' | 'paused' } {
  if (!code.active) return { label: 'متوقف', state: 'paused' }
  const starts = Date.parse(code.startsAt)
  if (Number.isFinite(starts) && starts > now) return { label: 'زمان‌بندی‌شده', state: 'scheduled' }
  const ends = code.endsAt ? Date.parse(code.endsAt) : null
  if (ends !== null && Number.isFinite(ends) && ends <= now) return { label: 'منقضی', state: 'expired' }
  if (code.maxRedemptions !== null && code.redeemedCount >= code.maxRedemptions) {
    return { label: 'تمام‌شده', state: 'exhausted' }
  }
  return { label: 'فعال', state: 'active' }
}

export function discountReasonMessage(reason: string | null, publicView: boolean): string {
  if (publicView) {
    return 'کد تخفیف نامعتبر، منقضی یا برای این خرید قابل استفاده نیست.'
  }
  switch (reason) {
    case 'not_started':
      return 'زمان شروع این کد نرسیده است.'
    case 'expired':
      return 'این کد منقضی شده است.'
    case 'plan':
      return 'این کد برای پلن انتخاب‌شده معتبر نیست.'
    case 'billing':
      return 'این کد برای دورهٔ پرداخت انتخاب‌شده معتبر نیست.'
    case 'minimum':
      return 'مبلغ خرید به حداقل لازم برای این کد نرسیده است.'
    case 'exhausted':
      return 'ظرفیت استفاده از این کد تمام شده است.'
    case 'login_required':
      return 'برای استفاده از این کد باید وارد حساب کاربری شوید.'
    case 'not_assigned':
      return 'این کد مخصوص حساب دیگری صادر شده است.'
    case 'used':
      return 'شما پیش‌تر از این کد استفاده کرده‌اید.'
    default:
      return 'این کد معتبر نیست.'
  }
}
