'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { HistoryEntry, HistorySource, HistoryTotals } from '@/lib/history/types'
import type { SyncProvider } from '@/lib/sync/types'
import { formatPersianDate, toPersianDigits } from '@/lib/news/format'
import { findBoardSkin } from '@/lib/chess/board-skins'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { pieceFileName, pieceImagePath } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'

/** The life score against one opponent on one clock, as the server summed it. */
interface HeadToHeadEntry {
  opponent: string
  timeClass: string
  playerPoints: number
  opponentPoints: number
  games: number
}

/**
 * The profile's games tab: every game the reader has played, in chess.com's
 * game-history layout — a filter header, then one row per game carrying the
 * time control, both players, the score, the accuracy, the move count and the
 * date, and a pager under the list.
 *
 * The data is the same single history the "بازی‌های من" panel reads, so a stale
 * platform catches itself up from here the same way; only the dressing is
 * the history-table look rather than the compact list.
 */

const GUEST_OWNER_STORAGE_KEY = 'chess-sync-guest-owner'
const OWNER_STORAGE_KEY = 'chess-profile-name'
/** Liked games, one JSON array of "source:id" keys per owner. */
const LIKED_GAMES_STORAGE_KEY = 'chess-liked-games'

interface Owner {
  username: string
  kind: 'account' | 'guest'
}

/** The same owner key the sync screen keeps, so every view reads one history. */
function readOwner(): Owner | null {
  const storedName = localStorage.getItem(OWNER_STORAGE_KEY)?.trim().toLowerCase() ?? ''
  if (/^[a-z0-9_]{3,24}$/.test(storedName)) {
    return { username: storedName, kind: 'account' }
  }

  let guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  if (!/^guest-[a-z0-9]{8,32}$/.test(guest)) return null
  return { username: guest, kind: 'guest' }
}

/** One liked list per owner, so a name change never shows the old likes. */
function likedStorageKey(owner: Owner | null): string {
  return owner ? `${LIKED_GAMES_STORAGE_KEY}:${owner.username}` : LIKED_GAMES_STORAGE_KEY
}

/**
 * The minimum gap between this browser asking one platform to catch itself up.
 *
 * The staleness the server reports turns over only when an import has actually landed,
 * so in the normal cycle this cooldown never binds — it exists for the failure case,
 * where a catch-up comes back empty or the read that follows still says "stale". Without
 * it, a platform that was briefly unreachable would be asked again on every reload
 * while the reader was watching the list.
 */
const AUTO_CATCH_UP_COOLDOWN_MS = 10 * 60 * 1000
const AUTO_CATCH_UP_STORAGE_KEY = 'chill-history-auto-catchup'

function autoCatchUpStorageKey(owner: Owner, provider: SyncProvider): string {
  return `${AUTO_CATCH_UP_STORAGE_KEY}:${owner.username}:${provider}`
}

function readLikedIds(owner: Owner | null): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(likedStorageKey(owner)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

interface HistoryResponse {
  entries: HistoryEntry[]
  totals: HistoryTotals
  headToHead?: HeadToHeadEntry[]
  staleness: Array<{ provider: SyncProvider; lastImportedAt: string | null; stale: boolean }>
  error?: { message?: string }
}

const SOURCE_LABELS: Record<HistorySource, string> = {
  site: 'این سایت',
  lichess: 'lichess',
  chesscom: 'chess.com',
}

/** ½ for a draw, since chess.com scores the game ½–½ when neither player won. */
function halfOfEntry(entry: HistoryEntry): string {
  return entry.result === 'draw' ? '½' : entry.result === 'win' ? '1' : '0'
}

/**
 * The result badge, chess.com's square-fill icon: the sign drawn as white bars
 * carved out of a coloured rounded square — green +, red −, and a grey square,
 * ringed in white, holding the = for the game neither side took.
 */
function ResultGlyph({ result }: { result: HistoryEntry['result'] }) {
  const fill = result === 'win' ? '#80B74B' : result === 'loss' ? '#FA412D' : '#475569'
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0">
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="4.97"
        fill={fill}
        stroke={result === 'draw' ? '#f8fafc' : undefined}
        strokeWidth={result === 'draw' ? 1.5 : undefined}
      />
      {result === 'win' ? (
        <>
          <rect x="5" y="10.3" width="14" height="3.4" rx="1.7" fill="#ffffff" />
          <rect x="10.3" y="5" width="3.4" height="14" rx="1.7" fill="#ffffff" />
        </>
      ) : result === 'loss' ? (
        <rect x="5" y="10.3" width="14" height="3.4" rx="1.7" fill="#ffffff" />
      ) : (
        <>
          <rect x="5" y="7.7" width="14" height="3.4" rx="1.7" fill="#ffffff" />
          <rect x="5" y="12.9" width="14" height="3.4" rx="1.7" fill="#ffffff" />
        </>
      )}
    </svg>
  )
}

/**
 * The seat's square: a white one or a black one, both with rounded corners,
 * the black one outlined so it survives the dark background.
 */
function ColorGlyph({ color }: { color: 'white' | 'black' }) {
  return color === 'white' ? (
    <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-[3px] bg-slate-100" />
  ) : (
    <span
      aria-hidden="true"
      className="h-3 w-3 shrink-0 rounded-[3px] border border-slate-400 bg-slate-950"
    />
  )
}

/**
 * A small avatar disc, the home page's generated one at tagline size: the first
 * letter of the name on a disc tinted from the name itself, so the same player
 * wears the same colour in every row without an image being asked for.
 */
function MiniAvatar({ name }: { name: string }) {
  const seed = Array.from(name).reduce(
    (total, character) => (total * 31 + character.charCodeAt(0)) % 360,
    0
  )
  return (
    <span
      aria-hidden="true"
      className="grid h-6 w-6 shrink-0 place-items-center rounded-md border border-slate-600/60 text-[10px] font-black text-white"
      style={{ background: `hsl(${seed} 45% 22%)` }}
    >
      {Array.from(name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  )
}

/**
 * The shared painter behind both previews: sixty-four squares on the site's
 * own board palette and the position's pieces on top. Oriented from the seat
 * the reader sat at — they sat black, the board flips.
 */
function BoardPreviewSquares({ fen, color }: { fen: string; color: 'white' | 'black' }) {
  // The preview answers to whatever board and pieces this browser plays with:
  // the same two preferences the rooms read, falling back to the site's own
  // default when nothing was picked.
  const { skinId: boardSkinId } = useBoardSkin()
  const board = findBoardSkin(boardSkinId)
  const { skinId: pieceSkinId } = usePieceSkin()
  // FEN → 64 squares, without chess.js: the preview draws a position, it does
  // not play one, so the eight ranks split on `/` are the whole board.
  const squares = useMemo(() => {
    const ranks = fen.split(' ')[0]?.split('/') ?? []
    const pieces: Array<{ color: string; kind: string; rank: number; file: number }> = []
    ranks.slice(0, 8).forEach((rank, rankIndex) => {
      let fileIndex = 0
      for (const ch of rank) {
        const digit = Number(ch)
        if (Number.isFinite(digit) && digit > 0) {
          fileIndex += digit
          continue
        }
        const isWhite = ch === ch.toUpperCase()
        pieces.push({
          color: isWhite ? 'w' : 'b',
          kind: ch.toLowerCase().toUpperCase(),
          rank: rankIndex,
          file: fileIndex,
        })
        fileIndex += 1
      }
    })
    return pieces
  }, [fen])

  // The viewer's seat sits at the bottom, chess.com's own preview orientation.
  const flip = color !== 'white'
  return (
    <div
      aria-hidden="true"
      className="relative h-full w-full overflow-hidden"
    >
      <div className="grid h-full w-full grid-cols-8 grid-rows-8">
        {Array.from({ length: 64 }, (_, i) => {
          const rank = Math.floor(i / 8)
          const file = i % 8
          // a8 (rank 0, file 0) is a light square and the colours alternate
          // from there. Flipping turns the board around but cannot change a
          // checkerboard's colours: the rotation keeps the parity.
          const light = (rank + file) % 2 === 0
          return (
            <span
              key={i}
              style={{ background: light ? board.light : board.dark }}
            />
          )
        })}
      </div>
      {squares.map((piece) => {
        // The FEN's ranks run from rank 8 down; the seat decides which end of
        // the board is the bottom of the thumbnail.
        const fromBottom = flip ? piece.rank : 7 - piece.rank
        const fromLeft = flip ? 7 - piece.file : piece.file
        return (
          <img
            key={`${piece.rank}-${piece.file}`}
            src={pieceImagePath(pieceSkinId, pieceFileName(`${piece.color}${piece.kind}`))}
            alt=""
            draggable={false}
            className="absolute select-none"
            style={{
              bottom: `${fromBottom * 12.5}%`,
              left: `${fromLeft * 12.5}%`,
              width: '12.5%',
              height: '12.5%',
            }}
          />
        )
      })}
    </div>
  )
}

/** The site-game preview shell: the FEN the list already carries, framed once. */
function HistoryBoardPreview({ fen, color }: { fen: string; color: 'white' | 'black' }) {
  return (
    <div
      aria-hidden="true"
      className="relative hidden h-16 w-16 shrink-0 overflow-hidden rounded-sm border border-[#3f3b38] lg:block"
      data-testid="history-board-preview"
    >
      <BoardPreviewSquares fen={fen} color={color} />
    </div>
  )
}

/**
 * A provider row's preview, chess.com's for lichess and chess.com: the cache
 * keeps metadata only, so the position is bought when the row arrives — one
 * fetch through the game endpoint the viewer already reads, replayed to its
 * final FEN, then remembered across pages and tabs for the session.
 */
const providerPreviewCache = new Map<string, string>()

function HistoryProviderPreview({
  source,
  id,
  playedAt,
  owner,
  color,
}: {
  source: 'lichess' | 'chesscom'
  id: string
  playedAt: string | null
  owner: Owner | null
  color: 'white' | 'black'
}) {
  const cacheKey = `${source}:${id}`
  const [fen, setFen] = useState<string | null>(() => providerPreviewCache.get(cacheKey) ?? null)
  const [failed, setFailed] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!wrapRef.current || visible) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px' }
    )
    observer.observe(wrapRef.current)
    return () => observer.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible || !owner || !owner.username || fen || failed) return
    let cancelled = false
    const params = new URLSearchParams({
      owner: owner.username,
      ownerKind: owner.kind,
      source,
      id,
      ...(playedAt ? { playedAt } : {}),
    })
    fetch(`/api/history/game?${params.toString()}`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error())) as Promise<{
        game?: { startFen: string; moves: Array<{ san: string }> }
      }>)
      .then((payload) => {
        const game = payload?.game
        if (!game?.moves?.length) throw new Error()
        const chess = new Chess()
        if (game.startFen) chess.load(game.startFen)
        for (const move of game.moves) {
          chess.move(move.san)
        }
        const finalFen = chess.fen()
        providerPreviewCache.set(cacheKey, finalFen)
        if (!cancelled) setFen(finalFen)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [visible, owner, fen, failed, source, id, playedAt, cacheKey])

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className="relative hidden h-16 w-16 shrink-0 overflow-hidden rounded-sm border border-[#3f3b38] bg-[#262421] lg:block"
      data-testid="history-board-preview-provider"
    >
      {fen ? (
        <BoardPreviewSquares fen={fen} color={color} />
      ) : failed ? (
        <div className="grid h-full w-full place-items-center text-[9px] text-[#7e766f]">
          بدون پیش‌نمایش
        </div>
      ) : (
        <div className="h-full w-full animate-pulse bg-[#403d39]/40" />
      )}
    </div>
  )
}

/**
 * What the game did to that player's rating, chess.com's green/red step at the
 * row's edge. Latin digits on purpose, like the score beside it.
 */
function RatingDiff({ delta }: { delta: number | null }) {
  if (delta === null) return null
  return (
    <span
      data-testid="history-rating-diff"
      dir="ltr"
      className={`shrink-0 text-[10px] font-bold ${
        delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-rose-400' : ''
      }`}
    >
      {delta > 0 ? `+${String(delta)}` : String(delta)}
    </span>
  )
}

/**
 * The pair's life score on this clock, chess.com's match points in the fraction
 * shape the score column already speaks: ½ point for a draw writes 1.5 as 3/2
 * and 2.5 as 5/2, and a whole number stays whole. Greener when ahead, redder
 * when behind — the same tint the badge beside it promises.
 */
function HeadToHeadChip({ points, rivalPoints }: { points: number; rivalPoints: number }) {
  const tone =
    points > rivalPoints
      ? 'text-emerald-400'
      : points < rivalPoints
        ? 'text-rose-400'
        : 'text-slate-400'
  return (
    <span
      data-testid="history-h2h"
      dir="ltr"
      title="امتیاز جمع مقابل این حریف در همین زمان‌کنترل"
      className={`shrink-0 text-[10px] font-bold ${tone}`}
    >
      {Number.isInteger(points) ? String(points) : `${String(points * 2)}/2`}
    </span>
  )
}

export function GameHistoryPanel() {
  const router = useRouter()
  const [owner, setOwner] = useState<Owner | null>(null)
  const [data, setData] = useState<HistoryResponse | null>(null)
  const [source, setSource] = useState<HistorySource | 'all'>('all')
  const [result, setResult] = useState<string>('')
  const [page, setPage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  /** The catch-ups this tab has already sent, so a re-render cannot send them twice. */
  const pendingCatchUps = useRef<Set<SyncProvider>>(new Set())
  const [tab, setTab] = useState<'games' | 'favorites'>('games')
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [likedIds, setLikedIds] = useState<string[]>([])
  const likedSet = useMemo(() => new Set(likedIds), [likedIds])

  useEffect(() => {
    setLikedIds(readLikedIds(owner))
  }, [owner])

  /** Toggles one game's heart and writes the list back under this owner's key. */
  const toggleLike = (entryKey: string) => {
    setLikedIds((current) => {
      const next = current.includes(entryKey)
        ? current.filter((id) => id !== entryKey)
        : [...current, entryKey]
      localStorage.setItem(likedStorageKey(owner), JSON.stringify(next))
      return next
    })
  }

  useEffect(() => {
    setOwner(readOwner())
  }, [])

  const load = useCallback(
    async (
      who: Owner,
      nextPage: number,
      nextSource: HistorySource | 'all',
      nextResult: string,
      limit = 15
    ) => {
      setIsLoading(true)
      setError(null)
      try {
        const query = new URLSearchParams({
          owner: who.username,
          ownerKind: who.kind,
          limit: String(limit),
          offset: String(nextPage * limit),
        })
        if (nextSource !== 'all') query.set('source', nextSource)
        if (nextResult) query.set('result', nextResult)

        const response = await fetch(`/api/history?${query.toString()}`, { cache: 'no-store' })
        const payload = (await response.json().catch(() => ({}))) as HistoryResponse
        if (!response.ok) {
          throw new Error(payload.error?.message ?? 'خواندن تاریخچه ممکن نشد.')
        }
        setData(payload)
      } catch (cause: unknown) {
        setError(cause instanceof Error ? cause.message : 'خواندن تاریخچه ممکن نشد.')
      } finally {
        setIsLoading(false)
      }
    },
    []
  )

  useEffect(() => {
    if (!owner) return
    // The favourites tab asks for a wide slice once, because a liked game can
    // sit on any page the twenty-five-row window never shows.
    if (tab === 'favorites') {
      void load(owner, 0, 'all', '', 500)
    } else {
      void load(owner, page, source, result)
    }
  }, [owner, page, source, result, tab, load])

  /**
   * Brings one stale platform up to date, quietly, while its list is on screen.
   *
   * Nobody presses a button for this any more. The server says which link has gone
   * past its import age, the row counts say nothing has changed on this website, and
   * what is missed lives on the provider's board: so this asks the server's own
   * catch-up action to read the few new games, then re-reads the page that is showing.
   * A panel the reader is not looking at never spends a provider's bandwidth.
   */
  const autoCatchUp = useCallback(
    (who: Owner, provider: SyncProvider) => {
      if (pendingCatchUps.current.has(provider)) return
      const key = autoCatchUpStorageKey(who, provider)
      const last = Number(window.localStorage.getItem(key) ?? 0)
      if (Number.isFinite(last) && Date.now() - last < AUTO_CATCH_UP_COOLDOWN_MS) return
      // Written before the request, so an import that fails still waits its next
      // window rather than being read again at every reload until it succeeds.
      window.localStorage.setItem(key, String(Date.now()))
      pendingCatchUps.current.add(provider)
      void (async () => {
        try {
          await fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'catch-up',
              provider,
              owner: who.username,
              ownerKind: who.kind,
            }),
          })
          // The list may hold newer rows now; the page that is being read is
          // re-read as it is, rather than jumping the reader to page one.
          await load(who, page, source, result, tab === 'favorites' ? 500 : 15)
        } catch (cause: unknown) {
          // Logged, not shown: the list on screen is a day or two short at worst,
          // and a failure banner here would read as the history being broken when
          // the honest state is that it is a few games behind.
          console.warn('[history] auto catch-up failed for', provider, cause)
        } finally {
          pendingCatchUps.current.delete(provider)
        }
      })()
    },
    [load, page, source, result, tab]
  )
  const staleProviders = useMemo(
    () => (data?.staleness ?? []).filter((entry) => entry.stale),
    [data]
  )

  /**
   * The trigger: whatever the list says is stale is asked to catch up, once each.
   * Re-runs of this effect re-enter `autoCatchUp`'s guards, which is what makes it
   * safe to leave wired to every dependency the list reads.
   */
  useEffect(() => {
    if (!owner || staleProviders.length === 0) return
    for (const stale of staleProviders) {
      autoCatchUp(owner, stale.provider)
    }
  }, [owner, staleProviders, autoCatchUp])

  const total = data?.totals.all ?? 0
  const entries = data?.entries ?? []
  // The dropdown's "which filter is on" stamp: one source, or one result, or
  // neither. Shared by the trigger's label and the sheet's highlight.
  const filterValue =
    source !== 'all'
      ? `source:${source}`
      : result
        ? `result:${result}`
        : 'all'
  const filterLabel =
    filterValue === 'all'
      ? 'همه'
      : source !== 'all'
        ? SOURCE_LABELS[source]
        : RESULT_LABELS[result as 'win' | 'loss' | 'draw']
  /** What the list shows: the page in the games tab, the liked games in the other. */
  const visibleEntries =
    tab === 'favorites' ? entries.filter((entry) => likedSet.has(`${entry.source}:${entry.id}`)) : entries
  /** Life scores per (opponent, clock), keyed the way a row asks for them. */
  const headToHead = useMemo(
    () =>
      new Map((data?.headToHead ?? []).map((pair) => [`${pair.opponent}|${pair.timeClass}`, pair])),
    [data]
  )

  return (
    <div className="space-y-3" data-testid="game-history-panel">
      {error ? (
        <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-center text-xs text-rose-200">{error}</p>
      ) : null}

      {/* The two views of this history: the games themselves, and the ones the
          reader marked with a heart. Same underline tab as the profile's own
          tabs, so the panes stack as one continuous tab bar. */}
      <div className="flex border-b border-[#3f3b38]" role="tablist" data-testid="history-tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'games'}
          onClick={() => {
            setTab('games')
            setPage(0)
          }}
          data-testid="history-tab-games"
          className={[
            '-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition',
            tab === 'games'
              ? 'border-[#b9b5ae] text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200',
          ].join(' ')}
        >
          {total > 0 ? `بازی‌ها (${String(total)})` : 'بازی‌ها'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'favorites'}
          onClick={() => setTab('favorites')}
          data-testid="history-tab-favorites"
          className={[
            '-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition',
            tab === 'favorites'
              ? 'border-[#b9b5ae] text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200',
          ].join(' ')}
        >
          {likedIds.length > 0 ? `مورد علاقه (${String(likedIds.length)})` : 'مورد علاقه'}
        </button>
        {
          <div className="relative ms-auto self-center">
            {
            // One compact filter, parked in the tab bar's far (left) end beside
            // the favourites tab. "همه" resets both filters at once, so it only
            // needs to exist a single time. The trigger hugs the current label,
            // and the sheet beneath it is free to lay the groups out — the
            // native select locks both to the widest option, which reads as
            // clutter.
            (
              <>
              <button
                type="button"
                onClick={() => setFilterMenuOpen((open) => !open)}
                data-testid="history-filter"
                className="flex items-center gap-1.5 rounded-lg border border-[#3f3b38] bg-[#262421] px-3 py-1.5 text-xs font-semibold text-[#f0f0f0] transition hover:border-[#5a5551] hover:bg-[#2e2b28] focus:outline-none"
              >
                {filterLabel}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className={`h-3 w-3 text-[#7e766f] transition-transform ${
                    filterMenuOpen ? 'rotate-180' : ''
                  }`}
                >
                  <path fill="currentColor" d="M12 15.4 6.6 10h10.8L12 15.4z" />
                </svg>
              </button>
              {/* The filter sheet floats over whatever sits beneath it, anchored
                  to the trigger it opened from. In-flow was tried: pushing the
                  rows down on every open rearranged the whole pane, and that
                  movement was worse than the overlay it was curing. The sheet is
                  one of the pane's warm panels, so its hover over other sections
                  reads as the page's own surface, and the pane height never
                  changes while it is open. */}
              {filterMenuOpen ? (
              <>
                {/* The invisible full-screen backdrop closes the sheet on
                    any click outside it. */}
                <button
                  type="button"
                  aria-hidden="true"
                  tabIndex={-1}
                  className="fixed inset-0 cursor-default"
                  onClick={() => setFilterMenuOpen(false)}
                />
                <div
                  className="absolute end-0 top-full z-30 mt-1.5 w-max max-w-[calc(100vw-1.5rem)] min-w-[180px] rounded-lg border border-[#3f3b38] bg-[#262421] p-1 shadow-lg shadow-black/50"
                  data-testid="history-filter-sheet"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSource('all')
                      setResult('')
                      setPage(0)
                      setFilterMenuOpen(false)
                    }}
                    data-testid="history-filter-all"
                    className={`block w-full rounded-md px-3 py-1.5 text-right text-xs font-semibold transition ${
                      filterValue === 'all'
                        ? 'bg-[#403d39] text-white'
                        : 'text-[#b9b5ae] hover:bg-[#403d39]/60'
                    }`}
                  >
                    همه
                  </button>
                  <span className="block px-3 pt-1.5 text-[10px] font-bold text-[#7e766f]">
                    نتیجه
                  </span>
                  {(['win', 'loss', 'draw'] as const).map((next) => (
                    <button
                      key={next}
                      type="button"
                      onClick={() => {
                        setSource('all')
                        setResult(next)
                        setPage(0)
                        setFilterMenuOpen(false)
                      }}
                      data-testid={`history-result-${next}`}
                      className={`block w-full rounded-md px-3 py-1.5 text-right text-xs font-semibold transition ${
                        filterValue === `result:${next}`
                          ? 'bg-[#403d39] text-white'
                          : 'text-[#b9b5ae] hover:bg-[#403d39]/60'
                      }`}
                    >
                      {RESULT_LABELS[next]}
                    </button>
                  ))}
                  <span className="block px-3 pt-1.5 text-[10px] font-bold text-[#7e766f]">
                    از کجا
                  </span>
                  {(['site', 'lichess', 'chesscom'] as HistorySource[]).map((next) => (
                    <button
                      key={next}
                      type="button"
                      onClick={() => {
                        setSource(next)
                        setResult('')
                        setPage(0)
                        setFilterMenuOpen(false)
                      }}
                      data-testid={`history-source-${next}`}
                      className={`block w-full rounded-md px-3 py-1.5 text-right text-xs font-semibold transition ${
                        filterValue === `source:${next}`
                          ? 'bg-[#403d39] text-white'
                          : 'text-[#b9b5ae] hover:bg-[#403d39]/60'
                      }`}
                    >
                      {SOURCE_LABELS[next]}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
              </>
            )
          }
          </div>
        }
      </div>

      {/* The content below the tab bar remounts on each sub-tab switch — the
          key replays the pane's fade-and-lift, so the swap reads as one screen
          easing into the next rather than a hard jump. */}
      <div key={tab} className="profile-tab-pane">
      {isLoading && entries.length === 0 ? (
        <p className="rounded-lg border border-[#3f3b38] bg-[#262421] px-3 py-6 text-center text-xs text-[#b9b5ae]">
          در حال خواندن تاریخچه...
        </p>
      ) : visibleEntries.length === 0 ? (
        <p
          className="rounded-lg border border-[#3f3b38] bg-[#262421] px-3 py-6 text-center text-xs leading-6 text-[#b9b5ae]"
          data-testid="history-empty"
        >
          {tab === 'favorites'
            ? 'هنوز بازی‌ای لایک نکرده‌ای. با آیکن قلب کنار هر بازی، آن را به این لیست اضافه کن.'
            : 'هنوز بازی‌ای اینجا نیست. با بازی کردن در این سایت، یا با اتصال حساب chess.com یا lichess از صفحهٔ همگام‌سازی، بازی‌هایت اینجا کنار هم جمع می‌شوند.'}
        </p>
      ) : (
        <ul className="overflow-hidden rounded-lg border border-[#3f3b38]" data-testid="history-list">
          {visibleEntries.map((entry) => {
            const entryKey = `${entry.source}:${entry.id}`
            const selfScore = halfOfEntry(entry)
            const oppScore = entry.result === 'win' ? '0' : entry.result === 'loss' ? '1' : '½'
            // The pair's life score on this game's clock, hidden when they met once.
            const record =
              entry.opponentUsername && entry.timeClass
                ? headToHead.get(`${entry.opponentUsername}|${entry.timeClass}`)
                : null
            const pair = record && record.games > 1 ? record : null
            const viewerHref = `/game/${entry.source}/${encodeURIComponent(entry.id)}${
              entry.playedAt ? `?playedAt=${encodeURIComponent(entry.playedAt)}` : ''
            }`
            return (
              <li
                key={`${entry.source}:${entry.id}`}
                data-testid={`history-row-${entry.source}-${entry.id}`}
                dir="ltr"
                tabIndex={0}
                title="نمایش بازی روی صفحهٔ سایت"
                onClick={() => void router.push(viewerHref)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    void router.push(viewerHref)
                  }
                }}
                className="relative flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-left outline-none focus-visible:bg-[#403d39]/60 last:after:hidden hover:bg-[#403d39]/50 after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-gradient-to-r after:from-transparent after:via-[#3f3b38] after:to-transparent"
              >
                {/* The end position, thumbnail size on the desktop row: FEN
                    previews come from our board, so provider rows ride without
                    one until their source answers the question. */}
                {entry.lastFen ? (
                  <HistoryBoardPreview fen={entry.lastFen} color={entry.playerColor ?? 'white'} />
                ) : entry.source !== 'site' ? (
                  <HistoryProviderPreview
                    source={entry.source}
                    id={entry.id}
                    playedAt={entry.playedAt}
                    owner={owner}
                    color={entry.playerColor ?? 'white'}
                  />
                ) : null}
                {/* The two players, stacked chess.com's tagline pair: a small
                    avatar, the seat's piece, the name, the rating and what
                    the game did to it. */}
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="flex items-center gap-1.5 text-xs text-slate-300">
                    {entry.opponentUsername ? (
                      <MiniAvatar name={entry.opponentUsername} />
                    ) : null}
                    {/* The opponent's piece is the inverse of the reader's own. */}
                    <ColorGlyph color={entry.playerColor === 'white' ? 'black' : 'white'} />
                    <span className="truncate font-semibold" dir="ltr">
                      {entry.opponentUsername ?? 'نامشخص'}
                    </span>
                    {entry.opponentRating ? (
                      <span className="text-slate-500" dir="ltr">
                        ({String(entry.opponentRating)})
                      </span>
                    ) : null}
                    <RatingDiff delta={entry.opponentRatingDelta} />
                    {pair ? (
                      <HeadToHeadChip points={pair.opponentPoints} rivalPoints={pair.playerPoints} />
                    ) : null}
                  </p>
                  <p className="flex items-center gap-1.5 text-xs text-slate-400">
                    {owner?.username ? <MiniAvatar name={owner.username} /> : null}
                    <ColorGlyph color={entry.playerColor ?? 'white'} />
                    <span className="truncate font-semibold text-slate-200" title={owner?.username}>
                      {owner?.username ?? 'شما'}
                    </span>
                    {entry.playerRating ? (
                      <span className="text-slate-500" dir="ltr">
                        ({String(entry.playerRating)})
                      </span>
                    ) : null}
                    <RatingDiff delta={entry.playerRatingDelta} />
                    {pair ? <HeadToHeadChip points={pair.playerPoints} rivalPoints={pair.opponentPoints} /> : null}
                  </p>
                </div>

                {/* Score, verdict and date in one column chess.com's game
                    list width saves: the other side's points above the
                    reader's with the badge to their right, the date beneath. */}
                <div className="flex shrink-0 flex-col items-center justify-center gap-1">
                  <div className="flex items-center gap-2" dir="ltr">
                    <div
                      className="flex flex-col justify-center gap-1 text-center text-sm font-bold leading-none text-slate-200"
                      data-testid={`history-result-${entry.result}-${entry.source}-${entry.id}`}
                    >
                      <span>{oppScore}</span>
                      <span>{selfScore}</span>
                    </div>
                    <ResultGlyph result={entry.result} />
                  </div>
                  <span className="text-[11px] text-slate-200" dir="rtl">
                    {entry.playedAt ? formatPersianDate(entry.playedAt) : '—'}
                  </span>
                </div>

                {/* The time control rides the date's right side: the class
                    glyph and the clock beneath it. */}
                <div className="flex shrink-0 flex-col items-center gap-1 text-center">
                  <TimeClassIcon timeClass={entry.timeClass} />
                  {entry.timeControl ? (
                    <span className="block text-[10px] font-bold text-slate-300" dir="ltr">
                      {entry.timeControl}
                    </span>
                  ) : null}
                </div>

                {/* The reader's heart, the row's rightmost mark: filled when
                    the game is on the favourites tab, hollow otherwise. */}
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    toggleLike(entryKey)
                  }}
                  data-testid={`history-like-${entry.source}-${entry.id}`}
                  aria-pressed={likedSet.has(entryKey)}
                  title={likedSet.has(entryKey) ? 'حذف از مورد علاقه‌ها' : 'افزودن به مورد علاقه‌ها'}
                  className={`shrink-0 rounded-lg p-1 transition hover:bg-[#403d39]/60 ${
                    likedSet.has(entryKey)
                      ? 'text-rose-400'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5">
                    <path
                      fill={likedSet.has(entryKey) ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      strokeWidth={likedSet.has(entryKey) ? 0 : 2}
                      d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
                    />
                  </svg>
                </button>

              </li>
            )
          })}
        </ul>
      )}

      {tab === 'games' && total > 15 ? (
        <div className="mt-4 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(0, current - 1))}
            disabled={page === 0}
            data-testid="history-page-prev"
            className="rounded-lg border border-[#3f3b38] bg-[#262421] px-3 py-1.5 text-xs font-semibold text-[#f0f0f0] transition hover:border-[#55504b] hover:bg-[#3a3835] disabled:cursor-not-allowed disabled:opacity-50"
          >
            قبلی
          </button>
          <span className="text-[11px] text-slate-400">
            صفحه {toPersianDigits(String(page + 1))} از {toPersianDigits(String(Math.ceil(total / 15)))}
          </span>
          <button
            type="button"
            onClick={() => setPage((current) => current + 1)}
            disabled={(page + 1) * 15 >= total}
            data-testid="history-page-next"
            className="rounded-lg border border-[#3f3b38] bg-[#262421] px-3 py-1.5 text-xs font-semibold text-[#f0f0f0] transition hover:border-[#55504b] hover:bg-[#3a3835] disabled:cursor-not-allowed disabled:opacity-50"
          >
            بعدی
          </button>
        </div>
      ) : null}
      </div>
    </div>
  )
}

/** The exact icons the home page's rating cards use, per time class. */
const TIME_CLASS_ICONS: Record<string, string> = {
  bullet: '/icons/time-controls/bullet.webp',
  blitz: '/icons/time-controls/blitz.webp',
  rapid: '/icons/time-controls/rapid.webp',
}

/** Home's Daily star, the fall-through glyph for everything without a webp. */
const DAILY_ICON_PATH =
  'm.93 11.63c3.3-1.33 3.77-2.83 1.77-5.77l-.93-1.33 1.63.5c3.4 1 4.6.1 4.63-3.43l.03-1.6 1 1.27c2.17 2.8 3.7 2.8 5.87 0l1-1.27.03 1.6c.03 3.53 1.23 4.43 4.63 3.43l1.63-.5-.93 1.33c-2 2.93-1.53 4.43 1.77 5.77l.93.37-.93.37c-3.3 1.33-3.77 2.83-1.77 5.77l.93 1.33-1.63-.5c-3.4-1-4.6-.1-4.63 3.43l-.03 1.6-1-1.27c-2.17-2.8-3.7-2.8-5.87 0l-1 1.27-.03-1.6c-.03-3.53-1.23-4.43-4.63-3.43l-1.63.5.93-1.33c2-2.93 1.53-4.43-1.77-5.77l-.93-.37zm5.07.37c0 3.19 2.86 6 6 6 3.18 0 6-2.82 6-6 0-3.14-2.81-6-6-6-3.15 0-6 2.85-6 6zm2 0c0-2.32 1.68-4 4-4 2.35 0 4 1.68 4 4 0 2.35-1.65 4-4 4-2.32 0-4-1.65-4-4zm0 0'

function TimeClassIcon({ timeClass }: { timeClass: string | null }) {
  const src = timeClass ? TIME_CLASS_ICONS[timeClass] : null
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={32}
        height={32}
        className="h-8 w-8 shrink-0 object-contain"
      />
    )
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-8 w-8 shrink-0 text-amber-400"
    >
      <path fill="currentColor" d={DAILY_ICON_PATH} />
    </svg>
  )
}

/** Kept above the pager so this file stays one screen of concerns. */
const RESULT_LABELS: Record<HistoryEntry['result'], string> = {
  win: 'برد',
  loss: 'باخت',
  draw: 'مساوی',
  unknown: '—',
}
