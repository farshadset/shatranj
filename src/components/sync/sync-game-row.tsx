'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { useRouter } from 'next/navigation'
import { findBoardSkin } from '@/lib/chess/board-skins'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { pieceFileName, pieceImagePath } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { formatPersianDate, toPersianDigits } from '@/lib/news/format'
import { OpponentPopoverTrigger } from '@/components/sync/opponent-popover'
import type { ImportedGame, TimeClass } from '@/lib/sync/types'

interface Owner {
  username: string
  kind: 'account' | 'guest'
}

const TIME_CLASS_ICONS: Record<string, string> = {
  bullet: '/icons/time-controls/bullet.webp',
  blitz: '/icons/time-controls/blitz.webp',
  rapid: '/icons/time-controls/rapid.webp',
}

const DAILY_ICON_PATH =
  'm.93 11.63c3.3-1.33 3.77-2.83 1.77-5.77l-.93-1.33 1.63.5c3.4 1 4.6.1 4.63-3.43l.03-1.6 1 1.27c2.17 2.8 3.7 2.8 5.87 0l1-1.27.03 1.6c.03 3.53 1.23 4.43 4.63 3.43l1.63-.5-.93 1.33c-2 2.93-1.53 4.43 1.77 5.77l.93.37-.93.37c-3.3 1.33-3.77 2.83-1.77 5.77l.93 1.33-1.63-.5c-3.4-1-4.6-.1-4.63 3.43l-.03 1.6-1-1.27c-2.17-2.8-3.7-2.8-5.87 0l-1 1.27-.03-1.6c-.03-3.53-1.23-4.43-4.63-3.43l-1.63.5.93-1.33c2-2.93 1.53-4.43-1.77-5.77l-.93-.37zm5.07.37c0 3.19 2.86 6 6 6 3.18 0 6-2.82 6-6 0-3.14-2.81-6-6-6-3.15 0-6 2.85-6 6zm2 0c0-2.32 1.68-4 4-4 2.35 0 4 1.68 4 4 0 2.35-1.65 4-4 4-2.32 0-4-1.65-4-4zm0 0'

function TimeClassIcon({ timeClass }: { timeClass: TimeClass | null }) {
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

function ResultGlyph({ result }: { result: ImportedGame['result'] }) {
  if (result === 'unknown') return null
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

function BoardPreviewSquares({ fen, color }: { fen: string; color: 'white' | 'black' }) {
  const { skinId: boardSkinId } = useBoardSkin()
  const board = findBoardSkin(boardSkinId)
  const { skinId: pieceSkinId } = usePieceSkin()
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

  const flip = color !== 'white'
  return (
    <div aria-hidden="true" className="relative h-full w-full overflow-hidden">
      <div className="grid h-full w-full grid-cols-8 grid-rows-8">
        {Array.from({ length: 64 }, (_, i) => {
          const rank = Math.floor(i / 8)
          const file = i % 8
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

const providerPreviewCache = new Map<string, string>()

function BoardPreview({
  game,
  owner,
}: {
  game: ImportedGame
  owner: Owner
}) {
  const cacheKey = `${game.provider}:${game.externalGameId}`
  const [fen, setFen] = useState(() => providerPreviewCache.get(cacheKey) ?? null)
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
    if (!visible || fen || failed) return
    let cancelled = false
    const params = new URLSearchParams({
      owner: owner.username,
      ownerKind: owner.kind,
      source: game.provider,
      id: game.externalGameId,
      ...(game.playedAt ? { playedAt: game.playedAt } : {}),
    })
    fetch(`/api/history/game?${params.toString()}`)
      .then(
        (response) =>
          (response.ok
            ? response.json()
            : Promise.reject(new Error())) as Promise<{
            game?: {
              startFen: string
              moves: Array<{ san: string }>
            }
          }>
      )
      .then((payload) => {
        const fetched = payload?.game
        if (!fetched?.moves?.length) throw new Error()
        const chess = new Chess()
        if (fetched.startFen) chess.load(fetched.startFen)
        for (const move of fetched.moves) chess.move(move.san)
        const value = chess.fen()
        providerPreviewCache.set(cacheKey, value)
        if (!cancelled) setFen(value)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [visible, fen, failed, owner, game.provider, game.externalGameId, game.playedAt, cacheKey])

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className="relative hidden h-20 w-20 shrink-0 overflow-hidden rounded-sm border border-[#3A3A3A] bg-[#1E1E1E] lg:block"
      data-testid="sync-board-preview"
    >
      {fen ? (
        <BoardPreviewSquares fen={fen} color={game.ownerColor ?? 'white'} />
      ) : failed ? (
        <div className="grid h-full w-full place-items-center text-[9px] text-[#8A8A8A]">
          بدون پیش‌نمایش
        </div>
      ) : (
        <div className="h-full w-full animate-pulse bg-[#333333]/40" />
      )}
    </div>
  )
}

function ExternalLinkIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
    </svg>
  )
}

function scoreFor(result: ImportedGame['result'], side: 'self' | 'opponent'): string {
  if (result === 'unknown') return '—'
  if (result === 'draw') return '½'
  if (result === 'win') return side === 'self' ? '1' : '0'
  return side === 'self' ? '0' : '1'
}

export function SyncGameRow({ game, owner }: { game: ImportedGame; owner: Owner }) {
  const router = useRouter()
  const viewerHref = `/game/${game.provider}/${encodeURIComponent(game.externalGameId)}${
    game.playedAt ? `?playedAt=${encodeURIComponent(game.playedAt)}` : ''
  }`
  const ownerColor = game.ownerColor ?? 'white'
  const ownerLabel = owner.kind === 'account' ? owner.username : 'شما'
  const opponentColor = ownerColor === 'white' ? 'black' : 'white'
  const selfScore = scoreFor(game.result, 'self')
  const oppScore = scoreFor(game.result, 'opponent')
  const date = formatPersianDate(game.playedAt)
  const moveCount = game.moveCount ? Math.ceil(game.moveCount / 2) : null
  const open = () => router.push(viewerHref)

  return (
    <li
      data-testid={`sync-game-${game.externalGameId}`}
      dir="ltr"
      tabIndex={0}
      title="نمایش بازی روی صفحهٔ سایت"
      onClick={open}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open()
        }
      }}
      className={`relative flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-2 px-3 py-4 text-left outline-none last:after:hidden after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-gradient-to-r after:from-transparent after:via-[#3A3A3A] after:to-transparent hover:after:via-[#7DD3FC] focus-visible:after:via-[#7DD3FC] lg:gap-x-4 ${
        game.result === 'draw'
          ? 'hover:bg-[#333333]/50 focus-visible:bg-[#333333]/60'
          : 'hover:bg-[#749bbf]/20 focus-visible:bg-[#749bbf]/20'
      }`}
    >
      <BoardPreview game={game} owner={owner} />

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex items-center gap-2 text-xs text-slate-300">
          {game.opponentUsername ? <MiniAvatar name={game.opponentUsername} /> : null}
          <ColorGlyph color={opponentColor} />
          {game.opponentUsername ? (
            <OpponentPopoverTrigger
              username={game.opponentUsername}
              provider={game.provider}
              owner={owner}
              rating={game.opponentRating}
              timeClass={game.timeClass}
              gameId={game.externalGameId}
            />
          ) : (
            <span className="truncate font-semibold" dir="ltr">
              نامشخص
            </span>
          )}
          {game.opponentRating ? (
            <span className="text-slate-400" dir="ltr">
              ({String(game.opponentRating)})
            </span>
          ) : null}
        </p>
        <p className="flex items-center gap-2 text-xs text-slate-400">
          <MiniAvatar name={ownerLabel} />
          <ColorGlyph color={ownerColor} />
          <span className="truncate font-semibold text-slate-200" title={ownerLabel}>
            {ownerLabel}
          </span>
          {game.ownerRating ? (
            <span className="text-slate-400" dir="ltr">
              ({String(game.ownerRating)})
            </span>
          ) : null}
        </p>
        <div className="mt-1 hidden items-center justify-center gap-3 text-[11px] text-slate-400 lg:flex">
          {game.opening ? (
            <span className="flex max-w-52 items-center gap-1.5" dir="ltr">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-slate-500">
                <path
                  fill="currentColor"
                  d="m18.57 22h-12.57c-2.47 0-4-1.53-4-4v-12.6c0-1.83.93-3.4 4-3.4h11.07c.6 0 .93.33.93.93v.13c0 .6-.33.93-.93.93h-11.97c-1.6 0-1.6 2 0 2h13.47c1.03 0 1.43.4 1.43 1.43v13.13c0 1.03-.4 1.43-1.43 1.43zm-11.14-3h7.2c0-1.23-.73-1.87-1.43-2.47-.67-.57-1.27-1.07-1.27-2.1v-.43h1c.1-.23.17-.47.17-.73l-1.17-.7c.57-.4.83-.93.83-1.5 0-.97-.77-1.73-1.73-1.73-.97 0-1.73.77-1.73 1.73 0 .57.3 1.1.83 1.5l-1.17.7c0 .27.07.5.17.73h1v.43c0 1.03-.6 1.53-1.27 2.1-.7.6-1.43 1.23-1.43 2.47zm0 0"
                />
              </svg>
              <span className="truncate">{game.opening}</span>
            </span>
          ) : null}
          {moveCount ? (
            <span className="shrink-0">{toPersianDigits(String(moveCount))} حرکت</span>
          ) : null}
          {game.accuracy ? (
            <span className="shrink-0 text-cyan-300">
              دقت {toPersianDigits(game.accuracy.toFixed(1))}٪
            </span>
          ) : null}
          {game.rated === false ? (
            <span className="shrink-0 text-slate-500" dir="rtl">
              بدون امتیاز
            </span>
          ) : null}
          <span className="shrink-0 text-slate-200" dir="rtl">
            {date ?? '—'}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-center justify-center gap-1">
        <div className="flex items-center gap-2.5" dir="ltr">
          <div
            className="flex flex-col justify-center gap-1 text-center text-sm font-bold leading-none text-slate-200"
            data-testid={`sync-result-${game.externalGameId}`}
          >
            <span>{oppScore}</span>
            <span>{selfScore}</span>
          </div>
          <ResultGlyph result={game.result} />
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-center gap-1 text-center ms-0.5 lg:ms-2">
        <TimeClassIcon timeClass={game.timeClass} />
        {game.timeControl ? (
          <span className="block text-[10px] font-bold text-slate-300" dir="ltr">
            {game.timeControl}
          </span>
        ) : null}
      </div>

      {game.url ? (
        <a
          href={game.url}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(event) => event.stopPropagation()}
          aria-label={`مشاهده در ${game.provider === 'lichess' ? 'lichess' : 'chess.com'}`}
          title={`مشاهده در ${game.provider === 'lichess' ? 'lichess' : 'chess.com'}`}
          className="shrink-0 rounded-lg p-0.5 text-slate-500 transition hover:bg-[#333333]/60 hover:text-slate-300 lg:p-1"
        >
          <ExternalLinkIcon />
        </a>
      ) : null}
    </li>
  )
}
