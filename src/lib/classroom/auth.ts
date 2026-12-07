import { ChessApiError } from '@/lib/chess/api-error'
import { resolveViewer, type Viewer } from '@/lib/plans/entitlements'

/**
 * The classroom is for signed-in accounts.
 *
 * Its capacity follows the coach's plan, its bans follow the student's account,
 * and a guest has neither. Reading the session here rather than trusting a name
 * in the body keeps a caller from claiming a plan or an identity it does not have.
 */
export async function requireClassroomAccount(request: Request): Promise<Viewer> {
  const viewer = await resolveViewer(request)
  if (!viewer.username) {
    throw new ChessApiError(
      401,
      'CLASSROOM_SIGN_IN_REQUIRED',
      'برای استفاده از کلاس درس وارد حساب کاربری شوید.',
    )
  }
  return viewer
}
