'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import {
  ChevronLeft,
  Info,
  Loader2,
  LogOut,
  Pencil,
  Save,
  Shield,
  Swords,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'

import { IranSearchIcon } from '@/components/clubs/iran-search-icon'
import { ClubPageShell } from '@/components/clubs/club-shell'
import { EmblemArtwork, EmblemPicker, CLUB_FLAG_EMBLEM_TINT } from '@/components/clubs/club-emblem'
import { ClubLayersEditor } from '@/components/clubs/club-layers-editor'
import { ChallengeComposeDialog, ChallengeInboxDialog } from '@/components/clubs/club-challenges'
import { ClubDialogLayer } from '@/components/clubs/club-dialog-layer'
import type { ClubThemeId } from '@/components/clubs/club-theme-switcher'
import {
  ClubClientError,
  disbandClub,
  fetchClub,
  joinClub,
  leaveClub,
  setClubWarEnabled,
  transferClubLeadership,
  updateClub,
} from '@/lib/clubs/client'
import {
  CLUB_DESCRIPTION_MAX,
  CLUB_NAME_MAX,
  CLUB_TAG_MAX,
  warWindow,
  type ClubEmblem as EmblemId,
} from '@/lib/clubs/rules'
import type { ClubDetail, ClubMemberView } from '@/lib/clubs/types'

const inputClass =
  'club-input w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition'
const labelClass = 'club-label block space-y-2 text-xs font-bold'
const primaryButton =
  'club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'club-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50'
const dangerButton =
  'club-btn-danger inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50'
const glassPanel = 'club-panel rounded-[28px]'
const glassCard = 'club-card rounded-2xl border'

type ConfirmRequest = {
  title: string
  message: string
  confirmLabel: string
  tone: 'danger' | 'default'
  action: () => Promise<void> | void
}

export function ClubDetailPage({ clubId }: { clubId: string }) {
  const [club, setClub] = useState<ClubDetail | null>(null)
  const [viewer, setViewer] = useState<{ username: string; profileId: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const theme: ClubThemeId = 'royale'
  const [memberCard, setMemberCard] = useState<ClubMemberView | null>(null)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const [managementOpen, setManagementOpen] = useState(false)
  const [challengeDialog, setChallengeDialog] = useState<'inbox' | 'send' | null>(null)

  useEffect(() => {
    if (!confirmRequest && !memberCard && !managementOpen && !challengeDialog) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setConfirmRequest(null)
      setMemberCard(null)
      setManagementOpen(false)
      setChallengeDialog(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmRequest, memberCard, managementOpen, challengeDialog])

  const load = useCallback(async () => {
    setError(null)
    try {
      const result = await fetchClub(clubId)
      setClub(result.club)
      setViewer(result.viewer)
    } catch (loadError: unknown) {
      setError(
        loadError instanceof ClubClientError
          ? loadError.message
          : 'اطلاعات باشگاه خوانده نشد.',
      )
    } finally {
      setLoading(false)
    }
  }, [clubId])

  useEffect(() => {
    void load()
  }, [load])

  const ask = useCallback((request: ConfirmRequest) => {
    setConfirmRequest(request)
  }, [])

  const handleJoin = useCallback(async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await joinClub(clubId)
      await load()
    } catch (joinError: unknown) {
      setError(
        joinError instanceof ClubClientError
          ? joinError.message
          : 'عضویت ممکن نشد.',
      )
    } finally {
      setBusy(false)
    }
  }, [busy, clubId, load])

  const performLeave = useCallback(async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await leaveClub(clubId)
      window.location.href = '/clubs'
    } catch (leaveError: unknown) {
      setError(
        leaveError instanceof ClubClientError
          ? leaveError.message
          : 'خروج از باشگاه ممکن نشد.',
      )
      setBusy(false)
    }
  }, [busy, clubId])

  const requestLeave = useCallback(() => {
    if (busy || !club) return
    ask({
      title: 'خروج از باشگاه',
      message: `از باشگاه «${club.name}» خارج می‌شوی؟`,
      confirmLabel: 'خروج',
      tone: 'danger',
      action: performLeave,
    })
  }, [busy, club, ask, performLeave])

  const performDisband = useCallback(async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await disbandClub(clubId)
      window.location.href = '/clubs'
    } catch (disbandError: unknown) {
      setError(
        disbandError instanceof ClubClientError
          ? disbandError.message
          : 'انحلال باشگاه ممکن نشد.',
      )
      setBusy(false)
    }
  }, [busy, clubId])

  const requestDisband = useCallback(() => {
    if (busy || !club) return
    ask({
      title: 'انحلال باشگاه',
      message: `باشگاه «${club.name}» برای همیشه منحل می‌شود و همهٔ اعضا آزاد می‌شوند. مطمئنی؟`,
      confirmLabel: 'انحلال باشگاه',
      tone: 'danger',
      action: performDisband,
    })
  }, [busy, club, ask, performDisband])

  const handleWarToggle = useCallback(async () => {
    if (busy || !club) return
    setBusy(true)
    setError(null)
    try {
      await setClubWarEnabled(clubId, !club.warEnabled)
      await load()
    } catch (toggleError: unknown) {
      setError(
        toggleError instanceof ClubClientError
          ? toggleError.message
          : 'تغییر وضعیت جنگ ممکن نشد.',
      )
    } finally {
      setBusy(false)
    }
  }, [busy, club, clubId, load])

  const performTransfer = useCallback(
    async (member: ClubMemberView) => {
      if (busy) return
      setBusy(true)
      setError(null)
      try {
        await transferClubLeadership(clubId, member.profileId)
        await load()
      } catch (transferError: unknown) {
        setError(
          transferError instanceof ClubClientError
            ? transferError.message
            : 'انتقال مدیریت ممکن نشد.',
        )
      } finally {
        setBusy(false)
      }
    },
    [busy, clubId, load],
  )

  const requestTransfer = useCallback(
    (member: ClubMemberView) => {
      if (busy) return
      setMemberCard(null)
      ask({
        title: 'انتقال مدیریت',
        message: `مدیریت باشگاه به «${member.username}» منتقل شود؟ تو دیگر مدیر نخواهی بود.`,
        confirmLabel: 'انتقال مدیریت',
        tone: 'default',
        action: () => performTransfer(member),
      })
    },
    [busy, ask, performTransfer],
  )

  const isMember = club?.myRole != null
  const isLeader = club?.myRole === 'leader'
  const otherMembership =
    club?.viewerMembership && club.viewerMembership.clubId !== club.id
      ? club.viewerMembership
      : null
  const canSendChallenge = Boolean(viewer && otherMembership?.role === 'leader')
  const pendingChallenges = club?.incomingChallengeCount ?? 0

  return (
    <ClubPageShell
      sidebarVariant="glass"
      wallpaper="club"
      theme={theme}
      mobileBarVariant="clubs"
    >
      <div className="mx-auto max-w-5xl">
        {loading ? (
          <div className={glassPanel}>
            <div className="club-soft flex items-center justify-center px-6 py-20 text-sm">
              <Loader2 className="club-gold ml-2 h-5 w-5 animate-spin" />
              در حال خواندن باشگاه…
            </div>
          </div>
        ) : !club ? (
          <div className={`${glassPanel} px-6 py-16 text-center`}>
            <Shield className="club-muted mx-auto h-10 w-10" />
            <p className="club-ink mt-3 text-sm font-black">
              {error ?? 'این باشگاه پیدا نشد.'}
            </p>
            <Link href="/clubs" className={`${secondaryButton} mt-4`}>
              بازگشت به باشگاه‌ها
            </Link>
          </div>
        ) : (
          <div className={glassPanel} data-club-layer-root="club">
            <div className="px-4 lg:px-8">
              <div className="club-rule flex flex-wrap items-center justify-between gap-2 border-b py-3">
                <div className="flex items-center gap-2">
                  <Link
                    href="/clubs/war"
                    className="club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    جنگ باشگاه‌ها
                  </Link>
                  <Link
                    href="/clubs"
                    aria-label="دیدن همهٔ باشگاه‌ها"
                    title="همهٔ باشگاه‌ها"
                    className="club-gold-icon inline-flex h-8 w-8 items-center justify-center rounded-full transition hover:scale-105"
                  >
                    <IranSearchIcon className="h-5 w-5" />
                  </Link>
                </div>
              </div>
            </div>

            <div className="relative px-4 py-6 lg:px-8 lg:py-8">
              {error ? (
                <div className="club-error mb-5 rounded-xl border px-4 py-3 text-sm">
                  {error}
                </div>
              ) : null}

              <header dir="ltr" className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1.75fr)] gap-x-3 text-center lg:grid-cols-3 lg:min-h-[370px] lg:gap-x-8">
                <div className="relative">
                  {/* The flag is drawn in two pieces: the cloth (top 90% of the
                      artwork) keeps its aspect ratio, and the pole below it (a
                      uniform strip in the PNG) stretches to the bottom of the row,
                      so a long description never leaves the pole floating. The
                      height calc cancels the negative top margin and adds what
                      sits between the row and the members box's top edge: nothing
                      below lg (the members heading is `hidden lg:flex`, and the
                      royale wrapper has no top margin on mobile), and 64px at lg
                      (24px wrapper margin + 28px heading row + 12px heading
                      margin), divided by the 1.1356 scale so the scaled pole
                      still lands there. The pole tip must always touch the
                      members box: if the heading's visibility or the margins
                      around the members box change, this calc changes with
                      them. (The non-royale branch adds mt-8 to its section, so
                      enabling a theme other than royale needs a matching
                      offset.) */}
                  <div className="pointer-events-none relative left-1/2 z-10 -mt-[107px] flex h-[calc(100%_+_107px)] w-[220px] -translate-x-[55%] flex-col drop-shadow-[0_12px_24px_rgba(0,0,0,0.45)] sm:-mt-[90px] sm:h-[calc(100%_+_90px)] sm:w-60 lg:-mt-[144px] lg:h-[calc((100%_+_208px)/1.1356)] lg:w-[380px] lg:-translate-x-1/2 lg:origin-top lg:scale-[1.1356]">
                    <div className="relative aspect-[806/972] w-full shrink-0 overflow-hidden">
                      {/* The marker sits on the box, not on the 11px text: the layout
                          editor (`club-layers-editor.tsx`, Cmd+Shift+L) drags whatever
                          carries `data-club-layer`, and a tag the size of its letters
                          could not be grabbed. The box is centred on the anchor with a
                          negative margin rather than a transform, so what the editor
                          bakes is only what it moved. Position is the one saved from
                          the editor run at 575px: left 51%, top 60.7% of the banner,
                          i.e. 67.44% of the cloth clip. */}
                      <Image
                        src="/club-banner.png?v=4"
                        alt=""
                        width={806}
                        height={1080}
                        aria-hidden="true"
                        data-club-layer="banner"
                        className="pointer-events-none h-auto w-full select-none"
                      />
                      {/* Centred on the flag cloth, sized relative to the banner.
                          Same box and negative margins as the tag below. The
                          translates are the nudges saved from the layout editor
                          (`club-layers-editor.tsx`, Cmd+Shift+L): 3px/-6px at
                          835px and 4px/-10px at 1052px, so the emblem sits
                          exactly on the spots picked there. */}
                      <div
                        data-club-layer="emblem"
                        className="pointer-events-auto absolute left-1/2 top-[53.33%] -ml-7 -mt-7 h-14 w-14 translate-x-[3px] -translate-y-1.5 drop-shadow-[0_8px_18px_rgba(0,0,0,0.5)] sm:-ml-8 sm:-mt-8 sm:h-16 sm:w-16 lg:-ml-12 lg:-mt-12 lg:h-24 lg:w-24 lg:translate-x-1 lg:-translate-y-2.5"
                      >
                        <EmblemArtwork
                          emblem={club.emblem}
                          tint={CLUB_FLAG_EMBLEM_TINT}
                          className="pointer-events-none h-full w-full select-none object-contain"
                        />
                      </div>
                      <div
                        data-club-layer="tag"
                        className="pointer-events-auto absolute left-[51%] top-[67.44%] -ml-12 flex min-h-10 min-w-24 translate-x-[1px] translate-y-[13px] items-start justify-center sm:translate-x-0 sm:translate-y-0"
                      >
                      <span
                        className="text-[11px] font-bold text-[color:var(--club-chip-text)]"
                        dir="ltr"
                      >
                        {club.tag}
                      </span>
                      </div>
                      {/* The leader-supplied ribbon strip that runs under the tag:
                          93.3% of the cloth width (its own 752/806), centred on
                          the tag's 51% column. The top sits just under the tag
                          box's bottom edge (67.44% + 40px), plus the 13px base
                          nudge the tag carries, hence the two calcs. z-20 keeps it
                          above every other flag layer. The lg translate/scale is
                          the placement saved from the editor at 1219px. */}
                      <div
                        data-club-layer="tag-ribbon"
                        className="pointer-events-none absolute left-[4.35%] top-[calc(67.44%_+_50px)] z-20 w-[93.3%] [container-type:inline-size] sm:top-[calc(67.44%_+_40px)] lg:origin-top-left lg:translate-x-[85px] lg:translate-y-[111px] lg:scale-[0.508]"
                      >
                        <WarRibbonCountdown />
                        <Image
                          src="/club-tag-ribbon.png"
                          alt=""
                          width={752}
                          height={125}
                          aria-hidden="true"
                          className="pointer-events-none relative z-10 h-auto w-full select-none"
                        />
                      </div>
                    </div>
                    {/* The pole strip of the same artwork, stretched vertically (the
                        strip is uniform, so no detail is lost) to keep its tip on the
                        bottom edge of the row. 1000% shows exactly the bottom tenth of
                        the image, the part the cloth clip above cuts off. */}
                    <div className="relative flex-1 overflow-hidden">
                      <Image
                        src="/club-banner.png?v=4"
                        alt=""
                        width={806}
                        height={1080}
                        aria-hidden="true"
                        draggable={false}
                        className="pointer-events-none absolute bottom-0 left-0 h-[1000%] w-full select-none"
                      />
                    </div>
                  </div>
                </div>
                <div dir="rtl" className="col-span-1 lg:col-span-2">
                  <h1
                    data-club-layer="title"
                    className="club-title bg-clip-text text-2xl font-black leading-tight text-transparent break-words [overflow-wrap:anywhere] min-[360px]:text-3xl lg:text-5xl"
                  >
                    {club.name}
                  </h1>
                  {/* Always in the flow, even with no description: the space of one
                      line is reserved so the stats below do not jump when a club
                      clears its text, and the reader is not shown an empty gap
                      opening and closing between visits. */}
                  <p
                    data-club-layer="description"
                    className="club-soft mx-auto mt-3 min-h-6 max-w-2xl text-[11px] font-bold leading-6 break-words [overflow-wrap:anywhere] lg:text-sm !text-white"
                  >
                    {club.description}
                  </p>

                  <ClubStats club={club} />

                  <div
                    data-club-layer="actions"
                    className="mt-4 flex flex-wrap items-center justify-center gap-2"
                  >
                    {!isMember ? (
                      viewer ? (
                        otherMembership ? (
                          <>
                            {canSendChallenge ? (
                              <button
                                type="button"
                                onClick={() => setChallengeDialog('send')}
                                className={primaryButton}
                                data-testid="club-challenge-send-button"
                              >
                                <Swords className="h-4 w-4" />
                                چالش
                              </button>
                            ) : null}
                            <Link
                              href={`/clubs/${otherMembership.clubId}`}
                              className={secondaryButton}
                              title="تو در حال حاضر عضو یک باشگاه هستی."
                            >
                              <Shield className="h-4 w-4" />
                              باشگاه من
                            </Link>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleJoin()}
                            disabled={busy}
                            className={primaryButton}
                          >
                            {busy ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <UserPlus className="h-4 w-4" />
                            )}
                            عضویت در باشگاه
                          </button>
                        )
                      ) : (
                        <Link href="/login" className={primaryButton}>
                          <UserPlus className="h-4 w-4" />
                          ورود برای عضویت
                        </Link>
                      )
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setChallengeDialog('inbox')}
                          className={`${primaryButton} relative`}
                          aria-label={
                            pendingChallenges > 0
                              ? `چالش‌های باشگاه، ${pendingChallenges.toLocaleString('fa-IR')} در انتظار`
                              : 'چالش‌های باشگاه'
                          }
                          data-testid="club-challenge-inbox-button"
                        >
                          <Swords className="h-4 w-4" />
                          چالش
                          {pendingChallenges > 0 ? (
                            <span
                              className="absolute -left-2 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-[#ffe9a8] bg-[#a92f2f] px-1 text-[10px] font-black text-white shadow"
                              dir="ltr"
                            >
                              {pendingChallenges.toLocaleString('fa-IR')}
                            </span>
                          ) : null}
                        </button>
                        {!isLeader ? (
                          <button
                            type="button"
                            onClick={requestLeave}
                            disabled={busy}
                            className={secondaryButton}
                          >
                            <LogOut className="h-4 w-4" />
                            خروج از باشگاه
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              </header>

              {theme === 'royale' ? (
                <div className="mt-0 lg:mt-6">
                  <MembersHeading
                    isLeader={isLeader}
                    onOpenManagement={() => setManagementOpen(true)}
                  />
                  <MembersCard
                    theme={theme}
                    club={club}
                    viewer={viewer}
                    isLeader={isLeader}
                    busy={busy}
                    onOpenManagement={() => setManagementOpen(true)}
                    onTransfer={requestTransfer}
                    onOpenMember={setMemberCard}
                  />
                </div>
              ) : (
                <>
                  <section className="mt-8">
                    <MembersHeading
                      isLeader={isLeader}
                      onOpenManagement={() => setManagementOpen(true)}
                    />
                    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[1.55fr_1fr]">
                      <MembersCard
                        theme={theme}
                        club={club}
                        viewer={viewer}
                        isLeader={isLeader}
                        busy={busy}
                        onOpenManagement={() => setManagementOpen(true)}
                        onTransfer={requestTransfer}
                        onOpenMember={setMemberCard}
                      />
                      <div className="space-y-3">
                        {isLeader ? (
                          <div className={`${glassCard} p-4`}>
                            <ManagementCard
                              club={club}
                              busy={busy}
                              editing={editing}
                              onToggleEditing={() => setEditing((open) => !open)}
                              onWarToggle={handleWarToggle}
                              onDisband={requestDisband}
                              onSaved={async () => {
                                setEditing(false)
                                await load()
                              }}
                            />
                          </div>
                        ) : null}
                        <div className={`${glassCard} p-4`}>
                          <WarCard />
                        </div>
                      </div>
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
        )}

        {challengeDialog === 'send' && club ? (
          <ChallengeComposeDialog club={club} onClose={() => setChallengeDialog(null)} />
        ) : null}

        {challengeDialog === 'inbox' && club ? (
          <ChallengeInboxDialog
            club={club}
            canRespond={isLeader}
            onClose={() => setChallengeDialog(null)}
            onChanged={(pendingCount) => {
              setClub((current) =>
                current ? { ...current, incomingChallengeCount: pendingCount } : current,
              )
              void load()
            }}
          />
        ) : null}

        {managementOpen && isLeader && club ? (
          <ManagementDialog
            club={club}
            busy={busy}
            editing={editing}
            onToggleEditing={() => setEditing((open) => !open)}
            onWarToggle={handleWarToggle}
            onDisband={requestDisband}
            onSaved={async () => {
              setEditing(false)
              await load()
            }}
            onClose={() => setManagementOpen(false)}
          />
        ) : null}

        {confirmRequest ? (
          <ConfirmDialog
            request={confirmRequest}
            onCancel={() => setConfirmRequest(null)}
            onConfirm={() => {
              const request = confirmRequest
              setConfirmRequest(null)
              void request.action()
            }}
          />
        ) : null}

        {memberCard ? (
          <MemberDialog
            member={memberCard}
            viewer={viewer}
            isLeader={isLeader}
            busy={busy}
            onClose={() => setMemberCard(null)}
            onTransfer={requestTransfer}
          />
        ) : null}
      </div>
      <ClubLayersEditor />
    </ClubPageShell>
  )
}

function MembersHeading({
  isLeader = false,
  onOpenManagement,
}: {
  isLeader?: boolean
  onOpenManagement?: () => void
}) {
  return (
    <div
      data-club-layer="members-heading"
      className="mb-3 hidden flex-wrap items-center justify-between gap-2 lg:flex"
    >
      <div className="ms-2 flex items-center gap-2">
        <h2 className="club-gold flex items-center gap-2 text-sm font-black lg:text-base">
          اعضای باشگاه
        </h2>
        {isLeader && onOpenManagement ? (
          <button
            type="button"
            onClick={onOpenManagement}
            aria-label="مدیریت باشگاه"
            title="مدیریت باشگاه"
            className="club-gold-icon flex h-7 w-7 items-center justify-center rounded-full transition hover:scale-105"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  )
}

function ClubStats({ club }: { club: ClubDetail }) {
  const [info, setInfo] = useState<'club' | 'war' | null>(null)

  return (
    <>
      <div
        data-club-layer="stats"
        className="mx-auto mt-4 grid max-w-sm grid-cols-2 items-start gap-2 sm:mt-6"
      >
        <div className="text-center">
          <button
            type="button"
            onClick={() => setInfo('club')}
            aria-label="توضیح امتیاز باشگاه"
            aria-haspopup="dialog"
            aria-expanded={info === 'club'}
            className="group relative mx-auto block w-fit cursor-pointer rounded-2xl outline-none transition focus-visible:ring-2 focus-visible:ring-[#e5b757]/70"
          >
            <Image
              src="/images/clubs/emtiaz-jang.png"
              alt=""
              width={1024}
              height={1024}
              className="mx-auto h-16 w-16 max-w-none scale-[1.04] drop-shadow-[0_8px_16px_rgba(0,0,0,0.35)] transition duration-200 group-hover:scale-105 group-active:scale-95 sm:h-24 sm:w-24 lg:h-32 lg:w-32 lg:scale-100"
            />
            <p
              className="club-gold mt-1 text-xs font-bold sm:text-sm"
              dir="ltr"
            >
              {club.rating.toLocaleString('fa-IR')}
            </p>
          </button>
        </div>
        <div className="text-center">
          <button
            type="button"
            onClick={() => setInfo('war')}
            aria-label="توضیح امتیاز جنگ"
            aria-haspopup="dialog"
            aria-expanded={info === 'war'}
            className="group relative mx-auto block w-fit cursor-pointer rounded-2xl outline-none transition focus-visible:ring-2 focus-visible:ring-[#e5b757]/70"
          >
            <Image
              src="/images/clubs/emtiaz-banafsh.png"
              alt=""
              width={1024}
              height={1024}
              className="mx-auto h-16 w-16 max-w-none scale-[1.04] drop-shadow-[0_8px_16px_rgba(0,0,0,0.35)] transition duration-200 group-hover:scale-105 group-active:scale-95 sm:h-24 sm:w-24 lg:h-32 lg:w-32 lg:scale-100"
            />
            <p
              className="club-gold mt-1 text-xs font-bold sm:text-sm"
              dir="ltr"
            >
              {club.warPoints.toLocaleString('fa-IR')}
            </p>
          </button>
        </div>
      </div>

      {info === 'club' ? (
        <InfoDialog
          title="امتیاز باشگاه"
          body="امتیاز باشگاه، میانگین امتیاز همهٔ اعضاست؛ هرچه اعضای قوی‌تری داشته باشید، این عدد بالاتر می‌رود. امتیاز بالاتر یعنی جایگاه بالاتر در فهرست باشگاه‌ها و اعتبار بیشتر برای همهٔ اعضا. با پیشرفت اعضا یا جذب بازیکنان قوی‌تر، این عدد بالا می‌رود."
          onClose={() => setInfo(null)}
        />
      ) : null}
      {info === 'war' ? (
        <InfoDialog
          title="امتیاز جنگ"
          body="امتیاز جنگ از نتیجهٔ مسابقات اعضا در جنگ ساخته می‌شود؛ هر برد یا مساوی به آن امتیاز اضافه می‌کند. هرچه بالاتر باشد، جایگاه باشگاه در جدول جنگ بهتر می‌شود. برای بالا بردنش، اعضا باید در جنگ‌ها شرکت کنند و نتیجه بسازند."
          onClose={() => setInfo(null)}
        />
      ) : null}
    </>
  )
}

function InfoDialog({
  title,
  body,
  onClose,
}: {
  title: string
  body: string
  onClose: () => void
}) {
  const titleId = useId()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <ClubDialogLayer onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="club-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id={titleId}
            className="club-dialog-title flex items-center gap-1.5 text-base font-black"
          >
            <Info className="h-4 w-4" />
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={`بستن توضیح ${title}`}
            className="club-btn-ghost rounded-lg border p-1.5 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="club-dialog-message mt-2 text-xs">{body}</p>
      </div>
    </ClubDialogLayer>
  )
}

function MembersCard({
  theme,
  club,
  viewer,
  isLeader,
  busy,
  onOpenManagement,
  onTransfer,
  onOpenMember,
}: {
  theme: ClubThemeId
  club: ClubDetail
  viewer: { username: string; profileId: string } | null
  isLeader: boolean
  busy: boolean
  onOpenManagement?: () => void
  onTransfer: (member: ClubMemberView) => void
  onOpenMember: (member: ClubMemberView) => void
}) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'rating' | 'joined'>('rating')

  const members =
    theme === 'travian'
      ? club.members
          .filter((member) =>
            member.username.toLowerCase().includes(query.trim().toLowerCase()),
          )
          .slice()
          .sort((a, b) =>
            sort === 'rating'
              ? b.rating - a.rating
              : new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime(),
          )
      : club.members

  return (
    <div
      data-club-layer="members-card"
      className={`${glassCard} overflow-hidden lg:relative`}
    >
      <div className="club-rule flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Users className="club-gold h-4 w-4" />
          <h2 className="club-gold text-sm font-black">
            {club.memberCount.toLocaleString('fa-IR')} عضو
          </h2>
          {isLeader && onOpenManagement ? (
            <button
              type="button"
              onClick={onOpenManagement}
              aria-label="مدیریت باشگاه"
              title="مدیریت باشگاه"
              className="club-gold-icon flex h-7 w-7 items-center justify-center rounded-full transition hover:scale-105 lg:hidden"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {club.myRole && typeof club.onlineMemberCount === 'number' ? (
            <span
              className="club-chip inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold"
              style={{ background: 'transparent' }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#74dd6f]" />
              {club.onlineMemberCount.toLocaleString('fa-IR')} آنلاین
            </span>
          ) : null}
          {theme === 'travian' ? (
            <>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="جستجوی عضو…"
                aria-label="جستجوی عضو"
                className="club-input w-36 rounded-md border px-2 py-1.5 text-[11px] outline-none transition"
              />
              <div
                className="club-sort-group flex overflow-hidden rounded border"
                role="group"
                aria-label="ترتیب اعضا"
              >
                <button
                  type="button"
                  aria-pressed={sort === 'rating'}
                  onClick={() => setSort('rating')}
                  className="club-sort px-2 py-1.5 text-[10px] font-bold transition"
                >
                  امتیاز
                </button>
                <button
                  type="button"
                  aria-pressed={sort === 'joined'}
                  onClick={() => setSort('joined')}
                  className="club-sort px-2 py-1.5 text-[10px] font-bold transition"
                >
                  تاریخ عضویت
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {theme === 'coc' ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 p-3 sm:grid-cols-2">
          {members.map((member) => (
            <button
              key={member.profileId}
              type="button"
              onClick={() => onOpenMember(member)}
              aria-label={`کارت بازیکن ${member.username}`}
              className={[
                'club-member-card flex w-full items-center gap-3 rounded-xl border p-3 text-right transition',
                viewer?.profileId === member.profileId ? 'club-row-self' : '',
              ].join(' ')}
            >
              <MemberAvatar member={member} />
              <span className="min-w-0 flex-1">
                <span className="club-ink block truncate text-sm font-bold">
                  {member.username}
                  {viewer?.profileId === member.profileId ? (
                    <span className="club-muted mr-1.5 text-[10px] font-normal">
                      (تو)
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span
                    className={`club-badge ${roleBadgeClass(member.role)} rounded-md border px-2 py-0.5 text-[10px] font-bold`}
                  >
                    {roleLabel(member.role)}
                  </span>
                  <span className="club-muted text-[10px]">
                    امتیاز{' '}
                    <span className="club-gold font-bold">
                      {member.rating.toLocaleString('fa-IR')}
                    </span>
                  </span>
                </span>
              </span>
              <ChevronLeft className="club-muted h-4 w-4 shrink-0" />
            </button>
          ))}
          {members.length === 0 ? (
            <p className="club-muted px-4 py-8 text-center text-xs sm:col-span-2">
              هنوز عضوی ندارد.
            </p>
          ) : null}
        </div>
      ) : theme === 'travian' ? (
        <div className="overflow-x-auto">
          <table className="club-table w-full min-w-[460px] text-right text-xs">
            <thead>
              <tr className="club-muted">
                <th className="px-4 py-2.5 font-bold">عضو</th>
                <th className="px-3 py-2.5 font-bold">نقش</th>
                <th className="px-3 py-2.5 font-bold">امتیاز</th>
                <th className="px-3 py-2.5 font-bold">عضویت</th>
                {isLeader ? <th className="px-3 py-2.5 font-bold"> </th> : null}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr
                  key={member.profileId}
                  className={[
                    'club-row transition',
                    viewer?.profileId === member.profileId ? 'club-row-self' : '',
                  ].join(' ')}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <MemberAvatar member={member} size="sm" />
                      <div className="min-w-0">
                        <Link
                          href={`/profile/${encodeURIComponent(member.username)}`}
                          className="club-ink club-link block truncate text-xs font-bold transition"
                        >
                          {member.username}
                        </Link>
                        {viewer?.profileId === member.profileId ? (
                          <span className="club-muted text-[10px]">(تو)</span>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={`club-badge ${roleBadgeClass(member.role)} rounded-md border px-2 py-0.5 text-[10px] font-bold`}
                    >
                      {roleLabel(member.role)}
                    </span>
                  </td>
                  <td className="club-gold px-3 py-3 font-bold">
                    {member.rating.toLocaleString('fa-IR')}
                  </td>
                  <td className="club-muted px-3 py-3">{formatDate(member.joinedAt)}</td>
                  {isLeader ? (
                    <td className="px-3 py-3">
                      {member.role !== 'leader' ? (
                        <button
                          type="button"
                          onClick={() => onTransfer(member)}
                          disabled={busy}
                          className="club-btn-ghost rounded-lg border px-2 py-1 text-[10px] font-bold transition disabled:opacity-50"
                        >
                          انتقال مدیریت
                        </button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
              {members.length === 0 ? (
                <tr>
                  <td
                    colSpan={isLeader ? 5 : 4}
                    className="club-muted px-4 py-8 text-center"
                  >
                    عضوی پیدا نشد.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="club-divide divide-y">
          {members.map((member) => (
            <MemberRow
              key={member.profileId}
              member={member}
              viewer={viewer}
              isLeader={isLeader}
              busy={busy}
              onTransfer={onTransfer}
            />
          ))}
          {members.length === 0 ? (
            <p className="club-muted px-4 py-8 text-center text-xs">
              هنوز عضوی ندارد.
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}

function MemberRow({
  member,
  viewer,
  isLeader,
  busy,
  onTransfer,
}: {
  member: ClubMemberView
  viewer: { username: string; profileId: string } | null
  isLeader: boolean
  busy: boolean
  onTransfer: (member: ClubMemberView) => void
}) {
  const [ratingInfoOpen, setRatingInfoOpen] = useState(false)
  const isSelf = viewer?.profileId === member.profileId
  const ratingBody = isSelf
    ? 'امتیاز شما بر اساس میانگین ریتینگ بازی‌های bullet/blitz/rapid شما محاسبه می‌شود؛ هر نتیجه در این سه بخش، میانگین و در نتیجه امتیاز کلی شما را تغییر می‌دهد.'
    : 'امتیاز این بازیکن بر اساس میانگین ریتینگ بازی‌های bullet/blitz/rapid او محاسبه می‌شود؛ هر نتیجه در این سه بخش، میانگین و در نتیجه امتیاز کلی او را تغییر می‌دهد.'

  return (
    <>
      <div
        className={[
          'club-row flex flex-row-reverse flex-wrap items-center gap-3 px-4 py-3.5 transition',
          isSelf ? 'club-row-self' : '',
        ].join(' ')}
      >
        <MemberAvatar member={member} />
        <div className="min-w-0 flex-1 text-left">
          <p className="club-ink truncate text-sm font-bold" dir="ltr">
            <Link
              href={`/profile/${encodeURIComponent(member.username)}`}
              className="club-link transition"
            >
              {member.username}
            </Link>
            {isSelf ? (
              <span className="club-muted ml-1.5 text-[10px] font-normal">(تو)</span>
            ) : null}
          </p>
          <span
            className={`club-badge ${roleBadgeClass(member.role)} club-badge-flat mt-1 inline-flex text-[10px] font-bold`}
          >
            {roleLabel(member.role)}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setRatingInfoOpen(true)}
          aria-label={isSelf ? 'توضیح امتیاز شما' : `توضیح امتیاز ${member.username}`}
          aria-haspopup="dialog"
          aria-expanded={ratingInfoOpen}
          className="club-muted group flex cursor-pointer flex-col items-center gap-0.5 text-[11px] transition hover:text-[#f3d27a]"
        >
          <Image
            src="/images/clubs/emtiaz-jang.png"
            alt=""
            width={1024}
            height={1024}
            aria-hidden="true"
            className="h-8 w-8 max-w-none rotate-0 object-contain transition-transform duration-200 group-hover:-rotate-[8deg]"
          />
          <span className="club-gold font-bold">
            {member.rating.toLocaleString('fa-IR')}
          </span>
        </button>
        {isLeader && member.role !== 'leader' ? (
          <button
            type="button"
            onClick={() => onTransfer(member)}
            disabled={busy}
            className="club-btn-ghost rounded-lg border px-2 py-1 text-[10px] font-bold transition disabled:opacity-50"
          >
            انتقال مدیریت
          </button>
        ) : null}
      </div>

      {ratingInfoOpen ? (
        <InfoDialog
          title="امتیاز"
          body={ratingBody}
          onClose={() => setRatingInfoOpen(false)}
        />
      ) : null}
    </>
  )
}

function MemberAvatar({
  member,
  size = 'md',
}: {
  member: ClubMemberView
  size?: 'sm' | 'md' | 'lg'
}) {
  const box =
    size === 'sm'
      ? 'h-8 w-8 text-[10px]'
      : size === 'lg'
        ? 'h-14 w-14 text-lg'
        : 'h-10 w-10 text-xs'
  return (
    <span
      className={`club-avatar relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border font-black ${box}`}
    >
      <span className="absolute inset-0 flex items-center justify-center">
        {member.username.slice(0, 1)}
      </span>
      <span
        aria-hidden="true"
        className="absolute inset-0 bg-cover bg-center"
        style={{
          backgroundImage: `url("/api/profile/avatar?username=${encodeURIComponent(
            member.username,
          )}")`,
        }}
      />
    </span>
  )
}

function ManagementCard({
  club,
  busy,
  editing,
  onToggleEditing,
  onWarToggle,
  onDisband,
  onSaved,
  onClose,
}: {
  club: ClubDetail
  busy: boolean
  editing: boolean
  onToggleEditing: () => void
  onWarToggle: () => void
  onDisband: () => void
  onSaved: () => Promise<void>
  onClose?: () => void
}) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <h2 className="club-gold flex items-center gap-1.5 text-sm font-black">
          مدیریت باشگاه
        </h2>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن مدیریت باشگاه"
            className="club-btn-ghost rounded-lg border p-1.5 transition"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <div className="club-subtle mt-3 rounded-xl border p-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="club-ink flex items-center gap-1.5 text-xs font-bold">
              <Swords className="club-gold h-3.5 w-3.5" />
              شرکت در جنگ ماهانه
            </p>
            <p className="club-muted mt-1 text-[11px] leading-5">
              با فعال بودن، باشگاه در گروه‌بندی اول هر ماه قرار می‌گیرد.
            </p>
          </div>
          <button
            type="button"
            onClick={onWarToggle}
            disabled={busy}
            aria-pressed={club.warEnabled}
            aria-label="فعال یا غیرفعال کردن شرکت در جنگ ماهانه"
            className="club-toggle relative h-7 w-12 shrink-0 rounded-full border transition disabled:opacity-50"
          >
            <span
              className={[
                'absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all',
                club.warEnabled ? 'right-0.5' : 'right-6',
              ].join(' ')}
            />
          </button>
        </div>
      </div>

      {!editing ? (
        <button
          type="button"
          onClick={onToggleEditing}
          className={`${secondaryButton} mt-3 w-full`}
        >
          <Pencil className="h-4 w-4" />
          ویرایش مشخصات باشگاه
        </button>
      ) : null}

      {editing ? (
        <EditClubForm club={club} onSaved={onSaved} onCancel={onToggleEditing} />
      ) : null}

      <button
        type="button"
        onClick={onDisband}
        disabled={busy}
        className={`${dangerButton} mt-3 w-full`}
      >
        <Trash2 className="h-4 w-4" />
        انحلال باشگاه
      </button>
    </>
  )
}

function ManagementDialog({
  club,
  busy,
  editing,
  onToggleEditing,
  onWarToggle,
  onDisband,
  onSaved,
  onClose,
}: {
  club: ClubDetail
  busy: boolean
  editing: boolean
  onToggleEditing: () => void
  onWarToggle: () => void
  onDisband: () => void
  onSaved: () => Promise<void>
  onClose: () => void
}) {
  return (
    <ClubDialogLayer onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="مدیریت باشگاه"
        className="club-dialog max-h-[90dvh] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
      >
        <ManagementCard
          club={club}
          busy={busy}
          editing={editing}
          onToggleEditing={onToggleEditing}
          onWarToggle={onWarToggle}
          onDisband={onDisband}
          onSaved={onSaved}
          onClose={onClose}
        />
      </div>
    </ClubDialogLayer>
  )
}

function WarRibbonCountdown() {
  const [remaining, setRemaining] = useState<number | null>(null)
  const [label, setLabel] = useState('تا شروع جنگ باشگاه‌ها')

  useEffect(() => {
    const tick = () => {
      const now = new Date()
      const current = warWindow(now)
      const next = warWindow(
        new Date(Date.UTC(current.startsAt.getUTCFullYear(), current.startsAt.getUTCMonth() + 1, 1)),
      )
      const phase =
        now < current.startsAt
          ? { target: current.startsAt, label: 'تا شروع جنگ باشگاه‌ها' }
          : now < current.endsAt
            ? { target: current.endsAt, label: 'تا پایان جنگ باشگاه‌ها' }
            : { target: next.startsAt, label: 'تا شروع جنگ بعدی' }
      setLabel(phase.label)
      setRemaining(Math.max(0, phase.target.getTime() - now.getTime()))
    }
    tick()
    const timer = window.setInterval(tick, 1_000)
    return () => window.clearInterval(timer)
  }, [])

  const fa = (value: number) =>
    value.toLocaleString('fa-IR', { minimumIntegerDigits: 2, useGrouping: false })
  let text = '—'
  if (remaining !== null) {
    const total = Math.floor(remaining / 1_000)
    text = `${fa(Math.floor(total / 3_600))}:${fa(Math.floor((total % 3_600) / 60))}:${fa(total % 60)}`
  }

  return (
    <div
      role="timer"
      aria-live="off"
      aria-label={`${label}: ${text}`}
      className="pointer-events-none absolute inset-0 select-none"
    >
      {/* The glass sits under the ribbon artwork and is masked to the exact
          opening the ribbon encloses: club-tag-ribbon-inner-mask.png is the
          flood-filled interior of club-tag-ribbon.png (grown 2px under the
          art so no seam shows, edge softened). A plain inset rectangle left
          slivers of page visible around the ornaments' curves. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 z-0"
        style={{
          background:
            'linear-gradient(135deg, rgba(255,255,255,0.12) 0%, transparent 44%), linear-gradient(180deg, rgba(18,17,15,0.38), rgba(9,9,8,0.55))',
          backdropFilter: 'blur(var(--club-glass-blur, 10px)) saturate(var(--club-glass-saturate, 1.22))',
          WebkitBackdropFilter:
            'blur(var(--club-glass-blur, 10px)) saturate(var(--club-glass-saturate, 1.22))',
          maskImage: 'url(/club-tag-ribbon-inner-mask.png)',
          maskSize: '100% 100%',
          maskRepeat: 'no-repeat',
          WebkitMaskImage: 'url(/club-tag-ribbon-inner-mask.png)',
          WebkitMaskSize: '100% 100%',
          WebkitMaskRepeat: 'no-repeat',
        }}
      />
      <div className="absolute inset-0 z-20 flex items-center justify-center">
        <span dir="ltr" className="text-[5.4cqw] font-bold leading-none text-[#ffe9a8]">
          {text}
        </span>
      </div>
    </div>
  )
}

function WarCard() {
  return (
    <>
      <p className="club-gold flex items-center gap-1.5 text-xs font-black">
        <Swords className="h-4 w-4" />
        جنگ باشگاه‌ها
      </p>
      <p className="club-soft mt-2 text-[11px] leading-6">
        جنگ در هفت روز اول هر ماه برگزار می‌شود. اعضا در چالش‌های بولت و بلیتز به صف
        می‌روند و هر نتیجه به امتیاز باشگاه اضافه می‌شود.
      </p>
      <Link href="/clubs/war" className={`${secondaryButton} mt-3 w-full`}>
        دیدن جدول و صف
      </Link>
    </>
  )
}

function ConfirmDialog({
  request,
  onCancel,
  onConfirm,
}: {
  request: ConfirmRequest
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <ClubDialogLayer onClose={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="club-confirm-title"
        className="club-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="club-confirm-title" className="club-dialog-title text-base font-black">
          {request.title}
        </h2>
        <p className="club-dialog-message mt-2 text-xs">{request.message}</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            انصراف
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={request.tone === 'danger' ? dangerButton : primaryButton}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </ClubDialogLayer>
  )
}

function MemberDialog({
  member,
  viewer,
  isLeader,
  busy,
  onClose,
  onTransfer,
}: {
  member: ClubMemberView
  viewer: { username: string; profileId: string } | null
  isLeader: boolean
  busy: boolean
  onClose: () => void
  onTransfer: (member: ClubMemberView) => void
}) {
  return (
    <ClubDialogLayer onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="club-member-title"
        className="club-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <MemberAvatar member={member} size="lg" />
            <div>
              <h2
                id="club-member-title"
                className="club-dialog-title text-lg font-black"
              >
                {member.username}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  className={`club-badge ${roleBadgeClass(member.role)} rounded-md border px-2 py-0.5 text-[10px] font-bold`}
                >
                  {roleLabel(member.role)}
                </span>
                {viewer?.profileId === member.profileId ? (
                  <span className="club-muted text-[10px]">(تو)</span>
                ) : null}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن کارت بازیکن"
            className="club-btn-ghost rounded-lg border p-1.5 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <dl className="mt-4 space-y-2 text-xs">
          <div className="club-rule flex items-center justify-between gap-2 border-b pb-2">
            <dt className="club-muted">امتیاز</dt>
            <dd className="club-gold font-bold">
              {member.rating.toLocaleString('fa-IR')}
            </dd>
          </div>
          <div className="club-rule flex items-center justify-between gap-2 border-b pb-2">
            <dt className="club-muted">تاریخ عضویت</dt>
            <dd className="club-ink font-bold">{formatDate(member.joinedAt)}</dd>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Link
            href={`/profile/${encodeURIComponent(member.username)}`}
            className={secondaryButton}
          >
            پروفایل
          </Link>
          {isLeader && member.role !== 'leader' ? (
            <button
              type="button"
              onClick={() => onTransfer(member)}
              disabled={busy}
              className={primaryButton}
            >
              انتقال مدیریت
            </button>
          ) : (
            <button type="button" onClick={onClose} className={primaryButton}>
              بستن
            </button>
          )}
        </div>
      </div>
    </ClubDialogLayer>
  )
}

function EditClubForm({
  club,
  onSaved,
  onCancel,
}: {
  club: ClubDetail
  onSaved: () => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState(club.name)
  const [tag, setTag] = useState(club.tag)
  const [description, setDescription] = useState(club.description)
  const [emblem, setEmblem] = useState<EmblemId>(club.emblem)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      setError(null)
      setSuggestions([])
      try {
        await updateClub(club.id, {
          name: name.trim(),
          tag: tag.trim().toUpperCase(),
          description: description.trim(),
          emblem,
        })
        await onSaved()
      } catch (saveError: unknown) {
        setError(
          saveError instanceof ClubClientError
            ? saveError.message
            : 'ذخیرهٔ تغییرات ممکن نشد.',
        )
        if (saveError instanceof ClubClientError) {
          setSuggestions(saveError.suggestions)
        }
      } finally {
        setBusy(false)
      }
    },
    [busy, club.id, name, tag, description, emblem, onSaved],
  )

  return (
    <form
      onSubmit={submit}
      className="club-subtle mt-3 space-y-4 rounded-xl border p-3"
    >
      {error ? (
        <p className="club-error rounded-lg border px-2 py-1.5 text-[11px]">
          {error}
        </p>
      ) : null}
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="club-muted text-[10px]">نام‌های آزاد:</span>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => {
                setName(suggestion)
                setSuggestions([])
                setError(null)
              }}
              className="club-chip rounded-full border px-2.5 py-1 text-[11px] font-bold transition hover:brightness-110"
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
      <label className={labelClass}>
        نام
        <input
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setSuggestions([])
          }}
          maxLength={CLUB_NAME_MAX}
          className={inputClass}
          required
        />
        <span className="club-muted block text-[10px] font-normal">
          {name.length.toLocaleString('fa-IR')} /{' '}
          {CLUB_NAME_MAX.toLocaleString('fa-IR')}
        </span>
      </label>
      <label className={labelClass}>
        تگ
        <input
          value={tag}
          onChange={(event) => setTag(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          maxLength={CLUB_TAG_MAX}
          dir="ltr"
          className={inputClass}
          required
        />
        <span className="club-muted block text-[10px] font-normal">
          {tag.length.toLocaleString('fa-IR')} /{' '}
          {CLUB_TAG_MAX.toLocaleString('fa-IR')}
        </span>
      </label>
      <label className={labelClass}>
        توضیح
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={CLUB_DESCRIPTION_MAX}
          rows={2}
          className={inputClass}
        />
        <span className="club-muted block text-[10px] font-normal">
          {description.length.toLocaleString('fa-IR')} /{' '}
          {CLUB_DESCRIPTION_MAX.toLocaleString('fa-IR')}
        </span>
      </label>
      <div className={labelClass}>
        نشان
        <EmblemPicker value={emblem} onChange={setEmblem} />
      </div>
      <div className="flex items-center justify-center gap-2">
        <button
          type="submit"
          disabled={busy}
          className="club-btn-primary inline-flex min-w-[96px] items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          ثبت
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="club-btn-secondary inline-flex min-w-[96px] items-center justify-center gap-1.5 rounded-xl border px-4 py-2 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50"
        >
          بستن
        </button>
      </div>
    </form>
  )
}

function roleBadgeClass(role: string): string {
  if (role === 'leader') return 'club-badge-leader'
  if (role === 'officer') return 'club-badge-officer'
  return 'club-badge-member'
}

function roleLabel(role: string | null): string {
  if (role === 'leader') return 'مدیر'
  if (role === 'officer') return 'افسر'
  return 'عضو'
}

function formatDate(value: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(
      new Date(value),
    )
  } catch {
    return ''
  }
}
