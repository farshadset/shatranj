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
    <main className="flex min-h-screen items-center justify-center bg-[#080D1E] px-4 text-slate-100">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/60 p-6"
        data-testid="admin-login-form"
      >
        <h1 className="text-lg font-bold text-slate-100">ورود ادمین</h1>
        <p className="mt-1 text-xs leading-6 text-slate-400">
          این بخش فقط برای مدیر سایت است.
        </p>

        <label className="mt-5 block text-xs font-medium text-slate-400" htmlFor="admin-password">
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
          className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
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
          className="mt-5 w-full rounded-xl bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting ? 'در حال ورود…' : 'ورود'}
        </button>
      </form>
    </main>
  )
}