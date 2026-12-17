'use client'

import { useEffect, useState, type ReactNode } from 'react'
import {
  addLikedGame,
  likedKeyOf,
  readLikedIds,
  readLikedOwner,
  removeLikedGame,
  subscribeLikedGames,
} from '@/lib/history/liked-games'
import { showAppToast } from '@/components/ui/app-toast'

/**
 * The like/share row under a room's move list.
 *
 * The heart writes the same "site:<room id>" key the history panel's favourites
 * tab reads, so liking here and liking there are the same act.
 */
export function RoomLikeShare({
  roomId,
  trailing,
  locked,
}: {
  roomId: string | null
  /** Ride along in the row's end, as the report control does. */
  trailing?: ReactNode
  /** The game has not begun: the icons show, but a click only explains itself. */
  locked?: boolean
}) {
  const [liked, setLiked] = useState(false)

  useEffect(() => {
    if (!roomId) {
      setLiked(false)
      return
    }
    const sync = () => {
      setLiked(readLikedIds(readLikedOwner()).includes(likedKeyOf('site', roomId)))
    }
    sync()
    return subscribeLikedGames(sync)
  }, [roomId])

  const gate = () => {
    if (!locked) return false
    showAppToast('بعد از شروع بازی میتوان روی این گزینه را انتخاب کرد.')
    return true
  }

  const toggleLike = () => {
    if (gate() || !roomId) return
    const owner = readLikedOwner()
    const key = likedKeyOf('site', roomId)
    if (liked) {
      removeLikedGame(key, owner)
    } else {
      addLikedGame(key, owner)
    }
  }

  // The link is copied, always: no share sheet, no second step. The clipboard
  // API needs a secure context, so a page served over plain http falls back to
  // the selection copy instead of silently doing nothing.
  const share = async () => {
    if (gate() || !roomId) return
    const url = `${window.location.origin}/online?room=${encodeURIComponent(roomId)}`
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      const area = document.createElement('textarea')
      area.value = url
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      try {
        document.execCommand('copy')
      } finally {
        area.remove()
      }
    }
  }

  return (
    <div className="flex items-center gap-2 pt-2">
      <button
        type="button"
        onClick={toggleLike}
        aria-pressed={liked}
        data-testid="room-like-btn"
        disabled={!roomId}
        title={
          !roomId
            ? 'هنوز اتاقی باز نشده'
            : liked
              ? 'حذف از مورد علاقه‌ها'
              : 'افزودن به مورد علاقه‌ها'
        }
        className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
          liked ? 'bg-[#403d39] text-rose-400' : 'text-[#b9b5ae]'
        }`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-5 w-5"
        >
          <path
            fill={liked ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth={liked ? 0 : 2}
            d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
          />
        </svg>
      </button>
      <button
        type="button"
        onClick={() => void share()}
        data-testid="room-share-btn"
        disabled={!roomId}
        title={roomId ? 'اشتراک‌گذاری بازی' : 'هنوز اتاقی باز نشده'}
        className="flex h-10 w-10 items-center justify-center rounded-xl text-[#b9b5ae] transition-colors disabled:cursor-not-allowed disabled:opacity-40"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
          <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
        </svg>
      </button>
      {trailing ? <div className="shrink-0 ms-auto">{trailing}</div> : null}
    </div>
  )
}
