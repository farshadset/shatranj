'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ADMIN_SESSION_FLAG } from '@/lib/admin/client-flag'

/**
 * The sign-in form.
 *
 * Kept to a password field and a button on purpose. There is one administrator, the
 * password is already the whole of the check, and a form that also asked for a username
 * would be asking for something it does not use.
 */
export function AdminLogin({ nextPath }: { nextPath: string }) {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (isSubmitting) return

    setIsSubmitting(true)
    setError(null)

    try {
      const response = await fetch('/api/admin/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const payload = await response.json().catch(() => null)

      if (!response.ok) {
        setError(payload?.error?.message ?? 'ورود ناموفق بود.')
        setIsSubmitting(false)
        return
      }

      // Recorded for the navigation only. The cookie above is the actual permission, and
      // this flag cannot grant anything — it decides whether to draw the news link, and
      // middleware decides whether that link leads anywhere.
      localStorage.setItem(ADMIN_SESSION_FLAG, '1')

      // A full reload rather than a push: the server has to see the new cookie before the
      // news page will render, and a client-side navigation would ask for it without.
      window.location.assign(nextPath)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
      setIsSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#171717] bg-[radial-gradient(circle_at_50%_0%,rgba(47,106,102,0.18),transparent_55%)] px-4 text-[#f0f0f0]">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-6 shadow-[0_24px_80px_-32px_rgba(0,0,0,0.8)]"
        data-testid="admin-login-form"
      >
        <h1 className="text-lg font-black text-[#f0f0f0]">ورود ادمین</h1>
        <p className="mt-1 text-xs leading-6 text-[#9f9a92]">
          این بخش فقط برای مدیر سایت است.
        </p>

        <label className="mt-5 block text-xs font-bold text-[#b9b5ae]" htmlFor="admin-password">
          رمز عبور
        </label>
        <input
          id="admin-password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          data-testid="admin-password-input"
          className="mt-2 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-3 py-2 text-sm text-[#f0f0f0] outline-none transition-colors placeholder:text-[#6f6a63] focus:border-[#2F6A66]"
        />

        {error ? (
          <p className="mt-3 text-xs text-rose-300" data-testid="admin-login-error" role="alert">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={isSubmitting || password.length === 0}
          data-testid="admin-login-submit"
          className="mt-5 w-full rounded-[4px] bg-[#2F6A66] px-4 py-2 text-sm font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting ? 'در حال ورود…' : 'ورود'}
        </button>
      </form>
    </main>
  )
}