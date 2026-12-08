'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

import { clearAllStoredSessions } from '@/lib/chess/session-storage'
import { clearClientEntitlements } from '@/lib/plans/client-entitlements'
import { PROFILE_USERNAME_STORAGE_KEY } from '@/lib/profile/constants'

/**
 * The "delete my account" area.
 *
 * Two steps on purpose: the button alone does nothing, and the request only
 * goes out when the username has been typed again. The server asks for the
 * same confirmation, so hiding the input cannot skip it.
 */
export function AccountDeletionPanel() {
  const [username, setUsername] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setUsername(localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? '')
  }, [])

  const submit = async () => {
    setSending(true)
    setError('')
    try {
      const response = await fetch('/api/profile/delete-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm }),
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null
        setError(payload?.error?.message ?? 'حذف حساب انجام نشد.')
        return
      }
      clearAllStoredSessions()
      clearClientEntitlements()
      localStorage.removeItem(PROFILE_USERNAME_STORAGE_KEY)
      window.location.assign('/')
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setSending(false)
    }
  }

  if (username === null) return null

  if (!username) {
    return (
      <p className="mt-2 text-xs leading-6 text-slate-400">
        برای حذف حساب باید وارد شده باشی. از صفحهٔ{' '}
        <Link href="/login" className="text-cyan-300 hover:text-cyan-200">
          ورود
        </Link>{' '}
        وارد شو.
      </p>
    )
  }

  return (
    <div className="mt-2" data-testid="account-deletion-panel">
      <p className="text-xs leading-6 text-slate-400">
        حساب «{username}» و اطلاعات پروفایل، همگام‌سازی، پازل و اتصال‌هایش حذف می‌شود.
        سابقهٔ بازی‌ها برای درستی تاریخچهٔ حریفان با نام «بازیکن حذف‌شده» نگه داشته می‌شود.
        این کار برگشت‌پذیر نیست.
      </p>

      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-3 rounded-full border border-[#7a3b3b] bg-[#2a1a1a] px-4 py-2 text-xs font-bold text-[#f0b4b4] transition hover:border-[#a34c4c] hover:text-[#ffd0d0]"
        >
          حذف حساب
        </button>
      ) : (
        <div className="mt-3 rounded-xl border border-[#5b2c2c] bg-[#1f1616] p-3">
          <label className="block text-xs text-slate-300">
            برای تأیید، نام کاربری‌ات را بنویس: <b className="text-slate-100">{username}</b>
            <input
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#4a2c2c] bg-[#151010] px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#a34c4c]"
              placeholder={username}
              dir="ltr"
            />
          </label>
          <label className="mt-2 flex items-start gap-2 text-xs leading-5 text-slate-400">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5"
            />
            می‌دانم که این کار برگشت‌پذیر نیست و دادهٔ حساب پاک می‌شود.
          </label>
          {error ? <p className="mt-2 text-xs text-[#f0b4b4]">{error}</p> : null}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void submit()}
              disabled={sending || !acknowledged || confirm.trim().length === 0}
              className="rounded-full bg-[#8f3d3d] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#a34c4c] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sending ? 'در حال حذف…' : 'حذف قطعی حساب'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setConfirm('')
                setAcknowledged(false)
                setError('')
              }}
              className="rounded-full px-3 py-2 text-xs text-slate-400 transition hover:text-slate-200"
            >
              انصراف
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
