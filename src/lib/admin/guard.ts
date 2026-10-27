import { cookies } from 'next/headers'
import { ADMIN_COOKIE, isAdminConfigured, verifyAdminToken } from '@/lib/admin/session'

/**
 * The one question every admin request has to answer: does this browser hold a cookie
 * this site minted for the administrator? Route handlers call this in addition to the
 * middleware guard, so a matcher that stops covering a path quietly stays guarded.
 */
export async function isAdminApiRequest(): Promise<boolean> {
  return verifyAdminToken(cookies().get(ADMIN_COOKIE)?.value)
}

export { isAdminConfigured }
