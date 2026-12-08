/**
 * Password signup is closed in production.
 *
 * The signup form is gone from the site: new accounts come from a verified
 * phone number (or Google). The endpoint stays for local development and the
 * E2E suites, which create hundreds of users this way, but a production server
 * refuses it unless ALLOW_PASSWORD_SIGNUP=1 is set deliberately.
 */
export function passwordSignupRefusal(): Response | null {
  if (process.env.NODE_ENV !== 'production') return null
  if (process.env.ALLOW_PASSWORD_SIGNUP === '1') return null
  return Response.json(
    {
      error: {
        code: 'PASSWORD_SIGNUP_DISABLED',
        message: 'ثبت‌نام با رمز عبور غیرفعال است؛ با شماره موبایل ثبت‌نام کنید.',
      },
    },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}
