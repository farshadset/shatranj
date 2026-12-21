import type { Metadata } from 'next'
import Link from 'next/link'
import { GameViewer } from '@/components/history/game-viewer'
import { PageRail } from '@/components/home/page-rail'
import type { HistorySource } from '@/lib/history/types'

export const metadata: Metadata = {
  title: 'تماشای بازی | Realtime Chess Arena',
  description: 'بازی تمام‌شده، روی صفحهٔ خود سایت.',
}

/**
 * A finished game, opened at its own address.
 *
 * The room's own frame, on the page the history rows open into: the rail, the room's
 * grey desk behind the board, the light board column — nothing added to it and nothing
 * of the game taken away. The date travels in the address because chess.com needs
 * it: it publishes no endpoint for a single game, so the loader has to know which
 * month's archive to ask for.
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

export default async function GamePage(
  props: {
    params: Promise<{ source: string; id: string }>
    searchParams: Promise<{ playedAt?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const source = params.source as HistorySource
  const readable = SOURCES.includes(source)

  return (
    <main
      className="flex min-h-screen flex-col bg-[#1E1E1E] px-0 pb-0 pt-0 text-[#f0f0f0] sm:px-0 sm:pb-0 sm:pt-0 lg:flex-row lg:pb-2 lg:bg-[#262626]"
      data-testid="game-page"
    >
      <PageRail activeDestinationId="game" />
      <div className="mx-auto flex w-full max-w-none flex-1 flex-col gap-3 lg:min-w-0 lg:flex-1 lg:overflow-y-auto">
        {!readable ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] bg-[#2F2C29] px-4 py-3 text-sm text-[#e6e3de] ring-1 ring-inset ring-[#3f3b38]"
            data-testid="game-page-error"
          >
            <p>مبدأ بازی شناخته نشد.</p>
            <Link
              href="/"
              className="rounded-[4px] bg-[#2F6A66] px-3 py-1.5 text-sm font-semibold text-[#E8E2D4] transition hover:bg-[#3A7D78]"
            >
              برگشت به بازی‌ها
            </Link>
          </div>
        ) : (
          <GameViewer
            source={source}
            gameId={params.id}
            playedAt={searchParams.playedAt ?? null}
          />
        )}
      </div>
    </main>
  )
}
