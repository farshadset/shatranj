export type JsonRecord = Record<string, unknown>

export function apiError(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { 'Cache-Control': 'no-store' } },
  )
}

export function apiJson(payload: unknown, status = 200): Response {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function readJsonObject(request: Request): Promise<JsonRecord | Response> {
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return apiError(400, 'INVALID_JSON', 'بدنه درخواست باید یک شیء JSON باشد.')
    }
    return parsed as JsonRecord
  } catch {
    return apiError(400, 'INVALID_JSON', 'بدنه درخواست JSON معتبر نیست.')
  }
}
