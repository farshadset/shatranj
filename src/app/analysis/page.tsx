import { Suspense } from 'react'

import { GameAnalysisView } from '@/components/analysis/game-analysis-view'

/**
 * The review of a finished online game.
 *
 * The room id comes from the query rather than the path because it is the same id
 * the room itself is addressed by, and a page that took it as a path segment would
 * produce a second spelling of the same thing that could disagree with the first.
 *
 * The room is read from the query on the client rather than passed down from a
 * server component, because the review is authorised by a token that only exists in
 * the browser: rendering on the server would either have to skip the authorisation
 * that protects the review, or have to ask the browser for the token before it had
 * one.
 */
export default function AnalysisPage({
  searchParams,
}: {
  searchParams: { room?: string }
}) {
  const roomId = (searchParams.room ?? '').trim()
  return (
    <Suspense fallback={<AnalysisFallback />}>
      <GameAnalysisView roomId={roomId} />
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