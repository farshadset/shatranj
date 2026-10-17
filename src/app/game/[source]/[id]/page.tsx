import type { Metadata } from 'next'
import Link from 'next/link'
import { GameViewer } from '@/components/history/game-viewer'
import type { HistorySource } from '@/lib/history/types'
import { MobileTabBar } from "@/components/home/mobile-tab-bar";

export const metadata: Metadata = {
  title: 'تماشای بازی | Realtime Chess Arena',
  description: 'بازی تمام‌شده، روی صفحهٔ خود سایت.',
}

/**
 * A finished game, opened at its own address.
 *
 * The date travels in the address because chess.com needs it: it publishes no endpoint
 * for a single game, so the loader has to know which month's archive to ask for. Every
 * other part of the game — who the players were, what they scored — is not in the address,
 * because none of it is an input.
 *
 * `force-dynamic` so the page itself is cheap to serve; the game is fetched by the client
 * from the API, which is where the provider call and the ownership check both live.
 */
export const dynamic = 'force-dynamic'

const SOURCES: HistorySource[] = ['site', 'lichess', 'chesscom']

const SOURCE_LABELS: Record<HistorySource, string> = {
  site: 'این سایت',
  lichess: 'lichess',
  chesscom: 'chess.com',
}

export default function GamePage({
  params,
  searchParams,
}: {
  params: { source: string; id: string }
  searchParams: { playedAt?: string }
}) {
  const source = params.source as HistorySource
  const readable = SOURCES.includes(source)

  return (
    <main className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100" data-testid="game-page">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6 sm:py-8">
        <header className="flex items-center justify-between gap-3">
          <Link
            href="/"
            data-testid="game-back-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            بازگشت
          </Link>
          <h1 className="text-lg font-bold text-slate-100">
            {readable ? `بازی — ${SOURCE_LABELS[source]}` : 'بازی'}
          </h1>
        </header>

        {readable ? (
          <GameViewer
            source={source}
            gameId={params.id}
            playedAt={searchParams.playedAt ?? null}
          />
        ) : (
          <p className="rounded-2xl border border-slate-700 bg-slate-900/70 px-4 py-8 text-center text-sm text-slate-400">
            مبدأ بازی شناخته نشد.
          </p>
        )}
      </div>
      <MobileTabBar />
    </main>
  )
}