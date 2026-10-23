"use client"

import { useEffect, useSyncExternalStore } from "react"

/**
 * The site's one notification: a toast pinned to the top of the screen, shared by
 * every page.
 *
 * The home shell used to own this piece of UI and its message state, which made
 * the message unreachable from anywhere else — a chess room or the puzzles could
 * not say anything at the top of the window, so each would have had to grow its
 * own strip and the page would have ended with three shapes of a notice. Mounted
 * once in the root layout, it empties ownership: any component calls
 * `showAppToast("")` and the same toast answers, wherever that component lives.
 *
 * The store is a module-singleton rather than a context, on purpose. A context
 * needs a provider above every caller, which is exactly the coupling this exists
 * to remove, and a toast has no per-caller state worth threading down a tree:
 * the latest message is global by definition, since only one can be read at a
 * time. `useSyncExternalStore` reads it, so each mounted listener sees the same
 * object identity between writes and React re-renders nothing to no reason.
 */

export type ToastTone = "info" | "success" | "error"

interface ToastState {
  message: string
  tone: ToastTone
  id: number
}

/** How long a toast stays before clearing itself. Three seconds, because one
 *  second turned out to be quicker than even a short Persian sentence is read. */
const TOAST_MS = 3000

let current: ToastState | null = null
const listeners = new Set<() => void>()

function publish(): void {
  listeners.forEach((listener) => listener())
}

/**
 * Shows a message as the site's toast and lets it time out on its own. Every call
 * replaces whatever was showing — a toast is read in one glance, so a queue would
 * only hide the words behind each other.
 */
export function showAppToast(message: string, tone: ToastTone = "info"): void {
  current = { message, tone, id: (current?.id ?? 0) + 1 }
  publish()
}

/** Removes the toast now, the way the close button does. */
export function dismissAppToast(): void {
  current = null
  publish()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const toneClasses: Record<ToastTone, string> = {
  info: "border-cyan-400/40 text-cyan-100",
  success: "border-emerald-400/50 text-emerald-100",
  error: "border-rose-400/50 text-rose-100",
}

export function AppToast() {
  const toast = useSyncExternalStore(subscribe, () => current, () => null)

  // The timer is held in an effect on the toast itself, so the second a new
  // message replaces an old one belongs to the new message — the old one's
  // remaining time does not cut into it, and one stale timer can never clear a
  // message that is no longer the one it was set for.
  useEffect(() => {
    if (!toast) {
      return
    }
    const timer = setTimeout(() => {
      if (current?.id === toast.id) {
        dismissAppToast()
      }
    }, TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])

  if (!toast) {
    return null
  }

  return (
    /* Fixed to the viewport's top it overlays the page instead of pushing it
       around, slides in from above, and carries a close for the reader who wants
       it gone sooner. `key` restarts the slide per message, so a replacement
       visibly arrives rather than silently repainting. */
    <div className="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4">
      <div
        key={toast.id}
        className={`toast-in pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border bg-slate-900/95 px-4 py-3 shadow-lg backdrop-blur ${toneClasses[toast.tone]}`}
        data-testid="app-toast-message"
        role="status"
      >
        <p className="text-sm">{toast.message}</p>
        <button
          type="button"
          onClick={dismissAppToast}
          aria-label="بستن پیام"
          data-testid="app-toast-close"
          className="shrink-0 rounded-full border border-slate-600 px-2 text-xs font-bold leading-5 text-slate-300 transition hover:border-slate-400 hover:text-slate-100"
        >
          ×
        </button>
      </div>
    </div>
  )
}
