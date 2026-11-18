'use client'

import { useCallback, useEffect, useState } from 'react'
import { base64urlToBuffer, bufferToBase64url } from '@/components/admin/passkey-utils'

type Passkey = {
  id: string
  device_name: string | null
  created_at: string
  last_used_at: string | null
}

type CreationOptions = {
  challenge: string
  user: { id: string; name: string; displayName: string }
  excludeCredentials?: Array<{ id: string; type: string; transports?: string[] }>
  [key: string]: unknown
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value))
  } catch {
    return value
  }
}

function messageFor(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'عملیات لغو شد یا زمان آن تمام شد.'
    if (error.name === 'InvalidStateError') return 'این اثر انگشت قبلاً روی همین دستگاه ثبت شده است.'
    if (error.name === 'NotSupportedError') return 'این دستگاه از اثر انگشت پشتیبانی نمی‌کند.'
  }
  if (error instanceof Error && error.message) return error.message
  return 'عملیات ناموفق بود.'
}

export function AdminSettings() {
  return (
    <div className="space-y-4" data-testid="admin-settings">
      <PasswordCard />
      <PasskeysCard />
    </div>
  )
}

function PasswordCard() {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setError(null)
    setSuccess(null)

    if (newPassword !== confirmPassword) {
      setError('تکرار رمز جدید مطابقت ندارد.')
      return
    }

    setBusy(true)
    try {
      const response = await fetch('/api/admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'تغییر رمز ناموفق بود.')
        return
      }

      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setSuccess('رمز عوض شد. از این پس رمز جدید پذیرفته می‌شود.')
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <h2 className="text-sm font-bold">رمز عبور ادمین</h2>
      <p className="mt-1 text-xs leading-6 text-slate-400">
        تا پیش از اولین تغییر، رمز از <code className="text-cyan-300">ADMIN_PASSWORD</code> خوانده
        می‌شود. بعد از آن، رمز ذخیره‌شده در دیتابیس معتبر است. سشن‌های باز دیگر حداکثر تا ۱۲ ساعت
        معتبر می‌مانند. اگر رمز ذخیره‌شده را فراموش کردید، ردیف{' '}
        <code className="text-cyan-300">admin_credentials</code> را پاک کنید تا{' '}
        <code className="text-cyan-300">ADMIN_PASSWORD</code> دوباره معتبر شود.
      </p>

      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="block text-xs text-slate-400">
          رمز فعلی
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
          />
        </label>
        <label className="block text-xs text-slate-400">
          رمز جدید
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
          />
        </label>
        <label className="block text-xs text-slate-400">
          تکرار رمز جدید
          <input
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
          />
        </label>

        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={busy || currentPassword.length === 0 || newPassword.length < 8 || mismatch}
            className="rounded-xl bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'در حال ذخیره…' : 'تغییر رمز'}
          </button>
        </div>
      </form>

      {mismatch ? (
        <p className="mt-3 text-xs text-amber-300" role="alert">
          تکرار رمز جدید مطابقت ندارد.
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="mt-3 text-xs text-emerald-300" role="status">
          {success}
        </p>
      ) : null}
    </section>
  )
}

function PasskeysCard() {
  const [passkeys, setPasskeys] = useState<Passkey[]>([])
  const [deviceName, setDeviceName] = useState('')
  const [loading, setLoading] = useState(true)
  const [registering, setRegistering] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  const loadPasskeys = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/admin/webauthn/passkeys')
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error?.message ?? 'فهرست خوانده نشد.')
      setPasskeys(payload?.passkeys ?? [])
      setError(null)
    } catch (loadError) {
      setError(messageFor(loadError))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPasskeys()
  }, [loadPasskeys])

  async function register(event: React.FormEvent) {
    event.preventDefault()
    if (registering) return
    setError(null)
    setSuccess(null)
    setRegistering(true)

    try {
      if (!window.PublicKeyCredential) {
        throw new Error('این مرورگر از اثر انگشت پشتیبانی نمی‌کند.')
      }

      const optionsResponse = await fetch('/api/admin/webauthn/register/options')
      const payload = await optionsResponse.json().catch(() => null)
      if (!optionsResponse.ok) {
        throw new Error(payload?.error?.message ?? 'گزینه‌های ثبت آماده نشد.')
      }

      const { options, challengeToken } = payload as {
        options: CreationOptions
        challengeToken: string
      }

      const publicKey: PublicKeyCredentialCreationOptions = {
        ...(options as unknown as PublicKeyCredentialCreationOptions),
        challenge: base64urlToBuffer(options.challenge),
        user: { ...options.user, id: base64urlToBuffer(options.user.id) },
        excludeCredentials: (options.excludeCredentials ?? []).map((credential) => ({
          ...credential,
          id: base64urlToBuffer(credential.id),
          type: 'public-key' as const,
          transports: (credential.transports ?? []) as AuthenticatorTransport[],
        })),
      }

      const credential = (await navigator.credentials.create({
        publicKey,
      })) as PublicKeyCredential | null
      if (!credential) throw new Error('اثر انگشتی ساخته نشد.')

      const attestation = credential.response as AuthenticatorAttestationResponse
      const verify = await fetch('/api/admin/webauthn/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credential: {
            id: credential.id,
            rawId: bufferToBase64url(credential.rawId),
            type: credential.type,
            response: {
              attestationObject: bufferToBase64url(attestation.attestationObject),
              clientDataJSON: bufferToBase64url(attestation.clientDataJSON),
              transports: attestation.getTransports ? attestation.getTransports() : [],
            },
          },
          challengeToken,
          deviceName: deviceName.trim(),
        }),
      })

      if (!verify.ok) {
        const failure = await verify.json().catch(() => null)
        throw new Error(failure?.error?.message ?? 'ثبت اثر انگشت تأیید نشد.')
      }

      setDeviceName('')
      setSuccess('اثر انگشت ثبت شد. بار بعد می‌توانید از صفحهٔ ورود با آن وارد شوید.')
      await loadPasskeys()
    } catch (registerError) {
      setError(messageFor(registerError))
    } finally {
      setRegistering(false)
    }
  }

  async function remove(passkey: Passkey) {
    if (deleting) return
    if (!window.confirm('این اثر انگشت حذف شود؟')) return

    setDeleting(passkey.id)
    setError(null)
    setSuccess(null)
    try {
      const response = await fetch(
        `/api/admin/webauthn/passkeys?id=${encodeURIComponent(passkey.id)}`,
        { method: 'DELETE' },
      )
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error?.message ?? 'حذف ناموفق بود.')
      setSuccess('اثر انگشت حذف شد.')
      await loadPasskeys()
    } catch (removeError) {
      setError(messageFor(removeError))
    } finally {
      setDeleting(null)
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <h2 className="text-sm font-bold">ورود با اثر انگشت / Face ID</h2>
      <p className="mt-1 text-xs leading-6 text-slate-400">
        هر دستگاه می‌تواند یک اثر انگشت ثبت کند. پس از ثبت، در صفحهٔ ورود ادمین دکمهٔ «ورود با اثر
        انگشت» فعال می‌شود.
      </p>

      <form onSubmit={register} className="mt-4 flex flex-wrap items-end gap-2">
        <label className="min-w-[12rem] flex-1 text-xs text-slate-400">
          نام دستگاه (اختیاری)
          <input
            value={deviceName}
            onChange={(event) => setDeviceName(event.target.value)}
            maxLength={80}
            placeholder="مثلاً لپ‌تاپ من"
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
          />
        </label>
        <button
          type="submit"
          disabled={registering}
          className="rounded-xl bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {registering ? 'در حال ثبت…' : 'ثبت اثر انگشت این دستگاه'}
        </button>
      </form>

      {error ? (
        <p className="mt-3 text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="mt-3 text-xs text-emerald-300" role="status">
          {success}
        </p>
      ) : null}

      <div className="mt-5 divide-y divide-slate-800 rounded-xl border border-slate-800">
        {loading ? (
          <p className="p-4 text-xs text-slate-400">در حال خواندن…</p>
        ) : passkeys.length === 0 ? (
          <p className="p-4 text-xs text-slate-400">هنوز اثر انگشتی ثبت نشده است.</p>
        ) : (
          passkeys.map((passkey) => (
            <div
              key={passkey.id}
              className="flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="text-sm font-bold text-slate-200">
                  {passkey.device_name || 'اثر انگشت دستگاه'}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  ثبت: {formatDate(passkey.created_at)} · آخرین استفاده:{' '}
                  {formatDate(passkey.last_used_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => remove(passkey)}
                disabled={deleting === passkey.id}
                className="rounded-xl border border-rose-700/60 px-3 py-2 text-xs font-bold text-rose-300 transition hover:border-rose-500 disabled:opacity-50"
              >
                {deleting === passkey.id ? 'در حال حذف…' : 'حذف'}
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  )
}
