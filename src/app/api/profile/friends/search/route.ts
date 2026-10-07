import { asProfileApiError, getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore, saveProfileStore } from '@/lib/profile/persistence'

export async function GET(request: Request): Promise<Response> {
  try {
    const hydrationError = await hydrateProfileStore()
    if (hydrationError) {
      return hydrationError
    }

    const { searchParams } = new URL(request.url)
    const username = searchParams.get('username') ?? ''
    const query = searchParams.get('query') ?? ''

    const result = getUserStore().searchUsers({
      username,
      query,
    })

    return Response.json(result, { status: 200 })
  } catch (error: unknown) {
    const apiError = asProfileApiError(error)
    return Response.json(
      { error: { code: apiError.code, message: apiError.message } },
      { status: apiError.status }
    )
  }
}
