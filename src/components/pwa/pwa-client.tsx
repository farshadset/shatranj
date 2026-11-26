"use client"

import { useEffect, useRef, useState } from "react"
import { showAppToast } from "@/components/ui/app-toast"

/**
 * The PWA's one client-side piece: it registers the service worker and turns
 * Chrome's `beforeinstallprompt` into an install banner.
 *
 * The banner is mobile-only, which is where an install prompt is an actual
 * question: on a desktop the site is already a tab, and Chrome's own install
 * entry (the address-bar icon) says the same thing without a banner. So from
 * `md` up the prompt is left alone entirely: no `preventDefault()`, no banner,
 * no dismissal state. iOS Safari fires no such event either way, which is the
 * correct behaviour rather than an omission; that scenario would need its own
 * instructions card.
 *
 * Registration is skipped in dev on purpose: the worker would cache dev
 * chunks, which is another path to the stale-`.next`-serves-old-code wound
 * this project has taken twice. Only a production build registers.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

const DISMISS_KEY = "pwa-install-dismissed"

export function PwaClient() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null)
  const [visible, setVisible] = useState(false)
  const [mobile, setMobile] = useState(false)
  // Read by the prompt handler without re-subscribing it on every breakpoint
  // change; the banner itself re-renders from `mobile`.
  const mobileRef = useRef(false)

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)")
    const sync = () => {
      mobileRef.current = query.matches
      setMobile(query.matches)
    }
    sync()
    query.addEventListener("change", sync)
    return () => query.removeEventListener("change", sync)
  }, [])

  useEffect(() => {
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
    const isStandalone = () =>
      // Safari's standalone lives on navigator.standalone; Chrome answers to
      // the display-mode query. Either one means an install already happened.
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)

    const handler = (event: Event) => {
      // On a wide screen the browser already offers its own install entry, so
      // the event is not intercepted and the banner never appears there.
      if (!mobileRef.current) {
        return
      }
      event.preventDefault()
      if (window.sessionStorage.getItem(DISMISS_KEY) === "1" || isStandalone()) {
        return
      }
      setPromptEvent(event as BeforeInstallPromptEvent)
    }

    const installed = () => {
      setPromptEvent(null)
      showAppToast("چیلی‌چس نصب شد.", "success")
    }

    window.addEventListener("beforeinstallprompt", handler)
    window.addEventListener("appinstalled", installed)

    return () => {
      window.removeEventListener("beforeinstallprompt", handler)
      window.removeEventListener("appinstalled", installed)
    }
  }, [])

  const dismiss = () => {
    // The dismissal outlives the tab so a reader who closes the banner is not
    // nagged again on every opening until they finally accept.
    window.sessionStorage.setItem(DISMISS_KEY, "1")
    setPromptEvent(null)
  }

  const install = async () => {
    if (!promptEvent) {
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
  // agree (the event can only arrive after hydration anyway). `mobile` is false
  // until the matchMedia effect runs, which is the same first client pass, so a
  // desktop never paints the banner even for a frame.
  if (!visible || !mobile || !promptEvent) {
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
          <p className="text-sm font-bold text-[#1E1E1E]">Install chillichess</p>
          <p className="text-xs text-[#5b564d]">نصب روی موبایل.</p>
        </div>
        <button
          type="button"
          onClick={install}
          aria-label="نصب"
          data-testid="pwa-install-confirm"
          className="shrink-0 rounded-lg bg-[#3A7D78] p-2 text-white transition hover:bg-[#2f6864]"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <path d="m7 10 5 5 5-5" />
            <path d="M12 15V3" />
          </svg>
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="بستن"
          data-testid="pwa-install-dismiss"
          className="absolute -right-3 -top-3 z-10 shrink-0 rounded-full border border-[#bdb6a8] bg-[#E8E2D4] px-2 text-xs font-bold leading-5 text-[#5b564d] transition hover:border-[#8a8377] hover:text-[#1E1E1E]"
        >
          ×
        </button>
      </div>
    </div>
  )
}
