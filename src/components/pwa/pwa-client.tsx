"use client"

import { useEffect, useRef, useState } from "react"
import { showAppToast } from "@/components/ui/app-toast"

/**
 * The PWA's one client-side piece: it registers the service worker and turns
 * Chrome's `beforeinstallprompt` into an install card.
 *
 * The card is mobile-only, which is where an install prompt is an actual
 * question: on a desktop the site is already a tab. It is shown on every visit
 * until the app is installed, except that «بعداً» silences it for 24 hours so a
 * player who is not ready to install is not asked again on every reload. iOS
 * Safari fires no install event, so there the card explains the Share → Add to
 * Home Screen route instead of pretending it can install on its own.
 *
 * Registration is skipped in dev on purpose: the worker would cache dev
 * chunks, which is another path to the stale-`.next`-serves-old-code wound
 * this project has taken twice. Only a production build registers.
 */

const DISMISS_STORAGE_KEY = "pwa-install-dismissed-at"
const DISMISS_TTL_MS = 24 * 60 * 60 * 1000

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  )
}

function isIos(): boolean {
  if (typeof navigator === "undefined") return false
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
}

export function PwaClient() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null)
  const [visible, setVisible] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [standalone, setStandalone] = useState(false)
  const [ios, setIos] = useState(false)
  const [showInstructions, setShowInstructions] = useState(false)
  // Read by the prompt handler without re-subscribing it on every breakpoint
  // change; the card itself re-renders from `mobile`.
  const mobileRef = useRef(false)

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)")
    const sync = () => {
      mobileRef.current = query.matches
      setMobile(query.matches)
    }
    sync()
    setStandalone(isStandalone())
    setIos(isIos())
    query.addEventListener("change", sync)
    return () => query.removeEventListener("change", sync)
  }, [])

  useEffect(() => {
    const lastDismissedAt = Number(
      window.localStorage.getItem(DISMISS_STORAGE_KEY) ?? 0,
    )
    if (
      Number.isFinite(lastDismissedAt) &&
      lastDismissedAt > 0 &&
      Date.now() - lastDismissedAt < DISMISS_TTL_MS
    ) {
      setDismissed(true)
    }
    setVisible(true)

    if (process.env.NODE_ENV !== "production") {
      return
    }

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js")
        .catch((error) => console.info("[pwa] service worker rejected:", error))
    }

    if (document.readyState === "complete") {
      register()
    } else {
      window.addEventListener("load", register, { once: true })
    }
  }, [])

  useEffect(() => {
    const handler = (event: Event) => {
      // On a wide screen the browser already offers its own install entry, so
      // the event is not intercepted and the card never appears there.
      if (!mobileRef.current || isStandalone()) {
        return
      }
      event.preventDefault()
      setPromptEvent(event as BeforeInstallPromptEvent)
    }

    const installed = () => {
      setPromptEvent(null)
      setStandalone(true)
      showAppToast("چیلی‌چس نصب شد.", "success")
    }

    window.addEventListener("beforeinstallprompt", handler)
    window.addEventListener("appinstalled", installed)

    return () => {
      window.removeEventListener("beforeinstallprompt", handler)
      window.removeEventListener("appinstalled", installed)
    }
  }, [])

  // «بعداً» silences the card for a day: the app is still worth offering, just
  // not on every visit.
  const dismiss = () => {
    setDismissed(true)
    window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()))
  }

  const install = async () => {
    if (!promptEvent) {
      // iOS has no install event; the only honest answer is the manual route.
      setShowInstructions(true)
      return
    }
    await promptEvent.prompt()
    const { outcome } = await promptEvent.userChoice
    if (outcome === "dismissed") {
      dismiss()
      return
    }
    setPromptEvent(null)
  }

  // Render-gated behind `visible` so the server pass and the first client pass
  // agree (the platform checks can only run after hydration).
  if (!visible || !mobile || standalone || dismissed) {
    return null
  }
  if (!promptEvent && !ios) {
    return null
  }

  return (
    // Bottom-pinned rather than a toast: install is a choice about the app
    // itself, so it stays until answered instead of timing out. `bottom-28`
    // keeps it clear of the mobile tab bar, which is the only place it shows.
    <div className="fixed inset-x-0 bottom-28 z-40 flex justify-center px-4">
      <div
        data-testid="pwa-install-banner"
        className="relative flex max-w-md items-center gap-3 rounded-xl border border-[#3A7D78] bg-[#E8E2D4] px-4 py-3 shadow-lg backdrop-blur"
        role="region"
        aria-label="نصب اپلیکیشن"
      >
        <span
          aria-hidden="true"
          className="inline-block h-10 w-10 shrink-0 rounded-lg bg-cover bg-center"
          style={{ backgroundImage: "url('/icons/pwa/icon-192.png')" }}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-[#1E1E1E]">نسخه مبایل</p>
          <p className="text-xs leading-5 text-[#5b564d]">
            {showInstructions
              ? "در Safari دکمهٔ اشتراک‌گذاری (Share) را بزن و «Add to Home Screen» را انتخاب کن."
              : "برای تجربهٔ بهتر، نصب کنید."}
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-1.5">
          <button
            type="button"
            onClick={install}
            aria-label="نصب"
            data-testid="pwa-install-confirm"
            className="rounded-lg bg-[#3A7D78] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#2f6864]"
          >
            نصب
          </button>
          <button
            type="button"
            onClick={dismiss}
            aria-label="بعداً"
            data-testid="pwa-install-dismiss"
            className="rounded-lg border border-[#bdb6a8] px-3 py-1 text-xs font-semibold text-[#5b564d] transition hover:border-[#8a8377] hover:text-[#1E1E1E]"
          >
            بعداً
          </button>
        </div>
      </div>
    </div>
  )
}
