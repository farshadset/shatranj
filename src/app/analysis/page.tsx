import { Suspense } from 'react'

import { GameAnalysisView } from '@/components/analysis/game-analysis-view'
import type { HistorySource } from '@/lib/history/types'

/**
 * The review of a finished game.
 *
 * The room id comes from the query rather than the path because it is the same id
 * the room itself is addressed by, and a page that took it as a path segment would
 * produce a second spelling of the same thing that could disagree with the first.
 *
 * A game watched from history arrives the same page's other shape: `game` names its
 * source and id the way the watch page's own address does, `lichess/Abc123`, with the
 * date a provider needs beside it. The two shapes are alternatives — a game of ours
 * has a room, and a watched game has a record — so a query that names both defers to
 * the room, and one that names neither is the fallback the empty id below resolves.
 *
 * Both are read from the query on the client rather than passed down from a server
 * component, because the review is authorised by a thing that only exists in the
 * browser: the room by its token, the watched game by its owner.
 */
export default async function AnalysisPage(
  props: {
    searchParams: Promise<{ room?: string; game?: string; playedAt?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const roomId = (searchParams.room ?? '').trim()
  const gameQuery = (searchParams.game ?? '').trim()
  const [source, gameId = ''] = gameQuery.split('/') as [string, string]
  const readable = ['site', 'lichess', 'chesscom'].includes(source)
  return (
    <Suspense fallback={<AnalysisFallback />}>
      <GameAnalysisView
        roomId={roomId}
        gameSource={
          !roomId && readable && gameId
            ? {
                source: source as HistorySource,
                gameId,
                playedAt: searchParams.playedAt ?? null,
              }
            : null
        }
      />
    </Suspense>
  )
}

/**
 * What is shown while the room id is resolved.
 *
 * A real message rather than a blank page, because a review that takes a second to
 * appear and then shows nothing looks like it failed.
 */
function AnalysisFallback() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#302e2c] px-4 text-[#f0f0f0]">
      <p className="text-sm text-[#b9b5ae]">در حال آماده‌سازی صفحه تحلیل…</p>
    </main>
  )
}