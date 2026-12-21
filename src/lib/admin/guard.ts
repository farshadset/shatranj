import { cookies } from 'next/headers'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminPrincipal, type AdminPrincipal } from '@/lib/admin/session'
import { hasPermission } from '@/lib/admin/permissions'
import { principalStillValid } from '@/lib/admin/users'

/**
 * The question every admin request has to answer: who is this, and are they still
 * allowed?
 *
 * The signed cookie proves the identity; this module re-reads the row behind it. That
 * second read is what makes revocation and permission edits take effect on the next
 * request instead of when a twelve-hour cookie happens to expire. The middleware still
 * checks the signature first, so an unauthorised request normally never gets this far.
 */
export async function getAdminPrincipal(): Promise<AdminPrincipal | null> {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value
  const principal = await verifyAdminPrincipal(token)
  if (!principal) return null
  try {
    return await principalStillValid(principal)
  } catch (error) {
    // A database that cannot be read is a closed door, not an open one.
    console.error('[admin/guard] principal revalidation failed:', error)
    return null
  }
}

/** Boolean form kept for the existing routes that only ask "signed in?". */
export async function isAdminApiRequest(): Promise<boolean> {
  return (await getAdminPrincipal()) !== null
}

export type ApiGuardResult =
  | { ok: true; principal: AdminPrincipal }
  | { ok: false; response: Response }

function unauthorised(): Response {
  return Response.json(
    { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
    { status: 401, headers: { 'Cache-Control': 'no-store' } },
  )
}

function forbidden(): Response {
  return Response.json(
    { error: { code: 'FORBIDDEN', message: 'برای این بخش دسترسی ندارید.' } },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}

/** Route-handler guard. Pass `'owner'` for the super-administrator-only routes. */
export async function requireAdminApi(permission?: string | 'owner'): Promise<ApiGuardResult> {
  const principal = await getAdminPrincipal()
  if (!principal) return { ok: false, response: unauthorised() }
  if (permission === 'owner') {
    if (!principal.owner) return { ok: false, response: forbidden() }
    return { ok: true, principal }
  }
  if (permission && !hasPermission(principal.permissions, permission)) {
    return { ok: false, response: forbidden() }
  }
  return { ok: true, principal }
}

/**
 * Page guard. Returns null for both "not signed in" and "not allowed" on purpose: the
 * page calls `notFound()`, because telling a signed-in administrator which section exists
 * but is forbidden is more information than the page needs to give.
 */
export async function requireAdminPage(
  permission?: string | 'owner',
): Promise<AdminPrincipal | null> {
  const principal = await getAdminPrincipal()
  if (!principal) return null
  if (permission === 'owner') return principal.owner ? principal : null
  if (permission && !hasPermission(principal.permissions, permission)) return null
  return principal
}

export { isAdminConfigured }
