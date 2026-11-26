import type { RecaptchaAction } from '@/lib/security/recaptcha'
import { verifyRecaptcha } from '@/lib/security/recaptcha'
import { clientIp, crossOriginRejection } from '@/lib/security/request-guards'

/**
 * The one place a password login or registration is allowed to proceed.
 *
 * Returns a ready-to-return `Response` when the request should be refused, or
 * `null` when both the origin and the CAPTCHA check pass. Keeping this in a helper
 * means the two profile entry points cannot drift apart.
 */
export async function guardCredentialAuth(
  request: Request,
  body: { captchaToken?: unknown },
  action: RecaptchaAction,
): Promise<Response | null> {
  const crossOrigin = crossOriginRejection(request)
  if (crossOrigin) return crossOrigin

  const verdict = await verifyRecaptcha({
    token: typeof body.captchaToken === 'string' ? body.captchaToken : undefined,
    action,
    remoteIp: clientIp(request),
  })
  if (verdict.ok) return null

  return Response.json(
    {
      error: {
        code: verdict.code ?? 'CAPTCHA_FAILED',
        message: verdict.message ?? 'تأیید امنیتی ناموفق بود. دوباره تلاش کنید.',
      },
    },
    {
      status: verdict.status ?? 400,
      headers: { 'Cache-Control': 'no-store' },
    },
  )
}
