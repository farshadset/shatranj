import { jsonResponse } from '@/lib/chess/http'
import { requireClient } from '@/lib/supabase/admin'
import { requireAdminApi } from '@/lib/admin/guard'
import { crossOriginRejection } from '@/lib/security/request-guards'
import { recordAdminAudit } from '@/lib/admin/audit'

export const dynamic = 'force-dynamic'

/**
 * Page views inside the panel, so the super administrator can see who is actually working
 * and where. The browser sends the section name, so it is restricted to a fixed list — an
 * arbitrary string would make the audit log a free-form notebook and give a compromised
 * account a way to flood it.
 */
const SECTIONS = new Set([
  'dashboard',
  'settings',
  'admins',
  'games',
  'unmatched',
  'sessions',
  'errors',
  'players',
  'anti-cheat',
  'chat',
  'learn',
  'news',
  'discounts',
  'clubs',
  'scale',
  'backups',
])

export async function POST(request: Request): Promise<Response> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const guard = await requireAdminApi()
  if (!guard.ok) return guard.response

  let section = ''
  try {
    const body = (await request.json()) as { section?: unknown }
    section = typeof body.section === 'string' ? body.section.trim().toLowerCase() : ''
  } catch {
    return jsonResponse({ error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } }, 400)
  }

  if (!SECTIONS.has(section)) {
    return jsonResponse({ error: { code: 'UNKNOWN_SECTION', message: 'بخش نامعتبر است.' } }, 400)
  }

  try {
    // One row per section per ten minutes, otherwise a single administrator clicking
    // around would bury everyone else's actions.
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const admin = requireClient()
    let query = admin
      .from('admin_audit_log' as never)
      .select('id')
      .eq('action', 'panel.view')
      .eq('target_id', section)
      .gte('created_at', since)
      .limit(1)
    query = guard.principal.id
      ? query.eq('actor_id', guard.principal.id)
      : query.is('actor_id', null)
    const { data } = await query

    if (!Array.isArray(data) || data.length === 0) {
      await recordAdminAudit({
        actor: guard.principal,
        action: 'panel.view',
        targetType: 'section',
        targetId: section,
        request,
      })
    }
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    console.warn('[admin/activity] write failed:', error)
    return jsonResponse({ ok: false }, 200)
  }
}
