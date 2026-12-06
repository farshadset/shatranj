import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { getAdminClubsData } from '@/lib/clubs/admin'
import { ClubError } from '@/lib/clubs/errors'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  try {
    return jsonResponse(await getAdminClubsData(), 200)
  } catch (error) {
    if (error instanceof ClubError) {
      return jsonResponse(
        { error: { code: error.code, message: error.message } },
        error.status,
      )
    }
    console.warn('[admin/clubs] unexpected read failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
