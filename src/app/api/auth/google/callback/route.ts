import { linkGoogleIdentityToProfile, signInWithGoogleIdentity } from '@/lib/auth/google-account'
import {
  exchangeGoogleCode,
  getGoogleOAuthConfig,
  GoogleAuthError,
  verifyGoogleIdToken,
} from '@/lib/auth/google-oauth'
import {
  clearGoogleAttemptCookie,
  consumeGoogleAttempt,
} from '@/lib/auth/oauth-state'
import { attachPlayerSession, isPlayerSessionConfigured } from '@/lib/auth/session'
import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import { safeNextPath } from '@/lib/admin/next-path'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, 'Cache-Control': 'no-store' },
  })
}

function withQuery(path: string, key: string, value: string): string {
  const [pathname, search = ''] = path.split('?', 2)
  const params = new URLSearchParams(search)
  params.set(key, value)
  return `${pathname}?${params.toString()}`
}

function failure(code: string): Response {
  const response = redirect(`/?tab=profile&auth_error=${encodeURIComponent(code)}`)
  response.headers.append('Set-Cookie', clearGoogleAttemptCookie())
  return response
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const providerError = url.searchParams.get('error')
  if (providerError) {
    const code = providerError === 'access_denied' ? 'google_denied' : 'google_failed'
    return failure(code)
  }

  const config = getGoogleOAuthConfig()
  if (!config) return failure('google_not_configured')
  // The start route checks this too; repeating it here keeps a secret rotated
  // between the two legs from finishing a sign-in with no session to show for it.
  if (!isPlayerSessionConfigured()) return failure('google_session')

  let attempt
  try {
    attempt = consumeGoogleAttempt(request, url.searchParams.get('state'))
  } catch (error) {
    if (error instanceof GoogleAuthError) return failure(error.code)
    return failure('google_state')
  }

  const code = url.searchParams.get('code')
  if (!code) return failure('google_failed')

  try {
    const idToken = await exchangeGoogleCode({
      code,
      codeVerifier: attempt.codeVerifier,
      redirectUri: attempt.redirectUri,
      config,
    })
    const identity = await verifyGoogleIdToken({
      idToken,
      config,
      nonce: attempt.nonce,
    })

    if (attempt.linkUsername) {
      // The attempt cookie is unsigned, so the session cookie is the boundary:
      // the Google account is attached only to the account signed in right now.
      const session = await playerSessionUsername(request)
      if (!session || session.trim().toLowerCase() !== attempt.linkUsername.trim().toLowerCase()) {
        return failure('google_session')
      }
      await linkGoogleIdentityToProfile(identity, session)
      const next = safeNextPath(attempt.next, '/?tab=profile')
      const response = redirect(withQuery(next, 'auth', 'google-linked'))
      response.headers.append('Set-Cookie', clearGoogleAttemptCookie())
      return response
    }

    const result = await signInWithGoogleIdentity(identity)

    const next = safeNextPath(attempt.next, '/?tab=profile')
    const response = redirect(withQuery(next, 'auth', 'google'))
    response.headers.append('Set-Cookie', clearGoogleAttemptCookie())
    return attachPlayerSession(response, result.username)
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      console.warn('[auth] google sign-in failed', { code: error.code })
      return failure(error.code)
    }
    console.warn('[auth] google sign-in failed', { code: 'google_failed' })
    return failure('google_failed')
  }
}
