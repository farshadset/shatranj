'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Eye, User } from 'lucide-react'
import { GameHistoryPanel } from '@/components/profile/game-history-panel'
import { ProfileAvatar } from '@/components/profile/profile-avatar'
import {
  ProfileRatingCard,
  RATING_CATEGORY_IDS,
  type RatingCategory,
  type RatingCategoryStat,
} from '@/components/profile/rating-cards'
import { HomeSidebar } from '@/components/home/home-sidebar'
import { MobileTabBar } from '@/components/home/mobile-tab-bar'
import { PROFILE_USERNAME_STORAGE_KEY } from '@/lib/profile/constants'
import { clearAllStoredSessions } from '@/lib/chess/session-storage'
import { showAppToast } from '@/components/ui/app-toast'

/**
 * Another player's profile, as a page.
 *
 * The reader arrives here by opening a name from the friends places — the search
 * rows, the friends list — and reads the account the way the account's owner
 * reads their own: identity, the joined facts, the Elo cards, the games. What
 * the owner's page has and a visitor's does not follows from ownership: no exit
 * button, no account management, and none of the panels that answer to the
 * account itself (friends, notifications), because acquaintances and news are
 * private things. Only «نمای کلی» and «بازی‌ها» answer.
 */

type ProfilePanel = 'overview' | 'games'

interface FriendsOverviewResponse {
  username?: string
  friends?: string[]
  friendPresence?: Array<{ username: string; online: boolean }>
  /**
   * The account on screen's own pending lists, read against the visitor: the
   * target's `incomingRequests` holds the requests the target has received —
   * one of them can be this reader's own sent request — and the target's
   * `outgoingRequests` holds the requests the target has sent, one of which
   * may be waiting for this reader's answer.
   */
  incomingRequests?: string[]
  outgoingRequests?: string[]
  joinedAt?: number
  /** Whether this reader may be told the account is online; null means not told. */
  presence?: boolean | null
  /** Whether this reader may see the account's game history. */
  canViewGames?: boolean
}

type FriendRelation = 'none' | 'friend' | 'incoming' | 'outgoing'

/**
 * The visit's button language, shared by every state the relation row can
 * take: the same body, the same press, and only the colour and the label
 * change — the page's add button drawn in emerald for yes, rose for no.
 */
const relationButtonClass =
  'flex items-center justify-center gap-1.5 rounded-[4px] px-3 py-2 text-xs font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(16,34,54,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(16,34,54,0.5)] disabled:cursor-not-allowed disabled:opacity-60'

interface RatingResponse {
  categories?: Array<{
    category: string
    rating: number
    gamesPlayed: number
    change: number
    history: number[]
    historyDates: string[]
  }>
  views?: number
  /** The account has been formally warned by the anti-cheat system. */
  flagged?: boolean
}

interface CategoryEntry {
  category: string
  rating: number
  gamesPlayed: number
  change: number
  history: number[]
  historyDates: string[]
}

/**
 * This browser's signed-in name, the one key the rest of the site keeps. Lower
 * case and trimmed; non-empty means signed in, the same rule the home shell
 * applies to this key. It must stay that loose: register only demands three
 * characters, so accounts exist whose names carry dashes, spaces or Persian
 * letters, and the old `[a-z0-9_]` gate turned exactly those users into
 * anonymous visitors on every profile visit — their pending friend requests
 * became invisible, and the page offered "افزودن دوست" to someone who was
 * actually being asked to accept one. A stale value here only costs a failed
 * lookup in the store, which reads as the plain no-relation state.
 */
function readViewerName(): string {
  if (typeof window === 'undefined') return ''
  return localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim().toLowerCase() ?? ''
}

export function UserProfilePage({ target }: { target: string }) {
  const router = useRouter()
  const [activePanel, setActivePanel] = useState<ProfilePanel>('overview')
  const viewer = useMemo(readViewerName, [])
  // The sidebar's signed-in state is read after mount rather than during the
  // server render: the server has no localStorage to ask, and a name guessed
  // there would not match the one hydration reads.
  const [viewerName, setViewerName] = useState('')
  useEffect(() => {
    setViewerName(viewer)
  }, [viewer])
  const trimmedTarget = target.trim()

  const [notFound, setNotFound] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [joinedAt, setJoinedAt] = useState<number | null>(null)
  const [friendsCount, setFriendsCount] = useState(0)
  /** What the account on screen allows its friends to see; the presence chip below. */
  const [targetOnline, setTargetOnline] = useState<boolean | null>(null)
  /** Whether the account on screen lets this reader open its games. */
  const [canViewGames, setCanViewGames] = useState(true)
  const [viewsCount, setViewsCount] = useState<number | null>(null)
  const [ratingCategories, setRatingCategories] = useState<RatingCategoryStat[]>([])
  /** Fair-play mark beside the rating cards; set by the rating read below. */
  const [profileFlagged, setProfileFlagged] = useState(false)
  const [isSendingFriendRequest, setIsSendingFriendRequest] = useState(false)
  /** How this reader stands with the account on screen: drives the button row. */
  const [targetRelation, setTargetRelation] = useState<FriendRelation>('none')
  const [isResponding, setIsResponding] = useState(false)
  /**
   * Bumped after a friend action lands so the overview is read again — the
   * accept and the removal both change the account's friends count on the
   * facts strap, and the strap should say so without a page reload.
   */
  const [socialTick, setSocialTick] = useState(0)

  /**
   * The account on screen changed, so the previous one's numbers go with it.
   *
   * Cleared here rather than inside the read below, because that one also runs
   * when this tab comes back to the foreground: blanking the cards on every
   * refocus would trade a stale number for a flashing one.
   */
  useEffect(() => {
    setIsLoading(true)
    setNotFound(false)
    setRatingCategories([])
    setViewsCount(null)
    setTargetOnline(null)
    setCanViewGames(true)
    setTargetRelation('none')
    setActivePanel('overview')
  }, [trimmedTarget, viewer])

  /**
   * Asks for the profile again whenever the reader comes back to this document —
   * a tab switch, a window focus, or the history navigation that restores the
   * page from the bfcache with its state, and therefore its staleness, intact.
   * One read per arrival: focus and visibilitychange both fire for the same
   * switch, and the read below stamps its own arrival so a fresh page does not
   * pay for a second round trip.
   */
  const [ratingRefreshTick, setRatingRefreshTick] = useState(0)
  const ratingRefreshedAt = useRef(0)
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - ratingRefreshedAt.current < 1500) return
      ratingRefreshedAt.current = now
      setRatingRefreshTick((tick) => tick + 1)
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  /**
   * The account's own facts, joined date and friends count ride the same friends
   * overview the owner's panel reads. The presence chip rides that same answer:
   * the route is told who is reading (`viewer`), so the account's stance —
   * everyone, friends or nobody — is applied to *this* reader rather than only
   * to the reader's own friend list. A reader the stance excludes is told
   * nothing (`presence` is null) and sees the off dot, which is not the same as
   * being told the account is offline.
   */
  useEffect(() => {
    ratingRefreshedAt.current = Date.now()
    let cancelled = false
    void (async () => {
      try {
        const [overviewResponse, ratingResponse] = await Promise.all([
          fetch(
            `/api/profile?action=friends&username=${encodeURIComponent(
              trimmedTarget,
            )}&viewer=${encodeURIComponent(viewer)}`,
          ),
          fetch(`/api/profile/rating?username=${encodeURIComponent(trimmedTarget)}`),
        ])
        if (cancelled) return
        if (overviewResponse.status === 404) {
          setNotFound(true)
          setIsLoading(false)
          return
        }
        if (!overviewResponse.ok) {
          setIsLoading(false)
          return
        }
        const overview = (await overviewResponse.json().catch(() => ({}))) as FriendsOverviewResponse
        setJoinedAt(typeof overview.joinedAt === 'number' ? overview.joinedAt : null)
        setFriendsCount(Array.isArray(overview.friends) ? overview.friends.length : 0)
        setTargetOnline(typeof overview.presence === 'boolean' ? overview.presence : null)
        setCanViewGames(overview.canViewGames !== false)

        // The visitor's stance with the account on screen, measured against the
        // account's own lists: being among its `friends` is the friendship; being
        // in its `incomingRequests` means this reader already sent a request that
        // sits unanswered; being in its `outgoingRequests` means the account has
        // asked this reader, and the visitor's button row is the place that
        // question gets answered. Case-insensitive against display names: the
        // stored name keeps the account's own casing, the reader's is lower.
        {
          const visitor = (viewerName || viewer).trim().toLowerCase()
          const holds = (names: string[] | undefined) =>
            Array.isArray(names) && Boolean(visitor) &&
            names.some((name) => typeof name === 'string' && name.trim().toLowerCase() === visitor)
          setTargetRelation(
            holds(overview.friends)
              ? 'friend'
              : holds(overview.outgoingRequests)
                ? 'incoming'
                : holds(overview.incomingRequests)
                  ? 'outgoing'
                  : 'none',
          )
        }

        if (ratingResponse.ok) {
          const payload = (await ratingResponse.json().catch(() => ({}))) as RatingResponse
          setViewsCount(typeof payload.views === 'number' ? payload.views : 0)
          setProfileFlagged(payload.flagged === true)
          setRatingCategories(
            Array.isArray(payload.categories)
              ? payload.categories
                  .filter((entry): entry is CategoryEntry =>
                    Boolean(entry) &&
                    RATING_CATEGORY_IDS.includes(entry?.category as RatingCategory),
                  )
                  .map((entry) => ({
                    category: entry.category as RatingCategory,
                    rating: typeof entry.rating === 'number' ? entry.rating : 1200,
                    gamesPlayed: typeof entry.gamesPlayed === 'number' ? entry.gamesPlayed : 0,
                    change: Number.isFinite(entry.change) ? entry.change : 0,
                    history: Array.isArray(entry.history) ? entry.history : [],
                    historyDates: Array.isArray(entry.historyDates) ? entry.historyDates : [],
                  }))
              : [],
          )
        }
        setIsLoading(false)
      } catch {
        if (!cancelled) setIsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [trimmedTarget, viewer, viewerName, ratingRefreshTick, socialTick])

  /**
   * The visit is recorded, once per mount, the same POST the peek used — the
   * count on the facts strap above is fed by it. Self-views and anonymous looks
   * are refused by the route itself.
   */
  useEffect(() => {
    if (!viewer || !trimmedTarget) return
    void fetch('/api/profile/views', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        profileUsername: trimmedTarget,
        viewerUsername: viewer,
      }),
    }).catch(() => null)
    // Fired on the target's name only: restarting on other state would push the
    // visited player's count off with every refresh this tab lives through.
  }, [trimmedTarget, viewer])

  const handleSendFriendRequest = async () => {
    const fromUsername = (viewerName || viewer).trim()
    if (!fromUsername) {
      showAppToast('ابتدا وارد حساب کاربری شوید.')
      return
    }
    setIsSendingFriendRequest(true)
    try {
      const response = await fetch('/api/profile?action=sendFriendRequest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromUsername,
          toUsername: trimmedTarget,
        }),
      })
      const payload = (await response.json().catch(() => ({}))) as {
        error?: { message?: string }
      }
      if (!response.ok) {
        showAppToast(payload.error?.message ?? 'ارسال درخواست دوستی انجام نشد.')
        return
      }
      showAppToast(`درخواست دوستی برای ${trimmedTarget} ارسال شد.`, 'success')
      // The request now sits on the account's incoming list, so the row reads
      // "sent" rather than offering a second one.
      setTargetRelation('outgoing')
    } catch {
      showAppToast('خطا در ارسال درخواست دوستی.')
    } finally {
      setIsSendingFriendRequest(false)
    }
  }

  /**
   * Answers the account's own request — the state that arrives with the
   * account in its `outgoingRequests` list. Accepting makes the two friends;
   * rejecting returns the row to its unacquainted state. Either way the
   * overview is read again afterwards, because acceptance moves the account's
   * friends count on the facts strap.
   */
  const handleRespondToTargetRequest = async (respond: 'accept' | 'reject') => {
    const fromUsername = (viewerName || viewer).trim()
    if (!fromUsername) {
      showAppToast('ابتدا وارد حساب کاربری شوید.')
      return
    }
    setIsResponding(true)
    try {
      const response = await fetch('/api/profile?action=respondFriendRequest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: fromUsername,
          fromUsername: trimmedTarget,
          action: respond,
        }),
      })
      const payload = (await response.json().catch(() => ({}))) as {
        error?: { message?: string }
      }
      if (!response.ok) {
        showAppToast(payload.error?.message ?? 'پاسخ به درخواست دوستی انجام نشد.')
        return
      }
      setTargetRelation(respond === 'accept' ? 'friend' : 'none')
      setSocialTick((tick) => tick + 1)
      showAppToast(
        respond === 'accept'
          ? `درخواست ${trimmedTarget} تایید شد.`
          : `درخواست ${trimmedTarget} رد شد.`,
      )
    } catch {
      showAppToast('خطا در ثبت پاسخ درخواست دوستی.')
    } finally {
      setIsResponding(false)
    }
  }

  /** Ends the friendship with the account on screen; the row returns to its offer. */
  const handleRemoveTargetFriend = async () => {
    const fromUsername = (viewerName || viewer).trim()
    if (!fromUsername) {
      showAppToast('ابتدا وارد حساب کاربری شوید.')
      return
    }
    setIsResponding(true)
    try {
      const response = await fetch('/api/profile?action=removeFriend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: fromUsername,
          friendUsername: trimmedTarget,
        }),
      })
      const payload = (await response.json().catch(() => ({}))) as {
        error?: { message?: string }
      }
      if (!response.ok) {
        showAppToast(payload.error?.message ?? 'حذف دوست انجام نشد.')
        return
      }
      setTargetRelation('none')
      setSocialTick((tick) => tick + 1)
      showAppToast(`${trimmedTarget} از لیست دوستان حذف شد.`)
    } catch {
      showAppToast('خطا در حذف دوست.')
    } finally {
      setIsResponding(false)
    }
  }

  /**
   * Takes the reader to the game room to play the account on screen. The
   * presence chip is the only word on whether the friend is here: an account
   * that is offline (or hides its presence from this reader) is told so
   * instead of being handed a room nobody will answer in.
   */
  const handlePlayWithFriend = () => {
    if (targetOnline !== true) {
      showAppToast(`${trimmedTarget} در حال حاضر آفلاین است؛ لطفاً بعداً دوباره تلاش کنید.`)
      return
    }
    router.push('/?tab=game')
  }

  const joinedLabel = joinedAt
    ? new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'short', year: 'numeric' }).format(
        new Date(joinedAt),
      )
    : '—'

  /**
   * The sidebar's exit, adapted to a page that does not own the shell's state:
   * the session lives in this browser's storage alone, so clearing it is the
   * whole of leaving, and the reader lands back on the profile section to sign
   * in again — which is where the rail's own two buttons would take them.
   */
  const handleSidebarLogout = () => {
    localStorage.removeItem(PROFILE_USERNAME_STORAGE_KEY)
    clearAllStoredSessions()
    setViewerName('')
    showAppToast('با موفقیت از حساب کاربری خارج شدید.')
    router.push('/?tab=profile')
  }

  return (
    <main className="flex min-h-[100dvh] flex-col text-slate-100 lg:flex-row bg-[#161616]">
      {/* The rail is on screen from the first paint, exactly as the home page
          mounts it: `lg:contents` keeps it a direct flex child, so its own
          `hidden` times it to the rail's breakpoint. */}
      <div className="hidden lg:contents">
        <HomeSidebar
          activeDestinationId="profile"
          isAuthenticated={viewerName.length > 0}
          username={viewerName}
          onOpenAuthForm={(mode) =>
            router.push(mode === "register" ? "/signup" : "/login")
          }
          onLogout={handleSidebarLogout}
          onSelect={(destination) => {
            if (destination.href) {
              router.push(destination.href)
              return
            }
            router.push(`/?tab=${destination.id}`)
          }}
        />
      </div>

      {/* Full width and hanging from the top, exactly as the owner's profile page
          reads: the section runs the content column edge to edge and stops at the
          rail, rather than sitting as one centred card in it. */}
      <div className="flex flex-1 items-start">{content()}</div>

      {/* The phone's bottom bar navigates on its own — its taps push the same
          routes the rail's rows push — and its `order-last` holds it at the
          foot of the column the way it sits on every other page. */}
      <MobileTabBar activeTab="profile" />
    </main>
  )

  function content() {
    if (notFound) {
      return (
        <section className="w-full rounded-none bg-gradient-to-b from-[#242424] to-[#1B1B1B] px-5 py-16 text-center">
          <p className="text-sm font-semibold text-slate-200">کاربر پیدا نشد</p>
          <p className="mt-2 text-xs leading-6 text-slate-400">
            حسابی با نام «{trimmedTarget}» اینجا نیست.
          </p>
        </section>
      )
    }
    return (<>
      <section className="w-full space-y-5 rounded-none bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5 shadow-none">
        {/* The identity row, drawn from the reader's own profile: the picture at
            the left edge and the name flowing away from it. What is taken off is
            what belongs to the owner — the exit button and the account pencil —
            and nothing else: the facts strap keeps reading who is this. */}
        <div className="flex flex-row-reverse items-center gap-4">
          <ProfileAvatar name={trimmedTarget} size={96} />
          <div className="relative min-w-0 flex-1 flex flex-col lg:block">
            {/* On the phone this column is the owner's own arrangement: the facts
                strap leads (`order-first`), and the name row follows it with its
                `mt-4`; from lg up plain block flow takes the column back — order
                falls away and the gaps return to their desktop values. The
                wrapper classes are the ones the reader's own profile carries. */}
            <div
              dir="ltr"
              className="mt-4 flex items-center gap-2 lg:mt-0 lg:pr-8"
            >
              <p
                className="truncate text-base font-bold text-white"
                data-testid="profile-username-value"
              >
                {trimmedTarget}
              </p>
              <span
                dir="rtl"
                className="ml-auto flex shrink-0 items-baseline gap-1.5 whitespace-nowrap text-xs text-slate-400 lg:hidden"
              >
                عضو از <span className="font-semibold text-slate-200">{joinedLabel}</span>
              </span>
            </div>
            {/* The same facts strap the owner's profile reads from. A null here
                is "not told" — the account's stance hides its presence from
                this reader — but the chip still stays in the strap and reads
                as the off dot, so the section does not vanish depending on a
                privacy setting. */}
            <div
              className="order-first mt-0 flex flex-wrap items-center justify-start gap-x-6 gap-y-2 text-xs text-slate-400 lg:mt-4"
              data-testid="profile-joined-banner"
            >
              {isLoading ? null : (
                <span className="flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-full ${targetOnline === true ? 'bg-[#80B84B]' : 'bg-[#565650]'}`}
                    aria-hidden="true"
                  />
                  {targetOnline === true ? 'آنلاین' : 'آفلاین'}
                </span>
              )}
              <span
                data-testid="profile-friends-count-banner"
                className="flex items-center gap-1.5"
              >
                <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-slate-200">{friendsCount}</span> دوست
                </span>
              </span>
              {viewsCount !== null ? (
                <span
                  data-testid="profile-views-count-banner"
                  className="flex items-center gap-1.5"
                >
                  <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="font-semibold text-slate-200">{viewsCount}</span> بازدید
                  </span>
                </span>
              ) : null}
              <span className="hidden lg:flex ms-auto">
                عضو از <span className="font-semibold text-slate-200">{joinedLabel}</span>
              </span>
            </div>
            {!isLoading && trimmedTarget.toLowerCase() !== viewerName.toLowerCase() ? (
              targetRelation === 'incoming' ? (
                /* The account has asked this reader to be friends, so the row
                    is the question's answer: two buttons where the add button
                    would lie. Accepting makes them friends and the row becomes
                    the undo; rejecting dissolves the request and the row
                    returns to its offer. */
                <div className="mt-3 -ml-2 flex w-[calc(100%_-_0.5rem)] gap-2 lg:mx-0 lg:ml-0 lg:w-full">
                  <button
                    type="button"
                    onClick={() => handleRespondToTargetRequest('accept')}
                    disabled={isResponding}
                    data-testid="profile-accept-friend"
                    className={`${relationButtonClass} flex-1 bg-emerald-700 hover:bg-emerald-600`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
                      <path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" fill="currentColor" />
                    </svg>
                    {isResponding ? '…' : 'تایید دوستی'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondToTargetRequest('reject')}
                    disabled={isResponding}
                    data-testid="profile-reject-friend"
                    className={`${relationButtonClass} flex-1 bg-rose-800 hover:bg-rose-700`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
                      <path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z" fill="currentColor" />
                    </svg>
                    {isResponding ? '…' : 'رد دوستی'}
                  </button>
                </div>
              ) : targetRelation === 'friend' ? (
                <div className="mt-3 flex w-[calc(100%_-_0.5rem)] items-stretch gap-2 lg:mx-0 lg:w-full">
                  <button
                    type="button"
                    onClick={handlePlayWithFriend}
                    data-testid="profile-play-friend"
                    aria-label="بازی با دوست"
                    title="بازی با دوست"
                    className="group relative flex w-8 shrink-0 items-center justify-center overflow-hidden rounded-[4px] shadow-[0_1px_1px_rgba(0,0,0,0.7),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,filter] duration-150 hover:brightness-110 active:translate-y-[2px] active:shadow-[0_1px_2px_rgba(0,0,0,0.5)]"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 scale-110 [background-image:conic-gradient(#d6d6d6_0_25%,#8a8a8a_0_50%,#d6d6d6_0_75%,#8a8a8a_0_100%)] [background-size:16px_16px] blur-[1px]"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-[4px] shadow-[inset_0_1px_0_rgba(255,255,255,0.3),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45)] group-active:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4)]"
                    />
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="relative h-6 w-6 shrink-0 overflow-visible [filter:drop-shadow(0_-1px_0_rgba(255,255,255,0.75))_drop-shadow(0_1px_1px_rgba(0,0,0,0.55))]"
                    >
                      <path d="M15 2H9V9H2V15H9V22H15V15H22V9H15Z" fill="#3A7D78" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveTargetFriend}
                    disabled={isResponding}
                    data-testid="profile-remove-friend"
                    className={`${relationButtonClass} flex-1 bg-[#2A2A2A] hover:bg-[#333333]`}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
                      <path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z" fill="currentColor" />
                    </svg>
                    {isResponding ? '…' : 'لغو دوستی'}
                  </button>
                </div>
              ) : targetRelation === 'outgoing' ? (
                /* The reader's own request is still on the account's desk: the
                    offer would send a second one that the route refuses, so
                    the row says where things stand instead. */
                <button
                  type="button"
                  disabled
                  data-testid="profile-outgoing-request"
                  className={`${relationButtonClass} mt-3 w-[calc(100%_-_0.5rem)] bg-[#2F5F8F] lg:mx-0 lg:w-full`}
                >
                  درخواست ارسال شده
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSendFriendRequest}
                  disabled={isSendingFriendRequest}
                  data-testid="profile-add-friend"
                  className={`${relationButtonClass} mt-3 -ml-2 w-[calc(100%_-_0.5rem)] bg-[#2F5F8F] hover:bg-[#3A73A8] lg:mx-0 lg:ml-0 lg:w-full`}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
                    <path d="M19 11H13V5h-2v6H5v2h6v6h2v-6h6z" fill="currentColor" />
                  </svg>
                  {isSendingFriendRequest ? 'در حال ارسال…' : 'افزودن دوست'}
                </button>
              )
            ) : null}
          </div>
        </div>

        {/* Two tabs, drawn like the owner's own tab row: one full-width rule with
            the heavy underline sitting on the live one. Friends and notifications
            are the owner's private panels and have no place on a visit. */}
        <div
          className="flex border-b border-[#3A3A3A]"
          role="tablist"
          aria-label="بخش‌های پروفایل"
          data-testid="profile-tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === 'overview'}
            onClick={() => setActivePanel('overview')}
            data-testid="profile-tab-overview"
            className={
              activePanel === 'overview'
                ? '-mb-px flex-1 border-b-2 px-2 py-2 text-sm font-semibold transition border-sky-300 text-white'
                : '-mb-px flex-1 border-b-2 px-2 py-2 text-sm font-semibold transition border-transparent text-slate-400 hover:text-slate-200'
            }
          >
            نمای کلی
          </button>
          {canViewGames ? (
            <button
              type="button"
              role="tab"
              aria-selected={activePanel === 'games'}
              onClick={() => setActivePanel('games')}
              data-testid="profile-tab-games"
              className={
                activePanel === 'games'
                  ? '-mb-px flex-1 border-b-2 px-2 py-2 text-sm font-semibold transition border-sky-300 text-white'
                  : '-mb-px flex-1 border-b-2 px-2 py-2 text-sm font-semibold transition border-transparent text-slate-400 hover:text-slate-200'
              }
            >
              بازی‌ها
            </button>
          ) : null}
        </div>

        {activePanel === 'overview' ? (
          <div className="profile-tab-pane" data-testid="profile-pane-overview">
            {!isLoading ? (
              <>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  {RATING_CATEGORY_IDS.map((category) => {
                    const stat = ratingCategories.find((entry) => entry.category === category)
                    return (
                      <ProfileRatingCard
                        key={category}
                        category={category}
                        rating={stat?.rating ?? 1200}
                        gamesPlayed={stat?.gamesPlayed ?? 0}
                        change={stat?.change ?? 0}
                        history={stat?.history ?? []}
                        historyDates={stat?.historyDates ?? []}
                        flagged={profileFlagged}
                      />
                    )
                  })}
                </div>
                {canViewGames ? (
                  <div className="mt-2 space-y-2">
                    <p className="text-sm font-semibold text-slate-200">اخیر</p>
                    <GameHistoryPanel
                      limit={25}
                      compact
                      ownerOverride={{ username: trimmedTarget.toLowerCase(), kind: 'account' }}
                    />
                  </div>
                ) : (
                  <p
                    className="mt-2 text-xs text-slate-400"
                    data-testid="profile-games-private"
                  >
                    تاریخچه بازی‌های این کاربر خصوصی است.
                  </p>
                )}
              </>
            ) : (
              <p className="text-xs text-slate-400" data-testid="profile-visit-loading">
                در حال خواندن پروفایل…
              </p>
            )}
          </div>
        ) : null}

        {activePanel === 'games' && canViewGames ? (
          <div className="profile-tab-pane">
            <GameHistoryPanel
              ownerOverride={{ username: trimmedTarget.toLowerCase(), kind: 'account' }}
            />
          </div>
        ) : null}
      </section>
    </>
  )
}

}
