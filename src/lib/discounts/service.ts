import { randomInt } from 'node:crypto'

import { AdminDataUnavailableError, requireClient } from '@/lib/admin/data'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { isPaidPlanId, type PaidPlanId } from '@/lib/plans/prices'
import {
  DISCOUNT_GROUPS,
  discountReasonMessage,
  type AdminDiscountCode,
  type AdminDiscountRedemption,
  type AdminDiscountsData,
  type DiscountAudience,
  type DiscountBillingPeriod,
  type DiscountGroupCount,
  type DiscountGroupId,
  type DiscountType,
  type DiscountValidationView,
  type PublicDiscountCode,
} from '@/lib/discounts/types'

/**
 * The discount service.
 *
 * All writes go through the service-role client, and the only paths that can
 * spend a code are the SQL functions in the discount migration: validation is
 * read-only, redemption locks the code row and re-checks every rule. The panel
 * therefore never has a second, weaker implementation of "is this code valid".
 */

export class DiscountInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DiscountInputError'
  }
}

type QueryError = { message: string; code?: string } | null

const MAX_RECIPIENTS = 2000
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_COLUMNS = [
  'id',
  'code',
  'label',
  'audience',
  'is_featured',
  'public_note',
  'discount_type',
  'percent_off',
  'amount_off_toman',
  'max_discount_toman',
  'min_subtotal_toman',
  'plan_ids',
  'billing_period',
  'starts_at',
  'ends_at',
  'max_redemptions',
  'max_redemptions_per_user',
  'redeemed_count',
  'active',
  'created_at',
].join(',')

type DiscountCodeRow = {
  id: string
  code: string
  label: string | null
  audience: string
  is_featured: boolean
  public_note: string | null
  discount_type: string
  percent_off: number | null
  amount_off_toman: number | null
  max_discount_toman: number | null
  min_subtotal_toman: number
  plan_ids: string[] | null
  billing_period: string
  starts_at: string
  ends_at: string | null
  max_redemptions: number | null
  max_redemptions_per_user: number
  redeemed_count: number
  active: boolean
  created_at: string
}

type ProfileIdentity = { id: string; username: string }

export type CreateDiscountResult = {
  codes: string[]
  recipients: number
  notifications: number
  missingUsernames: string[]
}

export type NotifyDiscountResult = {
  recipients: number
  notifications: number
  missingUsernames: string[]
}

export type DiscountNotificationView = {
  id: string
  type: 'discount_code'
  actorUsername: string
  message: string
  code: string
  createdAt: number
  read: boolean
}

function fail(label: string, error: QueryError): never {
  throw new AdminDataUnavailableError(`${label}: ${error?.message ?? 'unknown error'}`)
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asPlanIds(value: unknown): PaidPlanId[] {
  if (!Array.isArray(value)) return []
  const plans: PaidPlanId[] = []
  for (const item of value) {
    if (isPaidPlanId(item) && !plans.includes(item)) plans.push(item)
  }
  return plans
}

function audienceOf(value: unknown): DiscountAudience {
  return value === 'targeted' ? 'targeted' : 'public'
}

function discountTypeOf(value: unknown): DiscountType {
  return value === 'amount' ? 'amount' : 'percent'
}

function billingPeriodOf(value: unknown): DiscountBillingPeriod {
  if (value === 'monthly' || value === 'yearly') return value
  return 'both'
}

function toAdminCode(row: DiscountCodeRow, assignedCount: number): AdminDiscountCode {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    audience: audienceOf(row.audience),
    isFeatured: Boolean(row.is_featured),
    publicNote: row.public_note,
    discountType: discountTypeOf(row.discount_type),
    percentOff: asNumber(row.percent_off),
    amountOffToman: asNumber(row.amount_off_toman),
    maxDiscountToman: asNumber(row.max_discount_toman),
    minSubtotalToman: Number(row.min_subtotal_toman ?? 0),
    planIds: asPlanIds(row.plan_ids),
    billingPeriod: billingPeriodOf(row.billing_period),
    startsAt: String(row.starts_at ?? ''),
    endsAt: row.ends_at,
    maxRedemptions: asNumber(row.max_redemptions),
    maxRedemptionsPerUser: Number(row.max_redemptions_per_user ?? 1),
    redeemedCount: Number(row.redeemed_count ?? 0),
    active: Boolean(row.active),
    createdAt: String(row.created_at ?? ''),
    assignedCount,
  }
}

function toPublicCode(row: DiscountCodeRow): PublicDiscountCode {
  return {
    code: row.code,
    label: row.label,
    publicNote: row.public_note,
    discountType: discountTypeOf(row.discount_type),
    percentOff: asNumber(row.percent_off),
    amountOffToman: asNumber(row.amount_off_toman),
    maxDiscountToman: asNumber(row.max_discount_toman),
    minSubtotalToman: Number(row.min_subtotal_toman ?? 0),
    planIds: asPlanIds(row.plan_ids),
    billingPeriod: billingPeriodOf(row.billing_period),
    endsAt: row.ends_at,
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const batches: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size))
  }
  return batches
}

function randomBlock(length: number): string {
  let block = ''
  for (let index = 0; index < length; index += 1) {
    block += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)]
  }
  return block
}

/** Standard campaign shape: a readable prefix and eight unambiguous characters. */
export function generateDiscountCode(prefix = 'CHILLI'): string {
  return `${prefix}-${randomBlock(4)}-${randomBlock(4)}`
}

function normalizeCode(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().toUpperCase()
}

function customCode(value: unknown): string | null {
  const code = normalizeCode(value)
  if (!code) return null
  if (!/^[A-Z0-9][A-Z0-9-]{2,39}$/.test(code)) {
    throw new DiscountInputError(
      'کد باید ۳ تا ۴۰ نویسهٔ لاتین، رقم یا خط تیره باشد و با حرف یا رقم شروع شود.',
    )
  }
  return code
}

function requiredText(value: unknown, field: string, max = 120): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DiscountInputError(`${field} الزامی است.`)
  }
  return value.trim().slice(0, max)
}

function optionalText(value: unknown, max = 300): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length === 0 ? null : text.slice(0, max)
}

function optionalInteger(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new DiscountInputError(`${field} باید عددی بین ${min} و ${max} باشد.`)
  }
  return number
}

function optionalDate(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string') throw new DiscountInputError(`${field} نامعتبر است.`)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new DiscountInputError(`${field} نامعتبر است.`)
  return date.toISOString()
}

type NormalizedDiscount = {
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
}

function normalizeDiscountInput(input: Record<string, unknown>): NormalizedDiscount {
  const discountType: DiscountType = input.discountType === 'amount' ? 'amount' : 'percent'
  const percentOff =
    discountType === 'percent'
      ? optionalInteger(input.percentOff ?? 10, 'درصد تخفیف', 1, 100)
      : null
  const amountOffToman =
    discountType === 'amount'
      ? optionalInteger(input.amountOffToman, 'مبلغ تخفیف', 1, 1_000_000_000)
      : null

  if (discountType === 'amount' && amountOffToman === null) {
    throw new DiscountInputError('مبلغ تخفیف الزامی است.')
  }

  const planIds = Array.isArray(input.planIds)
    ? [...new Set(input.planIds.filter((planId): planId is PaidPlanId => isPaidPlanId(planId)))]
    : []
  if (Array.isArray(input.planIds) && planIds.length !== input.planIds.length) {
    throw new DiscountInputError('پلن انتخاب‌شده معتبر نیست.')
  }

  const startsAt = optionalDate(input.startsAt, 'زمان شروع') ?? new Date().toISOString()
  const endsAt = optionalDate(input.endsAt, 'زمان پایان')
  if (endsAt !== null && Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw new DiscountInputError('زمان پایان باید بعد از زمان شروع باشد.')
  }

  const maxDiscountToman =
    discountType === 'percent'
      ? optionalInteger(input.maxDiscountToman, 'سقف تخفیف', 1, 1_000_000_000)
      : null

  return {
    label: optionalText(input.label, 120),
    audience: 'public',
    isFeatured: input.isFeatured === true,
    publicNote: optionalText(input.publicNote, 300),
    discountType,
    percentOff,
    amountOffToman,
    maxDiscountToman,
    minSubtotalToman:
      optionalInteger(input.minSubtotalToman, 'حداقل مبلغ خرید', 0, 1_000_000_000) ?? 0,
    planIds,
    billingPeriod: billingPeriodOf(input.billingPeriod),
    startsAt,
    endsAt,
    maxRedemptions: optionalInteger(input.maxRedemptions, 'سقف کل استفاده', 1, 1_000_000),
    maxRedemptionsPerUser:
      optionalInteger(input.maxRedemptionsPerUser, 'سقف استفادهٔ هر کاربر', 1, 1000) ?? 1,
  }
}

async function resolveGroupProfiles(
  group: DiscountGroupId,
): Promise<ProfileIdentity[]> {
  const admin = requireClient()
  let query = admin.from('profiles').select('id, username').limit(MAX_RECIPIENTS + 1)

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  if (group === 'free' || group === 'bronze' || group === 'silver' || group === 'gold') {
    query = query.eq('plan', group)
  } else if (group === 'active_30d') {
    query = query.gte('last_active_at', since)
  } else if (group === 'new_30d') {
    query = query.gte('created_at', since)
  } else if (group === 'players_10') {
    query = query.gte('games_played', 10)
  }

  const { data, error } = await query
  if (error) fail('profiles', error)
  const rows = ((data ?? []) as unknown) as Array<Record<string, unknown>>
  if (rows.length > MAX_RECIPIENTS) {
    throw new DiscountInputError(
      `گروه انتخاب‌شده بیش از ${MAX_RECIPIENTS.toLocaleString('fa-IR')} گیرنده دارد؛ آن را محدودتر کنید.`,
    )
  }
  return rows.map((row) => ({
    id: String(row.id),
    username: String(row.username ?? ''),
  }))
}

async function resolveUsernames(
  usernames: string[],
): Promise<{ profiles: ProfileIdentity[]; missing: string[] }> {
  const admin = requireClient()
  const wanted = [...new Set(usernames.map((name) => name.trim().toLowerCase()).filter(Boolean))]
  if (wanted.length === 0) {
    throw new DiscountInputError('حداقل یک نام کاربری لازم است.')
  }
  if (wanted.length > MAX_RECIPIENTS) {
    throw new DiscountInputError(
      `حداکثر ${MAX_RECIPIENTS.toLocaleString('fa-IR')} نام کاربری در هر عملیات پذیرفته می‌شود.`,
    )
  }

  const { data, error } = await admin
    .from('profiles')
    .select('id, username, normalized_username')
    .in('normalized_username', wanted)
  if (error) fail('profiles', error)

  const rows = ((data ?? []) as unknown) as Array<Record<string, unknown>>
  const profiles = rows.map((row) => ({
    id: String(row.id),
    username: String(row.username ?? ''),
  }))
  const found = new Set(
    rows.map((row) => String(row.normalized_username ?? '').toLowerCase()),
  )
  return {
    profiles,
    missing: wanted.filter((name) => !found.has(name)),
  }
}

async function resolveRecipients(input: {
  group?: unknown
  usernames?: unknown
}): Promise<{ profiles: ProfileIdentity[]; missing: string[]; audience: Record<string, unknown> }> {
  const usernames = Array.isArray(input.usernames)
    ? input.usernames.filter((name): name is string => typeof name === 'string')
    : []
  if (usernames.length > 0) {
    const result = await resolveUsernames(usernames)
    return {
      profiles: result.profiles,
      missing: result.missing,
      audience: { mode: 'usernames', count: usernames.length },
    }
  }

  const groupValue = input.group
  const group = DISCOUNT_GROUPS.find((entry) => entry.id === groupValue)?.id
  if (!group) {
    throw new DiscountInputError('یک گروه یا نام کاربری برای ارسال انتخاب کنید.')
  }
  const profiles = await resolveGroupProfiles(group)
  return {
    profiles,
    missing: [],
    audience: { mode: 'group', group },
  }
}

function notificationBody(
  code: Pick<DiscountCodeRow, 'code' | 'discount_type' | 'percent_off' | 'amount_off_toman' | 'ends_at'>,
  custom: string | null,
): string {
  const offer =
    code.discount_type === 'amount'
      ? `${Number(code.amount_off_toman ?? 0).toLocaleString('fa-IR')} تومان تخفیف`
      : `${Number(code.percent_off ?? 0).toLocaleString('fa-IR')}٪ تخفیف`
  const expiry = code.ends_at
    ? ` تا ${new Date(code.ends_at).toLocaleDateString('fa-IR')}`
    : ''
  if (custom && custom.trim().length > 0) {
    const text = custom.trim().slice(0, 500)
    return text.includes('{code}')
      ? text.split('{code}').join(code.code)
      : `${text} کد تخفیف: ${code.code}`
  }
  return `کد تخفیف شما: ${code.code} — ${offer}${expiry}.`
}

async function insertNotifications(
  rows: Array<{
    code_id: string
    profile_id: string
    code: string
    title: string
    message: string
  }>,
): Promise<number> {
  if (rows.length === 0) return 0
  const admin = requireClient()
  const fullRows = rows.map((row) => ({ ...row, read: false }))
  for (const batch of chunk(fullRows, 400)) {
    const { error } = await admin.from('discount_notifications' as never).insert(batch as never)
    if (error) fail('discount_notifications', error)
  }
  return rows.length
}

export async function createDiscountCodes(
  rawInput: Record<string, unknown>,
): Promise<CreateDiscountResult> {
  const base = normalizeDiscountInput(rawInput)
  const mode = rawInput.mode
  if (mode !== 'public' && mode !== 'users' && mode !== 'group') {
    throw new DiscountInputError('نوع ساخت کد نامعتبر است.')
  }

  if (mode === 'public') {
    const code = customCode(rawInput.code) ?? generateDiscountCode()
    const admin = requireClient()
    const row = {
      code,
      label: base.label,
      audience: 'public',
      is_featured: base.isFeatured,
      public_note: base.publicNote,
      discount_type: base.discountType,
      percent_off: base.percentOff,
      amount_off_toman: base.amountOffToman,
      max_discount_toman: base.maxDiscountToman,
      min_subtotal_toman: base.minSubtotalToman,
      plan_ids: base.planIds,
      billing_period: base.billingPeriod,
      starts_at: base.startsAt,
      ends_at: base.endsAt,
      max_redemptions: base.maxRedemptions,
      max_redemptions_per_user: base.maxRedemptionsPerUser,
    }
    const { error } = await admin.from('discount_codes' as never).insert(row as never)
    if (error?.code === '23505') {
      throw new DiscountInputError('این کد قبلاً ساخته شده است.')
    }
    if (error) fail('discount_codes', error)
    return { codes: [code], recipients: 0, notifications: 0, missingUsernames: [] }
  }

  const recipients = await resolveRecipients({
    group: rawInput.group,
    usernames: rawInput.usernames,
  })
  if (recipients.profiles.length === 0) {
    throw new DiscountInputError('برای این انتخاب هیچ حساب کاربری پیدا نشد.')
  }

  const requestedCode =
    recipients.profiles.length === 1 ? customCode(rawInput.code) : null

  const admin = requireClient()
  const rows = recipients.profiles.map((profile) => ({
    code: requestedCode ?? generateDiscountCode(),
    label: optionalText(rawInput.label, 120)
      ? `${optionalText(rawInput.label, 120)} — ${profile.username}`
      : `کد اختصاصی — ${profile.username}`,
    audience: 'targeted' as const,
    is_featured: false,
    public_note: null,
    discount_type: base.discountType,
    percent_off: base.percentOff,
    amount_off_toman: base.amountOffToman,
    max_discount_toman: base.maxDiscountToman,
    min_subtotal_toman: base.minSubtotalToman,
    plan_ids: base.planIds,
    billing_period: base.billingPeriod,
    starts_at: base.startsAt,
    ends_at: base.endsAt,
    max_redemptions: base.maxRedemptions,
    max_redemptions_per_user: base.maxRedemptionsPerUser,
  }))

  let inserted: Array<{ id: string; code: string }> = []
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await admin
      .from('discount_codes' as never)
      .insert(rows as never)
      .select('id,code')
    if (error?.code === '23505' && attempt < 2 && !requestedCode) {
      // A generated code collided (vanishingly rare). Regenerate every code in the
      // batch rather than trying to discover which one clashed.
      rows.forEach((row) => {
        row.code = generateDiscountCode()
      })
      continue
    }
    if (error?.code === '23505') {
      throw new DiscountInputError('این کد قبلاً ساخته شده است.')
    }
    if (error) fail('discount_codes', error)
    inserted = ((data ?? []) as unknown) as Array<{ id: string; code: string }>
    break
  }
  if (inserted.length !== rows.length) {
    throw new AdminDataUnavailableError('ساخت کدهای تخفیف کامل نشد.')
  }

  const profileByCode = new Map(
    recipients.profiles.map((profile, index) => [rows[index].code, profile]),
  )
  const assignmentRows = inserted.map((row) => ({
    code_id: row.id,
    profile_id: profileByCode.get(row.code)?.id ?? '',
  })).filter((row) => row.profile_id.length > 0)

  for (const batch of chunk(assignmentRows, 400)) {
    const { error } = await admin
      .from('discount_code_assignments' as never)
      .upsert(batch as never, { onConflict: 'code_id,profile_id', ignoreDuplicates: true })
    if (error) fail('discount_code_assignments', error)
  }

  let notifications = 0
  if (rawInput.notify !== false) {
    const customMessage = optionalText(rawInput.notifyMessage, 500)
    notifications = await insertNotifications(
      inserted.map((row) => {
        const profile = profileByCode.get(row.code)
        const notificationRow = rows.find((entry) => entry.code === row.code)
        return {
          code_id: row.id,
          profile_id: profile?.id ?? '',
          code: row.code,
          title: 'کد تخفیف',
          message: notificationBody(
            {
              code: row.code,
              discount_type: notificationRow?.discount_type ?? base.discountType,
              percent_off: notificationRow?.percent_off ?? base.percentOff,
              amount_off_toman: notificationRow?.amount_off_toman ?? base.amountOffToman,
              ends_at: notificationRow?.ends_at ?? base.endsAt,
            },
            customMessage,
          ),
        }
      }),
    )
  }

  return {
    codes: inserted.map((row) => row.code),
    recipients: recipients.profiles.length,
    notifications,
    missingUsernames: recipients.missing,
  }
}

export async function notifyDiscountCode(
  rawInput: Record<string, unknown>,
): Promise<NotifyDiscountResult> {
  const codeId = requiredText(rawInput.codeId, 'شناسهٔ کد', 80)
  const admin = requireClient()

  const { data: codeData, error: codeError } = await admin
    .from('discount_codes' as never)
    .select(CODE_COLUMNS)
    .eq('id', codeId)
    .maybeSingle()
  if (codeError) fail('discount_codes', codeError)
  if (!codeData) throw new DiscountInputError('کد تخفیف پیدا نشد.')
  const code = codeData as unknown as DiscountCodeRow

  if (!code.active) throw new DiscountInputError('این کد متوقف شده است.')
  if (code.ends_at !== null && Date.parse(code.ends_at) <= Date.now()) {
    throw new DiscountInputError('این کد منقضی شده و ارسال آن فایده‌ای ندارد.')
  }
  if (code.max_redemptions !== null && code.redeemed_count >= code.max_redemptions) {
    throw new DiscountInputError('ظرفیت این کد پر شده است.')
  }

  const recipients = await resolveRecipients({
    group: rawInput.group,
    usernames: rawInput.usernames,
  })
  if (recipients.profiles.length === 0) {
    throw new DiscountInputError('برای این انتخاب هیچ حساب کاربری پیدا نشد.')
  }

  if (code.audience === 'targeted') {
    const assignmentRows = recipients.profiles.map((profile) => ({
      code_id: code.id,
      profile_id: profile.id,
    }))
    for (const batch of chunk(assignmentRows, 400)) {
      const { error } = await admin
        .from('discount_code_assignments' as never)
        .upsert(batch as never, { onConflict: 'code_id,profile_id', ignoreDuplicates: true })
      if (error) fail('discount_code_assignments', error)
    }
  }

  const message = optionalText(rawInput.message, 500)
  const notifications = await insertNotifications(
    recipients.profiles.map((profile) => ({
      code_id: code.id,
      profile_id: profile.id,
      code: code.code,
      title: 'کد تخفیف',
      message: notificationBody(code, message),
    })),
  )

  const { error: broadcastError } = await admin
    .from('discount_code_broadcasts' as never)
    .insert({
      code_id: code.id,
      audience: recipients.audience,
      recipients: notifications,
      message: message,
    } as never)
  if (broadcastError) fail('discount_code_broadcasts', broadcastError)

  return {
    recipients: recipients.profiles.length,
    notifications,
    missingUsernames: recipients.missing,
  }
}

export async function setDiscountActive(codeId: string, active: boolean): Promise<void> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('discount_codes' as never)
    .update({ active, updated_at: new Date().toISOString() } as never)
    .eq('id', codeId)
    .select('id')
  if (error) fail('discount_codes', error)
  if (!data || (data as unknown[]).length === 0) {
    throw new DiscountInputError('کد تخفیف پیدا نشد.')
  }
}

export async function deleteDiscountCode(codeId: string): Promise<void> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('discount_codes' as never)
    .select('id,redeemed_count')
    .eq('id', codeId)
    .maybeSingle()
  if (error) fail('discount_codes', error)
  if (!data) throw new DiscountInputError('کد تخفیف پیدا نشد.')
  if (Number((data as { redeemed_count?: unknown }).redeemed_count ?? 0) > 0) {
    throw new DiscountInputError(
      'این کد استفاده شده است و برای حفظ سابقه حذف نمی‌شود؛ آن را متوقف کنید.',
    )
  }
  const { error: deleteError } = await admin
    .from('discount_codes' as never)
    .delete()
    .eq('id', codeId)
  if (deleteError) fail('discount_codes', deleteError)
}

async function groupCounts(): Promise<DiscountGroupCount[]> {
  const admin = requireClient()
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()

  const results = await Promise.all(
    DISCOUNT_GROUPS.map(async (group) => {
      let query = admin.from('profiles').select('id', { count: 'exact', head: true })
      if (group.id === 'free' || group.id === 'bronze' || group.id === 'silver' || group.id === 'gold') {
        query = query.eq('plan', group.id)
      } else if (group.id === 'active_30d') {
        query = query.gte('last_active_at', since)
      } else if (group.id === 'new_30d') {
        query = query.gte('created_at', since)
      } else if (group.id === 'players_10') {
        query = query.gte('games_played', 10)
      }
      const { count, error } = await query
      if (error) fail('profiles', error)
      return { id: group.id, label: group.label, count: count ?? 0 }
    }),
  )
  return results
}

export async function getAdminDiscountsData(): Promise<AdminDiscountsData> {
  const admin = requireClient()

  const [codesResult, groups, totalsResult] = await Promise.all([
    admin
      .from('discount_codes' as never)
      .select(CODE_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(300),
    groupCounts(),
    (admin.rpc.bind(admin) as unknown as (
      fn: string,
    ) => Promise<{ data: Array<Record<string, unknown>> | null; error: QueryError }>)(
      'discount_code_totals',
    ),
  ])

  if (codesResult.error) fail('discount_codes', codesResult.error)
  const codes = (((codesResult.data ?? []) as unknown) as DiscountCodeRow[])
  const codeIds = codes.map((code) => code.id)

  let assignmentRows: Array<{ code_id: string }> = []
  if (codeIds.length > 0) {
    const { data, error } = await admin
      .from('discount_code_assignments' as never)
      .select('code_id')
      .in('code_id', codeIds)
      .limit(10_000)
    if (error) fail('discount_code_assignments', error)
    assignmentRows = ((data ?? []) as unknown) as Array<{ code_id: string }>
  }
  const assignmentsByCode = new Map<string, number>()
  for (const row of assignmentRows) {
    assignmentsByCode.set(row.code_id, (assignmentsByCode.get(row.code_id) ?? 0) + 1)
  }

  const redemptionsResult = await admin
    .from('discount_redemptions' as never)
    .select('id,code_id,profile_id,plan_id,billing_period,subtotal_toman,discount_toman,status,created_at')
    .order('created_at', { ascending: false })
    .limit(200)
  if (redemptionsResult.error) fail('discount_redemptions', redemptionsResult.error)

  const redemptionRows = ((redemptionsResult.data ?? []) as unknown) as Array<
    Record<string, unknown>
  >
  const profileIds = [...new Set(redemptionRows.map((row) => String(row.profile_id ?? '')))]
    .filter(Boolean)
  const usernameById = new Map<string, string>()
  if (profileIds.length > 0) {
    const { data, error } = await admin
      .from('profiles')
      .select('id,username')
      .in('id', profileIds)
    if (error) fail('profiles', error)
    for (const row of ((data ?? []) as unknown) as Array<Record<string, unknown>>) {
      usernameById.set(String(row.id), String(row.username ?? ''))
    }
  }
  const codeById = new Map(codes.map((code) => [code.id, code.code]))

  const redemptions: AdminDiscountRedemption[] = redemptionRows.map((row) => ({
    id: String(row.id),
    codeId: String(row.code_id),
    code: codeById.get(String(row.code_id)) ?? '—',
    profileId: String(row.profile_id),
    username: usernameById.get(String(row.profile_id)) ?? null,
    planId: (isPaidPlanId(row.plan_id) ? row.plan_id : 'bronze') as PaidPlanId,
    billingPeriod: row.billing_period === 'yearly' ? 'yearly' : 'monthly',
    subtotalToman: Number(row.subtotal_toman ?? 0),
    discountToman: Number(row.discount_toman ?? 0),
    status: row.status === 'cancelled' ? 'cancelled' : 'completed',
    createdAt: String(row.created_at ?? ''),
  }))

  const totalsRow = totalsResult.error ? null : (totalsResult.data ?? [])[0]
  const totals = {
    activeCodes: codes.filter((code) => code.active).length,
    featuredCodes: codes.filter((code) => code.is_featured && code.active).length,
    redemptions: totalsResult.error
      ? codes.reduce((sum, code) => sum + Number(code.redeemed_count ?? 0), 0)
      : Number(totalsRow?.redemptions ?? 0),
    discountToman: totalsResult.error ? 0 : Number(totalsRow?.discount_toman ?? 0),
  }

  return {
    codes: codes.map((code) => toAdminCode(code, assignmentsByCode.get(code.id) ?? 0)),
    redemptions,
    groups,
    totals,
  }
}

export async function getPublicDiscountCodes(): Promise<PublicDiscountCode[]> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('public discount database is not configured')

  const { data, error } = await admin
    .from('discount_codes' as never)
    .select(CODE_COLUMNS)
    .eq('audience', 'public')
    .eq('is_featured', true)
    .eq('active', true)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw new Error(`public discount read failed: ${error.message}`)

  const now = Date.now()
  return (((data ?? []) as unknown) as DiscountCodeRow[])
    .filter((row) => {
      const starts = Date.parse(row.starts_at)
      if (Number.isFinite(starts) && starts > now) return false
      if (row.ends_at && Date.parse(row.ends_at) <= now) return false
      if (row.max_redemptions !== null && row.redeemed_count >= row.max_redemptions) return false
      return true
    })
    .slice(0, 5)
    .map(toPublicCode)
}

export async function getProfileIdByUsername(username: string): Promise<string | null> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new AdminDataUnavailableError('اتصال به دیتابیس برقرار نیست.')
  const { data, error } = await admin
    .from('profiles')
    .select('id,username')
    .eq('normalized_username', username.trim().toLowerCase())
    .maybeSingle()
  if (error) fail('profiles', error)
  return data ? String((data as { id: unknown }).id) : null
}

export async function validateDiscountCode(input: {
  code: unknown
  planId: unknown
  billingPeriod: unknown
  subtotalToman: unknown
  profileId?: string | null
  publicView?: boolean
}): Promise<DiscountValidationView> {
  const code = normalizeCode(input.code)
  if (!code) {
    throw new DiscountInputError('کد تخفیف را وارد کنید.')
  }
  if (!isPaidPlanId(input.planId)) {
    throw new DiscountInputError('پلن انتخاب‌شده معتبر نیست.')
  }
  const billingPeriod = input.billingPeriod === 'yearly' ? 'yearly' : 'monthly'
  const subtotal = optionalInteger(input.subtotalToman, 'مبلغ خرید', 0, 1_000_000_000) ?? 0
  const admin = getSupabaseAdmin()
  if (!admin) throw new AdminDataUnavailableError('اتصال به دیتابیس برقرار نیست.')
  const rpc = admin.rpc.bind(admin) as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: Array<Record<string, unknown>> | null; error: QueryError }>

  const { data, error } = await rpc('validate_discount_code', {
    p_code: code,
    p_profile_id: input.profileId ?? null,
    p_plan_id: input.planId,
    p_billing_period: billingPeriod,
    p_subtotal_toman: subtotal,
    p_lock: false,
  })
  if (error) fail('validate_discount_code', error)

  const row = (data ?? [])[0] ?? {}
  const valid = row.valid === true
  const reason = typeof row.reason === 'string' ? row.reason : valid ? null : 'invalid'

  const { data: codeData, error: codeError } = await admin
    .from('discount_codes' as never)
    .select('percent_off,amount_off_toman,ends_at')
    .eq('code', code)
    .maybeSingle()
  if (codeError) fail('discount_codes', codeError)
  const codeRow = (codeData ?? {}) as Record<string, unknown>
  const publicView = input.publicView !== false

  return {
    valid,
    reason,
    message: valid ? 'کد تخفیف اعمال شد.' : discountReasonMessage(reason, publicView),
    code,
    discountToman: valid ? Number(row.discount_toman ?? 0) : 0,
    finalToman: valid ? Number(row.final_toman ?? subtotal) : subtotal,
    subtotalToman: subtotal,
    percentOff: asNumber(codeRow.percent_off),
    amountOffToman: asNumber(codeRow.amount_off_toman),
    endsAt: typeof row.ends_at === 'string' ? row.ends_at : null,
  }
}

export async function listDiscountNotifications(
  profileId: string,
): Promise<{ notifications: DiscountNotificationView[]; unreadCount: number }> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new AdminDataUnavailableError('اتصال به دیتابیس برقرار نیست.')

  const [rowsResult, countResult] = await Promise.all([
    admin
      .from('discount_notifications' as never)
      .select('id,code,message,read,created_at')
      .eq('profile_id', profileId)
      .order('created_at', { ascending: false })
      .limit(100),
    admin
      .from('discount_notifications' as never)
      .select('id', { count: 'exact', head: true })
      .eq('profile_id', profileId)
      .eq('read', false),
  ])
  if (rowsResult.error) fail('discount_notifications', rowsResult.error)
  if (countResult.error) fail('discount_notifications', countResult.error)

  const rows = ((rowsResult.data ?? []) as unknown) as Array<Record<string, unknown>>
  return {
    notifications: rows.map((row) => ({
      id: String(row.id),
      type: 'discount_code',
      actorUsername: 'تخفیف',
      message: String(row.message ?? ''),
      code: String(row.code ?? ''),
      createdAt: Date.parse(String(row.created_at ?? '')) || Date.now(),
      read: Boolean(row.read),
    })),
    unreadCount: countResult.count ?? 0,
  }
}

export async function markDiscountNotificationsRead(
  profileId: string,
  notificationIds: string[],
): Promise<number> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new AdminDataUnavailableError('اتصال به دیتابیس برقرار نیست.')
  let update = admin
    .from('discount_notifications' as never)
    .update({ read: true } as never)
    .eq('profile_id', profileId)
  update = notificationIds.length === 0 ? update.eq('read', false) : update.in('id', notificationIds)
  const { error } = await update
  if (error) fail('discount_notifications', error)

  const { count, error: countError } = await admin
    .from('discount_notifications' as never)
    .select('id', { count: 'exact', head: true })
    .eq('profile_id', profileId)
    .eq('read', false)
  if (countError) fail('discount_notifications', countError)
  return count ?? 0
}

