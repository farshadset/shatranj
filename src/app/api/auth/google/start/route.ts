import {
  buildGoogleAuthorizationUrl,
  getGoogleOAuthConfig,
  resolveGoogleRedirectUri,
} from '@/lib/auth/google-oauth'
import { createGoogleAttempt, googleAttemptCookie } from '@/lib/auth/oauth-state'
import { isPlayerSessionConfigured } from '@/lib/auth/session'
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

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const config = getGoogleOAuthConfig()
  if (!config || !isPlayerSessionConfigured()) {
    return redirect('/?tab=profile&auth_error=google_not_configured')
  }

  // "Add Gmail" from inside the app: the identity gets attached to the account
  // that is signed in now, checked again against the session at the callback.
  let linkUsername: string | undefined
  if (url.searchParams.get('intent') === 'link') {
    const session = await playerSessionUsername(request)
    if (!session) {
      return redirect('/?tab=profile&auth_error=google_session')
    }
    linkUsername = session
  }

  const next = safeNextPath(url.searchParams.get('next'), '/?tab=profile')
  const redirectUri = resolveGoogleRedirectUri(request, config)
  const attempt = createGoogleAttempt({ next, redirectUri, linkUsername })
  const authorizationUrl = buildGoogleAuthorizationUrl({
    config,
    redirectUri,
    state: attempt.state,
    codeChallenge: attempt.codeChallenge,
    nonce: attempt.nonce,
  })

  const response = redirect(authorizationUrl)
  response.headers.append('Set-Cookie', googleAttemptCookie(attempt))
  return response
}
