'use client'

import { useCallback } from 'react'

declare global {
  interface Window {
    grecaptcha?: {
      ready: (callback: () => void) => void
      execute: (siteKey: string, options: { action: string }) => Promise<string>
    }
  }
}

const SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim() ?? ''
const SCRIPT_TIMEOUT_MS = 10_000

let scriptPromise: Promise<boolean> | null = null

function loadRecaptcha(): Promise<boolean> {
  if (!SITE_KEY || typeof window === 'undefined') return Promise.resolve(false)
  if (window.grecaptcha) return Promise.resolve(true)
  if (scriptPromise) return scriptPromise

  scriptPromise = new Promise<boolean>((resolve) => {
    let settled = false
    const settle = (loaded: boolean) => {
      if (settled) return
      settled = true
      resolve(loaded)
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-chilli-recaptcha]')
    if (existing) {
      existing.addEventListener('load', () => settle(Boolean(window.grecaptcha)))
      existing.addEventListener('error', () => settle(false))
      return
    }

    const script = document.createElement('script')
    script.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(SITE_KEY)}`
    script.async = true
    script.defer = true
    script.dataset.chilliRecaptcha = 'true'
    script.addEventListener('load', () => settle(Boolean(window.grecaptcha)))
    script.addEventListener('error', () => settle(false))
    document.head.appendChild(script)

    // A blocked script must not leave the submit button spinning forever.
    window.setTimeout(() => settle(Boolean(window.grecaptcha)), SCRIPT_TIMEOUT_MS)
  })

  return scriptPromise
}

/**
 * Runs a v3 token request for one action.
 *
 * `null` means the check could not run (no site key, script blocked, Google
 * unreachable). The form treats that as a failed attempt only when the key is
 * configured; with no key, reCAPTCHA is intentionally off.
 */
export function useRecaptcha(): {
  isConfigured: boolean
  execute: (action: 'login' | 'register') => Promise<string | null>
} {
  const execute = useCallback(async (action: 'login' | 'register'): Promise<string | null> => {
    if (!SITE_KEY) return null
    const loaded = await loadRecaptcha()
    if (!loaded || !window.grecaptcha) return null

    try {
      return await new Promise<string>((resolve, reject) => {
        window.grecaptcha!.ready(() => {
          window.grecaptcha!
            .execute(SITE_KEY, { action })
            .then(resolve)
            .catch(reject)
        })
      })
    } catch {
      return null
    }
  }, [])

  return { isConfigured: Boolean(SITE_KEY), execute }
}
