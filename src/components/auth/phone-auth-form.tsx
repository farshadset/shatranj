'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRecaptcha } from '@/components/auth/use-recaptcha'

/**
 * Phone sign-in: number, then the 6-digit code, then (for a new account) a
 * username. Also used in bind mode to attach a number to an account that is
 * already signed in.
 *
 * The server decides what a verified phone means; this form only carries the
 * three answers it can return: a session, a signed proof for the username
 * step, or a linked number.
 */

export type PhoneAuthMode = 'login' | 'register' | 'bind'

interface PhoneAuthFormProps {
  mode: PhoneAuthMode
  onAuthenticated?: (username: string, created: boolean) => void
  onBound?: (maskedPhone: string) => void
  onCancel?: () => void
  submitLabel?: string
}

type Step = 'phone' | 'code' | 'username'

interface ApiErrorShape {
  error?: { code?: string; message?: string }
}

async function postJson(
  url: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; payload: ApiErrorShape & Record<string, unknown> }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = ((await response.json().catch(() => ({}))) ?? {}) as ApiErrorShape &
    Record<string, unknown>
  return { ok: response.ok, payload }
}

const RESEND_SECONDS = 60

export function PhoneAuthForm({
  mode,
  onAuthenticated,
  onBound,
  onCancel,
  submitLabel,
}: PhoneAuthFormProps) {
  const { isConfigured: recaptchaEnabled, execute: executeRecaptcha } = useRecaptcha()
  const [step, setStep] = useState<Step>('phone')
  const [phone, setPhone] = useState('')
  const [maskedPhone, setMaskedPhone] = useState('')
  const [code, setCode] = useState('')
  const [debugCode, setDebugCode] = useState('')
  const [phoneToken, setPhoneToken] = useState('')
  const [username, setUsername] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [usernameState, setUsernameState] = useState<
    'idle' | 'checking' | 'available' | 'taken'
  >('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const codeInputRef = useRef<HTMLInputElement | null>(null)
  const usernameInputRef = useRef<HTMLInputElement | null>(null)

  const captchaAction = mode === 'register' ? 'register' : 'login'

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  useEffect(() => {
    if (step === 'code') codeInputRef.current?.focus()
    if (step === 'username') usernameInputRef.current?.focus()
  }, [step])

  const requestCode = useCallback(async () => {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      let captchaToken: string | null = null
      if (recaptchaEnabled) {
        captchaToken = await executeRecaptcha(captchaAction)
        if (!captchaToken) {
          setError('تأیید امنیتی انجام نشد. اتصال خود را بررسی کنید و دوباره تلاش کنید.')
          return
        }
      }
      const { ok, payload } = await postJson('/api/auth/phone/start', {
        phone,
        mode,
        ...(captchaToken ? { captchaToken } : {}),
      })
      if (!ok) {
        setError(payload.error?.message ?? 'ارسال کد انجام نشد. دوباره تلاش کنید.')
        return
      }
      setMaskedPhone(typeof payload.phone === 'string' ? payload.phone : '')
      setDebugCode(typeof payload.debugCode === 'string' ? payload.debugCode : '')
      setCode('')
      setStep('code')
      setCooldown(RESEND_SECONDS)
      setNotice('کد تایید پیامک شد.')
    } catch {
      setError('خطا در ارتباط با سرور.')
    } finally {
      setBusy(false)
    }
  }, [captchaAction, executeRecaptcha, mode, phone, recaptchaEnabled])

  const verifyCode = useCallback(async () => {
    setError('')
    setBusy(true)
    try {
      const { ok, payload } = await postJson('/api/auth/phone/verify', {
        phone,
        code,
        mode,
      })
      if (!ok) {
        setError(payload.error?.message ?? 'کد تایید درست نیست.')
        return
      }
      const user = payload.user as { username?: unknown } | undefined
      const resolved = typeof user?.username === 'string' ? user.username : ''
      if (mode === 'bind') {
        onBound?.(maskedPhone)
        setNotice('شماره موبایل به حساب شما اضافه شد.')
        return
      }
      if (payload.needsUsername === true && typeof payload.phoneToken === 'string') {
        setPhoneToken(payload.phoneToken)
        setStep('username')
        return
      }
      if (resolved) {
        onAuthenticated?.(resolved, false)
      }
    } catch {
      setError('خطا در ارتباط با سرور.')
    } finally {
      setBusy(false)
    }
  }, [code, maskedPhone, mode, onAuthenticated, onBound, phone])

  const createAccount = useCallback(async () => {
    setError('')
    if (username.trim().length < 3) {
      setError('نام کاربری باید حداقل ۳ کاراکتر باشد.')
      return
    }
    setBusy(true)
    try {
      const { ok, payload } = await postJson('/api/auth/phone/complete', {
        phoneToken,
        username: username.trim(),
      })
      if (!ok) {
        setError(payload.error?.message ?? 'ساخت حساب انجام نشد.')
        return
      }
      const user = payload.user as { username?: unknown } | undefined
      const resolved = typeof user?.username === 'string' ? user.username : username.trim()
      onAuthenticated?.(resolved, true)
    } catch {
      setError('خطا در ارتباط با سرور.')
    } finally {
      setBusy(false)
    }
  }, [onAuthenticated, phoneToken, username])

  // Live availability for the username step, debounced like the old signup form.
  useEffect(() => {
    if (step !== 'username') {
      setUsernameState('idle')
      setSuggestions([])
      return
    }
    const name = username.trim()
    if (name.length < 3) {
      setUsernameState('idle')
      setSuggestions([])
      return
    }
    setUsernameState('checking')
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(
            `/api/profile?action=checkUsername&username=${encodeURIComponent(name)}`,
            { cache: 'no-store' },
          )
          if (!response.ok) {
            setUsernameState('idle')
            return
          }
          const payload = (await response.json()) as {
            available?: boolean
            suggestions?: unknown
          }
          if (payload.available) {
            setUsernameState('available')
            setSuggestions([])
          } else {
            setUsernameState('taken')
            setSuggestions(Array.isArray(payload.suggestions) ? payload.suggestions : [])
          }
        } catch {
          setUsernameState('idle')
        }
      })()
    }, 450)
    return () => clearTimeout(timer)
  }, [step, username])

  const inputClass =
    'w-full rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3 text-sm text-slate-100 outline-none ring-sky-300/60 transition placeholder:text-slate-100/40 focus:ring-2 disabled:opacity-60'
  const primaryButtonClass =
    'flex min-h-[48px] w-full items-center justify-center rounded-[13px] border border-[#67e8f9]/40 bg-[linear-gradient(145deg,#22d3ee,#0e7490)] px-4 text-[14px] font-semibold text-slate-950 shadow-[inset_0_1px_rgba(255,255,255,0.22),0_5px_18px_rgba(8,145,178,0.35)] transition hover:-translate-y-0.5 hover:brightness-[1.12] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 disabled:hover:brightness-100'

  return (
    <div className="space-y-3" data-testid={`phone-auth-${mode}`}>
      {step === 'phone' ? (
        <>
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">شماره موبایل</span>
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !busy) void requestCode()
              }}
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              maxLength={16}
              data-testid="phone-auth-phone-input"
              className={`${inputClass} text-left`}
              placeholder="0912 345 6789"
            />
          </label>
          <p className="text-xs leading-5 text-slate-400">
            کد تایید از طریق پیامک به این شماره ارسال می‌شود.
          </p>
          <button
            type="button"
            onClick={() => void requestCode()}
            disabled={busy || phone.trim().length < 10}
            data-testid="phone-auth-send-btn"
            className={primaryButtonClass}
          >
            {busy ? 'در حال ارسال…' : (submitLabel ?? 'دریافت کد تایید')}
          </button>
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="w-full text-center text-xs text-slate-400 underline-offset-4 hover:text-slate-200 hover:underline"
            >
              بازگشت
            </button>
          ) : null}
        </>
      ) : null}

      {step === 'code' ? (
        <>
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">
              کد ۶ رقمی ارسال‌شده به {maskedPhone || 'شماره شما'}
            </span>
            <input
              ref={codeInputRef}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/[^\d]/g, '').slice(0, 6))}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !busy && code.length === 6) void verifyCode()
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              dir="ltr"
              maxLength={6}
              data-testid="phone-auth-code-input"
              className={`${inputClass} text-center tracking-[0.5em]`}
              placeholder="------"
            />
          </label>
          {debugCode ? (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-200" dir="ltr">
              dev code: {debugCode}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => void verifyCode()}
            disabled={busy || code.length !== 6}
            data-testid="phone-auth-verify-btn"
            className={primaryButtonClass}
          >
            {busy ? 'در حال بررسی…' : 'تایید کد'}
          </button>
          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => {
                setStep('phone')
                setCode('')
                setNotice('')
                setError('')
              }}
              className="text-slate-400 underline-offset-4 hover:text-slate-200 hover:underline"
            >
              تغییر شماره
            </button>
            <button
              type="button"
              onClick={() => void requestCode()}
              disabled={busy || cooldown > 0}
              data-testid="phone-auth-resend-btn"
              className="text-slate-400 underline-offset-4 hover:text-slate-200 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              {cooldown > 0 ? `ارسال دوباره در ${cooldown} ثانیه` : 'ارسال دوباره کد'}
            </button>
          </div>
        </>
      ) : null}

      {step === 'username' ? (
        <>
          <label className="block space-y-2">
            <span className="text-sm text-slate-300">نام کاربری</span>
            <input
              ref={usernameInputRef}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !busy) void createAccount()
              }}
              dir="ltr"
              maxLength={24}
              data-testid="phone-auth-username-input"
              className={`${inputClass} text-left`}
              placeholder="username"
            />
          </label>
          {usernameState === 'checking' ? (
            <p className="text-xs text-slate-400">در حال بررسی آزاد بودن نام…</p>
          ) : usernameState === 'available' ? (
            <p className="text-xs text-emerald-300">این نام کاربری آزاد است.</p>
          ) : usernameState === 'taken' ? (
            <div className="space-y-2">
              <p className="text-xs text-rose-300">
                این نام کاربری قبلاً ثبت شده است. یکی از این‌ها را انتخاب کنید:
              </p>
              <div className="flex flex-wrap gap-2">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setUsername(suggestion)}
                    dir="ltr"
                    className="rounded-full border border-emerald-300/50 bg-emerald-400/10 px-3 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-400/20"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => void createAccount()}
            disabled={busy || usernameState === 'taken'}
            data-testid="phone-auth-create-btn"
            className={primaryButtonClass}
          >
            {busy ? 'در حال ساخت حساب…' : 'ساخت حساب'}
          </button>
        </>
      ) : null}

      {error ? (
        <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-300" role="alert">
          {error}
        </p>
      ) : notice ? (
        <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs leading-5 text-emerald-200">
          {notice}
        </p>
      ) : null}
    </div>
  )
}
