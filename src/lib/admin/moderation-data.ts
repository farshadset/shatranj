import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Reads for the moderation desk: what players reported, and what the content
 * filter refused.
 *
 * Both are about behaviour, not about publishing: a report keeps the excerpt the
 * reporter saw (the message may be deleted before anyone reads it), while a
 * filter refusal keeps no text at all. The service-role client is the only way in;
 * neither table has a public grant.
 */

export const REPORT_STATUSES = ['open', 'reviewed', 'actioned', 'dismissed'] as const
export type ReportStatus = (typeof REPORT_STATUSES)[number]

export function isReportStatus(value: unknown): value is ReportStatus {
  return typeof value === 'string' && (REPORT_STATUSES as readonly string[]).includes(value)
}

export interface AdminChatReportRow {
  id: string
  scope: string
  roomId: string
  messageId: string
  reporterUsername: string
  reportedUsername: string | null
  reason: string
  excerpt: string | null
  note: string | null
  status: string
  createdAt: string
  reviewedBy: string | null
  reviewedAt: string | null
}

function requireClient() {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('پایگاه داده در دسترس نیست.')
  return admin
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

export async function listChatReports(filters: {
  status?: ReportStatus | ''
  limit?: number
}): Promise<AdminChatReportRow[]> {
  const admin = requireClient()
  const limit = Math.min(200, Math.max(1, filters.limit ?? 100))

  let query = admin
    .from('chat_reports' as never)
    .select(
      'id, scope, room_id, message_id, reporter_username, reported_username, reason, message_excerpt, note, status, created_at, reviewed_by, reviewed_at',
    )
  if (filters.status) query = query.eq('status', filters.status)

  const { data, error } = await query.order('created_at', { ascending: false }).limit(limit)
  if (error) throw new Error(error.message)

  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    scope: String(row.scope ?? ''),
    roomId: String(row.room_id ?? ''),
    messageId: String(row.message_id ?? ''),
    reporterUsername: String(row.reporter_username ?? ''),
    reportedUsername: stringOrNull(row.reported_username),
    reason: String(row.reason ?? ''),
    excerpt: stringOrNull(row.message_excerpt),
    note: stringOrNull(row.note),
    status: String(row.status ?? 'open'),
    createdAt: String(row.created_at ?? ''),
    reviewedBy: stringOrNull(row.reviewed_by),
    reviewedAt: stringOrNull(row.reviewed_at),
  }))
}

/** Marks one report handled. Returns 0 when the id does not exist. */
export async function updateChatReport(input: {
  id: string
  status: ReportStatus
  reviewedBy: string
}): Promise<number> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('chat_reports' as never)
    .update({
      status: input.status,
      reviewed_by: input.reviewedBy,
      reviewed_at: new Date().toISOString(),
    } as never)
    .eq('id', input.id)
    .select('id')
  if (error) throw new Error(error.message)
  return (data ?? []).length
}

/** The stored chat row a game report points at, if it has not been deleted yet. */
export async function findReportedMessages(
  reports: AdminChatReportRow[],
): Promise<Map<string, string>> {
  const ids = reports
    .filter((report) => report.scope !== 'classroom')
    .map((report) => report.messageId)
    .filter(Boolean)
  const found = new Map<string, string>()
  if (ids.length === 0) return found

  const admin = requireClient()
  const { data, error } = await admin
    .from('game_chat')
    .select('id, value')
    .in('id', ids)
  if (error) return found
  for (const row of (data ?? []) as Array<{ id: string; value: string }>) {
    found.set(row.id, row.value)
  }
  return found
}

export interface AdminModerationEventRow {
  id: number
  scope: string
  category: string
  actorKey: string | null
  actorName: string | null
  roomId: string | null
  createdAt: string
}

/** The newest refusals, with no text in them by construction. */
export async function listModerationEvents(limit = 200): Promise<AdminModerationEventRow[]> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('moderation_events' as never)
    .select('id, scope, category, actor_key, actor_name, room_id, created_at')
    .order('created_at', { ascending: false })
    .limit(Math.min(500, Math.max(1, limit)))
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => ({
    id: Number(row.id),
    scope: String(row.scope ?? ''),
    category: String(row.category ?? ''),
    actorKey: stringOrNull(row.actor_key),
    actorName: stringOrNull(row.actor_name),
    roomId: stringOrNull(row.room_id),
    createdAt: String(row.created_at ?? ''),
  }))
}

export interface ModerationActorSummary {
  actorKey: string
  actorName: string
  total: number
  sexual: number
  abuse: number
  forbidden: number
  scopes: string[]
  lastAt: string
}

/**
 * Who keeps being refused, and how often.
 *
 * Aggregated in the server from a bounded read rather than in SQL: the window is
 * small (the newest few thousand rows) and the panel only needs the top of the
 * list, not an exact lifetime count.
 */
export async function summariseModerationActors(days = 30): Promise<ModerationActorSummary[]> {
  const admin = requireClient()
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await admin
    .from('moderation_events' as never)
    .select('scope, category, actor_key, actor_name, created_at')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5000)
  if (error) throw new Error(error.message)

  const byActor = new Map<string, ModerationActorSummary>()
  for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
    const actorKey = stringOrNull(row.actor_key) ?? stringOrNull(row.actor_name)
    if (!actorKey) continue
    const createdAt = String(row.created_at ?? '')
    const entry = byActor.get(actorKey) ?? {
      actorKey,
      actorName: stringOrNull(row.actor_name) ?? actorKey,
      total: 0,
      sexual: 0,
      abuse: 0,
      forbidden: 0,
      scopes: [],
      lastAt: createdAt,
    }
    entry.total += 1
    const category = String(row.category ?? '')
    if (category === 'sexual') entry.sexual += 1
    else if (category === 'abuse') entry.abuse += 1
    else if (category === 'forbidden') entry.forbidden += 1
    const scope = String(row.scope ?? '')
    if (scope && !entry.scopes.includes(scope)) entry.scopes.push(scope)
    if (createdAt > entry.lastAt) entry.lastAt = createdAt
    byActor.set(actorKey, entry)
  }

  return [...byActor.values()].sort((left, right) => right.total - left.total).slice(0, 100)
}
