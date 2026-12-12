import { requireClient } from '@/lib/supabase/admin'
import { clientIp } from '@/lib/security/request-guards'
import type { AdminPrincipal } from '@/lib/admin/session'

/**
 * The activity trail the super administrator reads.
 *
 * Append-only in the database (the service role has select/insert only), and written
 * best-effort: losing an audit row must not turn a successful sign-in or activation into
 * an error the administrator cannot get past. A failure is logged, not swallowed
 * silently.
 *
 * Nothing secret may be passed in `detail`: no passwords, invite tokens or activation
 * codes. The rows are readable by whoever holds the owner cookie, and a copy of the
 * database must not become a way to sign in.
 */
export type AuditRow = {
  id: number
  actor_id: string | null
  actor_name: string
  action: string
  target_type: string | null
  target_id: string | null
  detail: Record<string, unknown> | null
  ip: string | null
  user_agent: string | null
  created_at: string
}

export async function recordAdminAudit(input: {
  actor?: AdminPrincipal | null
  actorName?: string
  action: string
  targetType?: string
  targetId?: string
  detail?: Record<string, unknown>
  request?: Request
}): Promise<void> {
  try {
    const admin = requireClient()
    const request = input.request
    const entry = {
      actor_id: input.actor?.id ?? null,
      actor_name: input.actor?.username ?? input.actorName ?? 'system',
      action: input.action,
      target_type: input.targetType ?? null,
      target_id: input.targetId ?? null,
      detail: input.detail ?? {},
      ip: request ? (clientIp(request) ?? '').slice(0, 80) || null : null,
      user_agent: request ? (request.headers.get('user-agent') ?? '').slice(0, 300) || null : null,
    }
    const { error } = await admin.from('admin_audit_log' as never).insert(entry as never)
    if (error) {
      console.warn('[admin/audit] write failed:', error.code, error.message)
    }
  } catch (error) {
    console.warn(
      '[admin/audit] write failed:',
      error instanceof Error ? error.message : error,
    )
  }
}

export async function listAdminAudit(limit = 100): Promise<AuditRow[]> {
  const admin = requireClient()
  const safeLimit = Math.min(Math.max(Math.round(limit), 1), 200)
  const { data, error } = await admin
    .from('admin_audit_log' as never)
    .select('id, actor_id, actor_name, action, target_type, target_id, detail, ip, user_agent, created_at')
    .order('created_at', { ascending: false })
    .limit(safeLimit)

  if (error) {
    console.error('[admin/audit] list failed:', error.code, error.message)
    throw new Error('گزارش فعالیت خوانده نشد.')
  }
  return ((data ?? []) as unknown) as AuditRow[]
}
