/**
 * Sending the one-time code through Kavenegar.
 *
 * Two shapes are supported, and the template one is preferred:
 *
 * - `verify/lookup` with an approved template: the message text lives in the
 *   Kavenegar panel, so this server can only ever send "your code is %token%".
 *   A leaked API key cannot be turned into arbitrary SMS.
 * - `sms/send` with a sender line: arbitrary text, used only when no template is
 *   configured (the template service needs an upgraded Kavenegar plan).
 *
 * The code and the API key are never logged. Failures return a reason the route
 * can map to an error message, and the caller decides whether to burn the OTP.
 */

const API_BASE = 'https://api.kavenegar.com/v1'
const SEND_TIMEOUT_MS = 8000

export interface SmsSendResult {
  ok: boolean
  reason?: string
}

function isDebugEcho(): boolean {
  return process.env.PHONE_OTP_DEBUG === '1' && process.env.NODE_ENV !== 'production'
}

export function otpDebugEnabled(): boolean {
  return isDebugEcho()
}

export async function sendOtpSms(phone: string, code: string): Promise<SmsSendResult> {
  // Tests and local runs must not spend real credit. In production this branch
  // can never open because NODE_ENV is production there.
  if (isDebugEcho()) {
    console.info('[sms] debug mode: OTP not sent')
    return { ok: true }
  }

  const apiKey = process.env.KAVENEGAR_API_KEY?.trim()
  if (!apiKey) {
    if (process.env.NODE_ENV !== 'production') {
      console.info('[sms] KAVENEGAR_API_KEY missing; development OTP skipped', { phone: phone.slice(-4) })
      return { ok: true }
    }
    console.warn('[sms] KAVENEGAR_API_KEY is not configured')
    return { ok: false, reason: 'not_configured' }
  }

  const template = process.env.KAVENEGAR_OTP_TEMPLATE?.trim()
  const sender = process.env.KAVENEGAR_SENDER?.trim()
  let url: string
  if (template) {
    url =
      `${API_BASE}/${apiKey}/verify/lookup.json` +
      `?receptor=${encodeURIComponent(phone)}` +
      `&token=${encodeURIComponent(code)}` +
      `&template=${encodeURIComponent(template)}`
  } else if (sender) {
    const message = `کد تایید چلی‌چس: ${code}`
    url =
      `${API_BASE}/${apiKey}/sms/send.json` +
      `?receptor=${encodeURIComponent(phone)}` +
      `&sender=${encodeURIComponent(sender)}` +
      `&message=${encodeURIComponent(message)}`
  } else {
    console.warn('[sms] neither KAVENEGAR_OTP_TEMPLATE nor KAVENEGAR_SENDER is configured')
    return { ok: false, reason: 'not_configured' }
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })
    const payload = (await response.json().catch(() => null)) as
      | { return?: { status?: number; message?: string } }
      | null
    const status = payload?.return?.status
    if (!response.ok || status !== 200) {
      // The URL carries the API key, so only the gateway's own status is logged.
      console.warn('[sms] kavenegar rejected the message', {
        http: response.status,
        status: status ?? null,
      })
      return { ok: false, reason: 'gateway' }
    }
    return { ok: true }
  } catch (error) {
    console.warn('[sms] kavenegar request failed', {
      name: error instanceof Error ? error.name : 'unknown',
    })
    return { ok: false, reason: 'network' }
  }
}
