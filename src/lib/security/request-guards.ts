/**
 * Cheap guards for the endpoints that take credentials.
 *
 * The app authenticates with a body username rather than a bearer token, so a
 * cross-site form post would otherwise be accepted. Comparing `Origin` with `Host`
 * and rejecting `Sec-Fetch-Site: cross-site` stops the browser-driven version
 * without breaking curl or the existing tests, which send no `Origin` at all.
 */

export function crossOriginRejection(request: Request): Response | null {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return forbidden()
  }

  const origin = request.headers.get('origin')
  if (!origin) return null

  let originHost: string
  try {
    originHost = new URL(origin).host
  } catch {
    return forbidden()
  }

  const host = request.headers.get('host')?.trim() ?? ''
  if (!host || originHost !== host) {
    return forbidden()
  }
  return null
}

function forbidden(): Response {
  return Response.json(
    {
      error: {
        code: 'CROSS_ORIGIN',
        message: 'این درخواست از مبدأ مجاز ارسال نشده است.',
      },
    },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}

export function clientIp(request: Request): string | undefined {
  const real = request.headers.get('x-real-ip')?.trim()
  if (real) return real
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || undefined
}
