import type { Metadata, Viewport } from 'next'
import { connection } from 'next/server'
import localFont from 'next/font/local'
import { AppToast } from '@/components/ui/app-toast'
import { RoomLeaveWatcher } from '@/components/chess/room-leave-watcher'
import { SeatReturn } from '@/components/chess/seat-return'
import { VisitBeacon } from '@/components/visits/visit-beacon'
import { PwaClient } from '@/components/pwa/pwa-client'
import { ZoomLock } from '@/components/pwa/zoom-lock'
import { SoundEffectsInstaller } from '@/components/sound/sound-effects-installer'
import { TelemetryClient } from '@/components/telemetry/telemetry-client'
import { WarmupClient } from '@/components/warmup/warmup-client'
import './globals.css'

/**
 * Estedad, for every piece of Persian text on the site.
 *
 * Drawn by Amin Abedi for Persian specifically, so it has taller ascenders and a larger
 * x-height than the Latin stack the chess notation is set in. That difference is what makes
 * a paragraph of Persian read at a glance: the same paragraph set in the Latin fallback
 * reads as small Latin letters with Persian dropped into them.
 *
 * Self-hosted rather than pulled from `next/font/google`, because Estedad is distributed
 * under the SIL Open Font License but is not one of the families Google Fonts serves. The
 * file is the upstream variable font, which carries the whole 100–900 weight axis in one
 * request, so `font-thin` through `font-black` all resolve from it instead of a file per
 * weight. `src/fonts/Estedad-OFL.txt` ships alongside it as the licence requires.
 *
 * It replaces Inter outright as the document font rather than sitting beside it: Estedad
 * covers the Latin range too, so a Latin word keeps the same letterforms as the Persian
 * around it instead of switching family mid-sentence. Chess algebraic notation is unaffected
 * because it is set in `font-mono`, which Tailwind resolves to its own stack.
 */
const estedad = localFont({
  src: [{ path: '../fonts/Estedad-Variable.woff2', style: 'normal' }],
  weight: '100 900',
  variable: '--font-estedad',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'ChilliChess - Realtime Chess Arena',
  description: 'High-performance full-stack real-time chess web app built with Next.js.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ChilliChess',
  },
  icons: {
    icon: [
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-icon.png',
  },
}

/**
 * One viewport declaration, and only here.
 *
 * This used to live as a string inside `metadata` and as a second hand-written
 * `<meta>` tag in the `<head>` below — three declarations, of which Next 14
 * ignored the string form and served its own default instead, and Safari merged
 * the two real tags in a way that dropped `maximum-scale`. The served page then
 * allowed zooming, which on a phone meant the reload of a finished game came
 * back at the zoom the tab held before it, and a double-tap on the result
 * card's buttons zoomed again. Declared once here in the typed form Next
 * renders exactly once.
 *
 * `maximumScale: 1` is what stops the unwanted zoom on Android, which also
 * reads `userScalable: false`. iOS Safari keeps pinch-to-zoom for
 * accessibility whatever this tag says, so the gesture is cancelled in the
 * browser instead — that is what `ZoomLock` beside the toast is for, and the
 * zoom-lock spec holds both halves of it.
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#020617',
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // Nonces are minted per request in src/proxy.ts; a prerendered page cannot carry
  // one, so every route waits for the request before React renders the document.
  await connection()

  return (
    // The interface is Persian, so the document itself is RTL. `dir` lives here
    // rather than on individual pages because /online, /offline and /personal all
    // render Persian copy but no ancestor of theirs set a direction, which left
    // their text aligned as if it were Latin.
    <html lang="fa" dir="rtl">
      <head />
      <body className={`${estedad.variable} antialiased`}>
        {children}
        {/* The site's one notification outlet, mounted here so every page — board,
            puzzles, lobby, profile — answers to the same `showAppToast` call
            instead of growing a strip of its own. */}
        <AppToast />
        {/* The two page-load decisions the room cannot make itself: closing a
            search this tab walked away from, and bringing a player back to a
            game that is still running. Mounted once, like the toast. */}
        <RoomLeaveWatcher />
        <SeatReturn />
        {/* Counts page views anonymously: path and seconds only, aggregate rows
            on the server. Mounted once, like the rest. */}
        <VisitBeacon />
        {/* Registers the service worker and, on Android, offers to install the
            site as an app. Mounted once at the root, like the toast above. */}
        <PwaClient />
        {/* Cancels the phone gestures the viewport tag cannot: Safari's pinch and
            Android's two-finger pinch. Mounted once, like the worker. */}
        <ZoomLock />
        {/* The browser's error feed. Mounted once, like the toast and the worker,
            so a page's failure is reported without the page having to know how. */}
        <TelemetryClient />
        {/* The one listener that turns the first tap into permission to play media.
            Board sounds arrive from polls and timers, which browsers do not count as
            a gesture of their own. */}
        <SoundEffectsInstaller />
        {/* Warms the plan, the routes a visitor is likely to open and the browser
            engine, after the page has loaded and only when the connection can afford
            it. Mounted once so every entry point gets the same head start. */}
        <WarmupClient />
      </body>
    </html>
  )
}
