import { expect, test } from '@playwright/test'

import { safeNextPath } from '../../src/lib/admin/next-path'
import { GoogleAuthError } from '../../src/lib/auth/google-oauth'
import {
  buildGoogleAuthorizationUrl,
  getGoogleOAuthConfig,
  verifyGoogleIdToken,
} from '../../src/lib/auth/google-oauth'
import {
  codeChallengeForVerifier,
  consumeGoogleAttempt,
  createGoogleAttempt,
  googleAttemptCookie,
  readGoogleAttempt,
} from '../../src/lib/auth/oauth-state'
import {
  PLAYER_SESSION_COOKIE,
  createPlayerToken,
  verifyPlayerToken,
} from '../../src/lib/auth/session'
import { guardPlayerSession } from '../../src/lib/auth/player-session-guard'
import {
  checkCredentialRateLimit,
  consumeRegistrationBudget,
  recordCredentialFailure,
  recordCredentialSuccess,
  tooManyRequests,
} from '../../src/lib/security/rate-limit'
import { interpretSiteverify, verifyRecaptcha } from '../../src/lib/security/recaptcha'
import { crossOriginRejection } from '../../src/lib/security/request-guards'

const baseAttempt = {
  next: '/?tab=profile',
  redirectUri: 'https://chillichess.ir/api/auth/google/callback',
}

test.describe('google oauth attempt state', () => {
  test('the callback cookie round-trips and only the matching state is accepted', () => {
    const attempt = createGoogleAttempt(baseAttempt)
    const request = new Request('https://chillichess.ir/api/auth/google/callback', {
      headers: { cookie: googleAttemptCookie(attempt) },
    })

    expect(readGoogleAttempt(request)?.state).toBe(attempt.state)
    expect(consumeGoogleAttempt(request, attempt.state).codeVerifier).toBe(
      attempt.codeVerifier,
    )

    expect(() => consumeGoogleAttempt(request, 'not-the-state')).toThrow(GoogleAuthError)
    try {
      consumeGoogleAttempt(request, 'not-the-state')
    } catch (error) {
      expect((error as GoogleAuthError).code).toBe('google_state')
    }
  })

  test('an attempt older than its ten minute lifetime is refused', () => {
    const attempt = createGoogleAttempt({ ...baseAttempt, now: Date.now() - 601_000 })
    const request = new Request('https://chillichess.ir/api/auth/google/callback', {
      headers: { cookie: googleAttemptCookie(attempt) },
    })

    expect(() => consumeGoogleAttempt(request, attempt.state)).toThrow(GoogleAuthError)
  })

  test('the PKCE challenge is the S256 of the stored verifier', () => {
    const attempt = createGoogleAttempt(baseAttempt)
    expect(attempt.codeChallenge).toBe(codeChallengeForVerifier(attempt.codeVerifier))
    expect(attempt.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})

test.describe('google authorization request', () => {
  test('carries the OIDC parameters Google needs, including PKCE and a nonce', () => {
    const url = new URL(
      buildGoogleAuthorizationUrl({
        config: { clientId: 'client-id', clientSecret: 'secret', redirectUri: null },
        redirectUri: baseAttempt.redirectUri,
        state: 'state-value',
        codeChallenge: 'challenge-value',
        nonce: 'nonce-value',
      }),
    )

    expect(url.origin).toBe('https://accounts.google.com')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('openid email profile')
    expect(url.searchParams.get('client_id')).toBe('client-id')
    expect(url.searchParams.get('redirect_uri')).toBe(baseAttempt.redirectUri)
    expect(url.searchParams.get('state')).toBe('state-value')
    expect(url.searchParams.get('nonce')).toBe('nonce-value')
    expect(url.searchParams.get('code_challenge')).toBe('challenge-value')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.toString()).not.toContain('secret')
  })

  test('a half-configured client is treated as not configured', () => {
    const previousId = process.env.GOOGLE_CLIENT_ID
    const previousSecret = process.env.GOOGLE_CLIENT_SECRET
    process.env.GOOGLE_CLIENT_ID = 'client-id'
    delete process.env.GOOGLE_CLIENT_SECRET

    try {
      expect(getGoogleOAuthConfig()).toBeNull()
    } finally {
      if (previousId === undefined) delete process.env.GOOGLE_CLIENT_ID
      else process.env.GOOGLE_CLIENT_ID = previousId
      if (previousSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET
      else process.env.GOOGLE_CLIENT_SECRET = previousSecret
    }
  })
})

test.describe('google id token verification', () => {
  const config = {
    clientId: 'test-client',
    clientSecret: 'test-secret',
    redirectUri: null,
  }
  const claims = {
    iss: 'https://accounts.google.com',
    aud: 'test-client',
    sub: 'google-sub',
    email: 'user@example.com',
    email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: 'test-nonce',
    name: 'Test User',
    picture: 'https://example.com/a.png',
  }
  const token = (() => {
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test' }),
    ).toString('base64url')
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
    return `${header}.${body}.c2ln`
  })()

  function mockFetch(tokeninfo: Record<string, unknown>) {
    return (async (input: unknown) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input instanceof Request
              ? input.url
              : String(input)
      if (url.includes('/tokeninfo')) {
        return new Response(JSON.stringify(tokeninfo), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('forbidden', { status: 403 })
    }) as typeof fetch
  }

  test('tokeninfo verifies the token when the JWKS endpoint is blocked', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = mockFetch({ ...claims, email_verified: 'true' })
    try {
      expect(
        await verifyGoogleIdToken({ idToken: token, config, nonce: 'test-nonce' }),
      ).toEqual({
        subject: 'google-sub',
        email: 'user@example.com',
        emailVerified: true,
        displayName: 'Test User',
        avatarUrl: 'https://example.com/a.png',
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('tokeninfo still refuses an unverified email', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = mockFetch({ ...claims, email_verified: 'false' })
    try {
      await expect(
        verifyGoogleIdToken({ idToken: token, config, nonce: 'test-nonce' }),
      ).rejects.toMatchObject({ code: 'google_email_unverified' })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

test.describe('player session cookie', () => {
  const previousSecret = process.env.AUTH_SESSION_SECRET

  test.beforeAll(() => {
    process.env.AUTH_SESSION_SECRET = 'test-session-secret'
  })

  test.afterAll(() => {
    if (previousSecret === undefined) delete process.env.AUTH_SESSION_SECRET
    else process.env.AUTH_SESSION_SECRET = previousSecret
  })

  test('a token names its username and a tampered one does not', async () => {
    const token = await createPlayerToken('ali')
    expect(token).not.toBeNull()
    expect(await verifyPlayerToken(token)).toBe('ali')

    const parts = token!.split('.')
    const tampered = `${parts[0]}.${Buffer.from('sara').toString('base64url')}.${parts[2]}`
    expect(await verifyPlayerToken(tampered)).toBeNull()
    expect(await verifyPlayerToken('not-a-token')).toBeNull()
  })

  test('an expired token is refused', async () => {
    const token = await createPlayerToken('ali', Date.now() - 31 * 24 * 60 * 60 * 1000)
    expect(token).not.toBeNull()
    expect(await verifyPlayerToken(token)).toBeNull()
  })
})

test.describe('reCAPTCHA siteverify interpretation', () => {
  const input = { action: 'login' as const, minimumScore: 0.5, hostname: null }

  test('a passing score and matching action are accepted', () => {
    expect(interpretSiteverify({ success: true, score: 0.9, action: 'login' }, input)).toEqual({
      ok: true,
      score: 0.9,
    })
  })

  test('a score below the threshold is refused', () => {
    const verdict = interpretSiteverify({ success: true, score: 0.3, action: 'login' }, input)
    expect(verdict.ok).toBe(false)
    expect(verdict.code).toBe('CAPTCHA_FAILED')
  })

  test('a token minted for another action or hostname is refused', () => {
    expect(
      interpretSiteverify({ success: true, score: 0.9, action: 'register' }, input).ok,
    ).toBe(false)
    expect(
      interpretSiteverify(
        { success: true, score: 0.9, action: 'login', hostname: 'evil.example' },
        { ...input, hostname: 'chillichess.ir' },
      ).ok,
    ).toBe(false)
  })

  test('a replayed token explains that the page should be refreshed', () => {
    const verdict = interpretSiteverify(
      { success: false, 'error-codes': ['timeout-or-duplicate'] },
      input,
    )
    expect(verdict.ok).toBe(false)
    expect(verdict.message).toContain('منقضی')
  })

  test('without a secret the check is skipped rather than failed', async () => {
    const previous = process.env.RECAPTCHA_SECRET_KEY
    delete process.env.RECAPTCHA_SECRET_KEY
    try {
      expect(await verifyRecaptcha({ token: undefined, action: 'login' })).toEqual({
        ok: true,
        skipped: true,
      })
    } finally {
      if (previous !== undefined) process.env.RECAPTCHA_SECRET_KEY = previous
    }
  })

  test('with a secret but no token the request is refused before calling Google', async () => {
    const previous = process.env.RECAPTCHA_SECRET_KEY
    process.env.RECAPTCHA_SECRET_KEY = 'test-secret'
    try {
      const verdict = await verifyRecaptcha({ token: '  ', action: 'login' })
      expect(verdict.ok).toBe(false)
      expect(verdict.code).toBe('CAPTCHA_REQUIRED')
    } finally {
      if (previous === undefined) delete process.env.RECAPTCHA_SECRET_KEY
      else process.env.RECAPTCHA_SECRET_KEY = previous
    }
  })
})

test.describe('credential request guards', () => {
  test('a cross-site request is rejected', () => {
    const request = new Request('https://chillichess.ir/api/profile?action=login', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    expect(crossOriginRejection(request)?.status).toBe(403)
  })

  test('an origin naming another host is rejected', () => {
    const request = new Request('https://chillichess.ir/api/profile?action=login', {
      method: 'POST',
      headers: { origin: 'https://evil.example', host: 'chillichess.ir' },
    })
    expect(crossOriginRejection(request)?.status).toBe(403)
  })

  test('same-origin requests and originless clients (curl, tests) pass', () => {
    const sameOrigin = new Request('https://chillichess.ir/api/profile?action=login', {
      method: 'POST',
      headers: { origin: 'https://chillichess.ir', host: 'chillichess.ir' },
    })
    const originless = new Request('https://chillichess.ir/api/profile?action=login', {
      method: 'POST',
    })
    expect(crossOriginRejection(sameOrigin)).toBeNull()
    expect(crossOriginRejection(originless)).toBeNull()
  })
})

test.describe('player session guard', () => {
  test('the session must name the actor in the body', async () => {
    const previous = process.env.AUTH_SESSION_SECRET
    process.env.AUTH_SESSION_SECRET = 'test-session-secret'
    try {
      const token = await createPlayerToken('ali')
      expect(token).not.toBeNull()
      const request = new Request('https://chillichess.ir/api/profile?action=friend-request', {
        method: 'POST',
        headers: { cookie: `${PLAYER_SESSION_COOKIE}=${token}` },
      })

      expect(await guardPlayerSession(request, 'ALI', { mutation: true })).toBeNull()
      expect((await guardPlayerSession(request, 'sara', { mutation: true }))?.status).toBe(403)

      const noSession = new Request('https://chillichess.ir/api/profile?action=friend-request', {
        method: 'POST',
      })
      expect((await guardPlayerSession(noSession, 'ali', { mutation: true }))?.status).toBe(401)
    } finally {
      if (previous === undefined) delete process.env.AUTH_SESSION_SECRET
      else process.env.AUTH_SESSION_SECRET = previous
    }
  })

  test('a cross-site write is refused even when the cookie is valid', async () => {
    const previous = process.env.AUTH_SESSION_SECRET
    process.env.AUTH_SESSION_SECRET = 'test-session-secret'
    try {
      const token = await createPlayerToken('ali')
      const request = new Request('https://chillichess.ir/api/profile?action=friend-request', {
        method: 'POST',
        headers: {
          cookie: `${PLAYER_SESSION_COOKIE}=${token}`,
          origin: 'https://evil.example',
          host: 'chillichess.ir',
        },
      })
      const response = await guardPlayerSession(request, 'ali', { mutation: true })
      expect(response?.status).toBe(403)
      expect(await response?.json()).toMatchObject({ error: { code: 'CROSS_ORIGIN' } })
    } finally {
      if (previous === undefined) delete process.env.AUTH_SESSION_SECRET
      else process.env.AUTH_SESSION_SECRET = previous
    }
  })
})

test.describe('credential rate limits', () => {
  const requestFrom = (ip: string) =>
    new Request('https://chillichess.ir/api/profile?action=login', {
      method: 'POST',
      headers: { 'x-real-ip': ip },
    })

  test('five failures for one name block that name, and success clears it', async () => {
    const input = { scope: 'login' as const, request: requestFrom('203.0.113.10'), username: 'victim' }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(checkCredentialRateLimit(input).allowed).toBe(true)
      recordCredentialFailure(input)
    }

    const blocked = checkCredentialRateLimit(input)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0)
    const response = tooManyRequests(blocked)
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await response.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })

    recordCredentialSuccess(input)
    expect(checkCredentialRateLimit(input).allowed).toBe(true)
  })

  test('registration budget stops a scripted flood and reports Retry-After', async () => {
    const input = { scope: 'register' as const, request: requestFrom('203.0.113.11') }
    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect(consumeRegistrationBudget(input).allowed).toBe(true)
    }
    const blocked = consumeRegistrationBudget(input)
    expect(blocked.allowed).toBe(false)
    const response = tooManyRequests(blocked)
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0)
  })
})

test.describe('post sign-in redirect', () => {
  test('only a path on this site is followed', () => {
    expect(safeNextPath('/?tab=profile', '/')).toBe('/?tab=profile')
    expect(safeNextPath('/news/hello', '/')).toBe('/news/hello')
    expect(safeNextPath('//evil.example', '/')).toBe('/')
    expect(safeNextPath('/\\evil.example', '/')).toBe('/')
    expect(safeNextPath('https://evil.example', '/')).toBe('/')
    expect(safeNextPath(null, '/')).toBe('/')
  })
})
