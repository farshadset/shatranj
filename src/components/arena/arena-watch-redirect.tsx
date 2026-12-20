'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { ArenaClientError, watchArenaMatch } from '@/lib/arena/client'
import { writeArenaRoomContext } from '@/lib/arena/room-context'
import { readStoredSession, writeStoredSession } from '@/lib/chess/session-storage'

export function ArenaWatchRedirect({ matchId }: { matchId: string }) {
  const started = useRef(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      try {
        const result = await watchArenaMatch(matchId)
        const existing = readStoredSession(result.roomId)
        if (!existing || existing.session.color === null) {
          writeStoredSession({ roomId: result.roomId, session: result.session })
        }
        writeArenaRoomContext({
          arenaId: result.arenaId,
          matchId: result.matchId,
          arenaTitle: result.arenaTitle,
          roomId: result.roomId,
        })
        window.location.replace(`/online?room=${encodeURIComponent(result.roomId)}`)
      } catch (cause) {
        const message =
          cause instanceof ArenaClientError
            ? cause.message
            : 'تماشای این بازی ممکن نشد. دوباره تلاش کن.'
        setError(message)
      }
    })()
  }, [matchId])

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#171716] px-4 text-[#f3efe8]">
      <section className="w-full max-w-md rounded-2xl border border-[#3f3b38] bg-[#1b1b1a] p-8 text-center">
        {error ? (
          <>
            <p className="text-sm font-bold text-rose-200">{error}</p>
            <Link
              href="/arena"
              className="mt-5 inline-flex items-center justify-center rounded-xl bg-[#2F6A66] px-4 py-2.5 text-sm font-bold text-[#E8E2D4] transition hover:bg-[#3A7D78]"
            >
              بازگشت به آرنا
            </Link>
          </>
        ) : (
          <div className="flex items-center justify-center gap-2 text-sm text-[#c9c3b8]">
            <Loader2 className="h-5 w-5 animate-spin" />
            در حال آماده‌سازی تماشا...
          </div>
        )}
      </section>
    </main>
  )
}
