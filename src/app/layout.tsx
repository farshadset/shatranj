import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { AppToast } from '@/components/ui/app-toast'
import { PwaClient } from '@/components/pwa/pwa-client'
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
  themeColor: '#020617',
  viewport: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ChilliChess',
  },
  icons: {
    icon: [
      { url: '/icons/pwa/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    apple: '/apple-icon.png',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    // The interface is Persian, so the document itself is RTL. `dir` lives here
    // rather than on individual pages because /online, /offline and /personal all
    // render Persian copy but no ancestor of theirs set a direction, which left
    // their text aligned as if it were Latin.
    <html lang="fa" dir="rtl">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#020617" />
      </head>
      <body className={`${estedad.variable} antialiased`}>
        {children}
        {/* The site's one notification outlet, mounted here so every page — board,
            puzzles, lobby, profile — answers to the same `showAppToast` call
            instead of growing a strip of its own. */}
        <AppToast />
        {/* Registers the service worker and, on Android, offers to install the
            site as an app. Mounted once at the root, like the toast above. */}
        <PwaClient />
      </body>
    </html>
  )
}
