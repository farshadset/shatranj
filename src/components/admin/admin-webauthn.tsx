'use client'

import { useState } from 'react'
import { ADMIN_SESSION_FLAG } from '@/lib/admin/client-flag'
import { base64urlToBuffer, bufferToBase64url } from '@/components/admin/passkey-utils'

type AuthOptions = {
  challenge: string
  allowCredentials?: Array<{ id: string; type: string; transports?: string[] }>
  [key: string]: unknown
}

function messageFor(error: unknown): string {
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'زمان ورود تمام شد یا عملیات لغو شد.'
  }
  if (error instanceof Error && error.message) return error.message
  return 'ورود با اثر انگشت ناموفق بود.'
}

/**
 * Signing in with a passkey already registered from the settings page.
 *
 * Registration used to live here, on the signed-out page, behind a route that required a
 * signed-in cookie — a door that could only be opened from its own far side. It now
 * belongs to `/admin/settings`, where the administrator is signed in by definition.
 */
export function AdminWebAuthn() {
  const [status, setStatus] = useState<string>('')
  const [loading, setLoading] = useState(false)

  async function signIn() {
    if (loading) return
    setLoading(true)
    setStatus('')

    try {
      const response = await fetch('/api/admin/webauthn/auth/options')
      if (!response.ok) throw new Error('گزینه‌های ورود آماده نشد.')
      const { options, challengeToken } = (await response.json()) as {
        options: AuthOptions
        challengeToken: string
      }

      if (!options.allowCredentials || options.allowCredentials.length === 0) {
        setStatus('هنوز اثر انگشتی ثبت نشده است؛ اول با رمز وارد شوید و از تنظیمات ثبت کنید.')
        return
      }

      const publicKey: PublicKeyCredentialRequestOptions = {
        ...(options as unknown as PublicKeyCredentialRequestOptions),
        challenge: base64urlToBuffer(options.challenge),
        allowCredentials: options.allowCredentials.map((credential) => ({
          ...credential,
          id: base64urlToBuffer(credential.id),
          type: 'public-key' as const,
          transports: (credential.transports ?? []) as AuthenticatorTransport[],
        })),
      }

      const credential = (await navigator.credentials.get({
        publicKey,
      })) as PublicKeyCredential | null
      if (!credential) throw new Error('اثر انگشتی انتخاب نشد.')

      const assertion = credential.response as AuthenticatorAssertionResponse
      const verify = await fetch('/api/admin/webauthn/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credential: {
            id: credential.id,
            rawId: bufferToBase64url(credential.rawId),
            type: credential.type,
            response: {
              authenticatorData: bufferToBase64url(assertion.authenticatorData),
              clientDataJSON: bufferToBase64url(assertion.clientDataJSON),
              signature: bufferToBase64url(assertion.signature),
              userHandle: assertion.userHandle
                ? bufferToBase64url(assertion.userHandle)
                : null,
            },
          },
          challengeToken,
        }),
      })

      if (!verify.ok) {
        const payload = await verify.json().catch(() => null)
        throw new Error(payload?.error?.message ?? 'ورود با اثر انگشت تأیید نشد.')
      }

      localStorage.setItem(ADMIN_SESSION_FLAG, '1')
      setStatus('ورود موفق؛ در حال بازکردن پنل…')
      window.location.reload()
    } catch (error) {
      setStatus(messageFor(error))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/95 p-4 shadow-lg">
      <h2 className="text-sm font-bold">ورود با اثر انگشت / Face ID</h2>
      <p className="mt-1 text-xs text-slate-400">
        اگر قبلاً از تنظیمات پنل اثر انگشت ثبت کرده‌اید، از این‌جا وارد شوید.
      </p>
      <button
        type="button"
        onClick={signIn}
        disabled={loading}
        data-testid="admin-passkey-signin"
        className="mt-3 w-full rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 disabled:opacity-50"
      >
        {loading ? 'در حال بررسی…' : 'ورود با اثر انگشت'}
      </button>
      {status ? (
        <p className="mt-2 text-xs leading-6 text-slate-300" role="status">
          {status}
        </p>
      ) : null}
    </div>
  )
}
