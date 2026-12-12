'use client'

import { useEffect, useState } from 'react'
import { base64urlToBuffer, bufferToBase64url } from '@/components/admin/passkey-utils'
import { ROLE_LABELS, type AdminRole } from '@/lib/admin/permissions'

type CreationOptions = {
  challenge: string
  user: { id: string; name: string; displayName: string }
  excludeCredentials?: Array<{ id: string; type: string; transports?: string[] }>
  [key: string]: unknown
}

function messageFor(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'عملیات لغو شد یا زمان آن تمام شد.'
    if (error.name === 'InvalidStateError') return 'این دستگاه قبلاً برای همین حساب ثبت شده است.'
    if (error.name === 'NotSupportedError') return 'این دستگاه از ورود با اثر انگشت پشتیبانی نمی‌کند.'
  }
  if (error instanceof Error && error.message) return error.message
  return 'ثبت دستگاه ناموفق بود.'
}

function formatTime(value: string | null): string {
  if (!value) return '—'
  try {
    return new Intl.DateTimeFormat('fa-IR', { timeStyle: 'short' }).format(new Date(value))
  } catch {
    return value
  }
}

export function AdminJoin({
  token,
  username,
  displayName,
  role,
  expiresAt,
}: {
  token: string
  username: string
  displayName: string | null
  role: AdminRole
  expiresAt: string
}) {
  const [stage, setStage] = useState<'ready' | 'working' | 'code' | 'active'>('ready')
  const [deviceName, setDeviceName] = useState('')
  const [activationCode, setActivationCode] = useState<string | null>(null)
  const [codeExpiresAt, setCodeExpiresAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  const supported = typeof window !== 'undefined' && Boolean(window.PublicKeyCredential)

  useEffect(() => {
    if (!activationCode) return
    // The code is shown once and never retrievable again; copying is an explicit action
    // rather than something the page does behind the administrator's back.
    setStatusNote(null)
  }, [activationCode])

  async function createAccount() {
    if (stage === 'working') return
    setError(null)
    setStage('working')

    try {
      if (!supported) throw new Error('این مرورگر از اثر انگشت پشتیبانی نمی‌کند.')

      const optionsResponse = await fetch('/api/admin/join/register/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      const payload = await optionsResponse.json().catch(() => null)
      if (!optionsResponse.ok) {
        throw new Error(payload?.error?.message ?? 'آماده‌سازی ثبت دستگاه ناموفق بود.')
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

      const credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null
      if (!credential) throw new Error('دستگاهی انتخاب نشد.')

      const attestation = credential.response as AuthenticatorAttestationResponse
      const verify = await fetch('/api/admin/join/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          challengeToken,
          deviceName: deviceName.trim(),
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
        }),
      })

      const result = await verify.json().catch(() => null)
      if (!verify.ok) {
        throw new Error(result?.error?.message ?? 'ثبت دستگاه تأیید نشد.')
      }

      setActivationCode(result.activationCode as string)
      setCodeExpiresAt(result.codeExpiresAt as string)
      setStage('code')
    } catch (createError) {
      setError(messageFor(createError))
      setStage('ready')
    }
  }

  async function checkStatus() {
    if (checking) return
    setChecking(true)
    setStatusNote(null)
    try {
      const response = await fetch('/api/admin/join/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.error?.message ?? 'وضعیت خوانده نشد.')
      if (payload?.status === 'active') {
        setStage('active')
      } else if (payload?.status === 'disabled') {
        setStatusNote('این حساب غیرفعال شده است؛ با سوپر ادمین تماس بگیرید.')
      } else {
        setStatusNote('هنوز تأیید نشده است. کد ۶ رقمی را به سوپر ادمین بدهید.')
      }
    } catch (checkError) {
      setStatusNote(messageFor(checkError))
    } finally {
      setChecking(false)
    }
  }

  async function copyCode() {
    if (!activationCode) return
    try {
      await navigator.clipboard.writeText(activationCode)
      setStatusNote('کد کپی شد.')
    } catch {
      setStatusNote('مرورگر اجازهٔ کپی نداد؛ کد را دستی یادداشت کنید.')
    }
  }

  return (
    <main
      dir="rtl"
      data-testid="admin-join"
      className="flex min-h-screen items-center justify-center bg-[#171717] bg-[radial-gradient(circle_at_50%_0%,rgba(47,106,102,0.18),transparent_55%)] px-4 py-8 text-[#f0f0f0]"
    >
      <div className="w-full max-w-md rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-6 shadow-[0_24px_80px_-32px_rgba(0,0,0,0.8)]">
        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#9f9a92]">
          دعوت سوپر ادمین
        </p>
        <h1 className="mt-2 text-lg font-black text-[#f0f0f0]">ساخت حساب ادمین</h1>

        <dl className="mt-4 space-y-1.5 rounded-[4px] border border-[#3f3b38] bg-[#262626] p-3 text-xs">
          <div className="flex justify-between gap-3">
            <dt className="text-[#9f9a92]">نام کاربری</dt>
            <dd className="font-bold text-[#f0f0f0]" dir="ltr">
              {username}
            </dd>
          </div>
          {displayName ? (
            <div className="flex justify-between gap-3">
              <dt className="text-[#9f9a92]">نام نمایشی</dt>
              <dd className="text-[#f0f0f0]">{displayName}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-3">
            <dt className="text-[#9f9a92]">نقش</dt>
            <dd className="text-[#f0f0f0]">{ROLE_LABELS[role]}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-[#9f9a92]">اعتبار لینک</dt>
            <dd className="text-[#f0f0f0]">{formatTime(expiresAt)}</dd>
          </div>
        </dl>

        {stage === 'ready' || stage === 'working' ? (
          <>
            <p className="mt-4 text-xs leading-6 text-[#b9b5ae]">
              برای امنیت حساب، ورود فقط با اثر انگشت / چهرهٔ همین دستگاه ممکن است. این دستگاه
              به‌عنوان دستگاه رسمی شما ثبت می‌شود و بعد از تأیید سوپر ادمین می‌توانید وارد شوید.
            </p>

            <label className="mt-4 block text-xs font-bold text-[#b9b5ae]">
              نام دستگاه (اختیاری)
              <input
                value={deviceName}
                onChange={(event) => setDeviceName(event.target.value)}
                maxLength={80}
                placeholder="مثلاً مک‌بوک من"
                className="mt-2 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-3 py-2 text-sm text-[#f0f0f0] outline-none placeholder:text-[#6f6a63] focus:border-[#2F6A66]"
              />
            </label>

            <button
              type="button"
              onClick={createAccount}
              disabled={stage === 'working'}
              className="mt-4 w-full rounded-[4px] bg-[#2F6A66] px-4 py-2 text-sm font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {stage === 'working' ? 'در حال ثبت دستگاه…' : 'ثبت اثر انگشت و ساخت حساب'}
            </button>

            <p className="mt-3 text-[11px] leading-5 text-[#9f9a92]">
              دادهٔ بیومتریک هرگز از دستگاه خارج نمی‌شود؛ فقط یک کلید عمومی به سرور می‌رسد.
            </p>
          </>
        ) : null}

        {error ? (
          <p className="mt-3 rounded-[4px] border border-rose-700/60 bg-[#262626] p-3 text-xs leading-6 text-rose-300" role="alert">
            {error}
          </p>
        ) : null}

        {stage === 'code' && activationCode ? (
          <>
            <p className="mt-4 text-xs leading-6 text-[#b9b5ae]">
              دستگاه ثبت شد. حالا این کد ۶ رقمی را به سوپر ادمین بدهید. حساب شما تا وقتی او این
              کد را در پنل وارد نکند فعال نمی‌شود.
            </p>
            <div className="mt-4 rounded-[4px] border border-[#2F6A66]/60 bg-[#262626] p-5 text-center">
              <p className="text-[10px] font-bold text-[#9f9a92]">کد فعال‌سازی (یک‌بارمصرف)</p>
              <p
                className="mt-2 text-4xl font-black tracking-[0.35em] text-[#E8E2D4]"
                dir="ltr"
                data-testid="activation-code"
              >
                {activationCode}
              </p>
              <p className="mt-2 text-[10px] text-[#9f9a92]">
                اعتبار تا {formatTime(codeExpiresAt)} · این صفحه را رفرش نکنید؛ کد دوباره نشان
                داده نمی‌شود.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={copyCode}
                className="rounded-[4px] border border-[#3f3b38] px-3 py-2 text-xs font-bold text-[#b9b5ae] transition-colors hover:border-[#5a554f] hover:text-[#f0f0f0]"
              >
                کپی کد
              </button>
              <button
                type="button"
                onClick={checkStatus}
                disabled={checking}
                className="rounded-[4px] bg-[#2F6A66] px-3 py-2 text-xs font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:opacity-50"
              >
                {checking ? 'در حال بررسی…' : 'بررسی تأیید سوپر ادمین'}
              </button>
            </div>
          </>
        ) : null}

        {statusNote ? (
          <p className="mt-3 text-xs leading-6 text-[#b9b5ae]" role="status">
            {statusNote}
          </p>
        ) : null}

        {stage === 'active' ? (
          <div className="mt-4 rounded-[4px] border border-emerald-700/60 bg-[#262626] p-4 text-xs leading-6 text-emerald-300">
            حساب شما فعال شد. از صفحهٔ ورود ادمین با همان اثر انگشت وارد شوید.
            <a
              href="/admin"
              className="mt-3 block rounded-[4px] bg-[#2F6A66] px-4 py-2 text-center font-bold text-[#E8E2D4]"
            >
              رفتن به صفحهٔ ورود
            </a>
          </div>
        ) : null}
      </div>
    </main>
  )
}
