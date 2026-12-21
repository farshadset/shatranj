'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowRight, Loader2, Shield, UserPlus } from 'lucide-react'

import { PageRail } from '@/components/home/page-rail'
import { ProfileAvatar } from '@/components/profile/profile-avatar'
import { EmblemArtwork } from '@/components/clubs/club-emblem'
import { showAppToast } from '@/components/ui/app-toast'
import { HubClubClientError, joinHubClub } from '@/lib/club-hub/client'
import type { HubClubDetail, HubClubRole } from '@/lib/club-hub/types'

const primaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[#2F5F8F] px-4 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(16,34,54,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A73A8] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(16,34,54,0.5)] disabled:cursor-not-allowed disabled:opacity-60'

const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-60'

function fa(value: number): string {
  return value.toLocaleString('fa-IR')
}

function roleLabel(role: HubClubRole): string {
  if (role === 'leader') return 'مدیر کلاب'
  if (role === 'officer') return 'افسر کلاب'
  return 'عضو'
}

function ClubStatCard({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint: string
}) {
  return (
    <div className="rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2.5">
      <p className="text-[10px] font-bold text-slate-400">{label}</p>
      <p className="mt-1 text-base font-bold leading-tight text-slate-100 lg:text-lg">
        {value}
      </p>
      <p className="mt-1 text-[10px] text-slate-500">{hint}</p>
    </div>
  )
}

export function ClubProfilePage({
  initialClub,
  viewerPresent,
  error: initialError = null,
}: {
  initialClub: HubClubDetail | null
  viewerPresent: boolean
  error?: string | null
}) {
  const [club, setClub] = useState<HubClubDetail | null>(initialClub)
  const [error, setError] = useState<string | null>(initialError)
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)

  const handleJoin = async () => {
    if (!club || joinBusy) return
    setJoinBusy(true)
    setJoinError(null)
    try {
      const result = await joinHubClub(club.id)
      setClub(result.club)
      setError(null)
      showAppToast(`عضو کلاب «${result.club.name}» شدی.`, 'success')
    } catch (joinFailure: unknown) {
      setJoinError(
        joinFailure instanceof HubClubClientError
          ? joinFailure.message
          : 'عضویت در کلاب ممکن نشد.',
      )
    } finally {
      setJoinBusy(false)
    }
  }

  const memberOfThisClub =
    club?.viewerMembership?.clubId === club?.id || club?.isMine === true
  const memberOfAnotherClub =
    club !== null && club.viewerMembership !== null && !memberOfThisClub

  return (
    <main
      dir="rtl"
      className="flex min-h-[100dvh] flex-col bg-[#161616] text-slate-100 lg:flex-row"
      data-testid="club-profile-page"
    >
      <PageRail activeDestinationId="club" />

      <div className="flex min-w-0 flex-1 items-start">
        <section className="w-full space-y-5 bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5">
          <header className="text-center">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div className="justify-self-start">
                <Link
                  href="/club/clubs"
                  aria-label="بازگشت به کلاب‌ها"
                  className={secondaryButton}
                >
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  بازگشت
                </Link>
              </div>
              <h1 className="truncate text-2xl font-black leading-tight text-white lg:text-3xl">
                {club?.name ?? 'کلاب'}
              </h1>
              <span aria-hidden="true" />
            </div>
          </header>

          {club ? (
            <>
              <div className="flex items-start gap-4 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] p-4">
                <span
                  aria-hidden="true"
                  className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-[6px] bg-[#3A3A3A]"
                >
                  <EmblemArtwork
                    emblem={club.emblem}
                    className="h-[70%] w-[70%] object-contain"
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-lg font-black text-white">
                      {club.name}
                    </h2>
                    <span
                      dir="ltr"
                      className="rounded-md border border-[#3A3A3A] bg-[#222222] px-2 py-0.5 text-[11px] font-bold tracking-[0.18em] text-slate-400"
                    >
                      {club.tag}
                    </span>
                    {club.isMine ? (
                      <span className="rounded-full bg-[#2F5F8F]/30 px-2 py-0.5 text-[10px] font-semibold text-sky-200">
                        کلاب تو
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs leading-6 text-slate-300">
                    {club.description || 'این کلاب هنوز توضیحی ندارد.'}
                  </p>
                  {club.leaderUsername ? (
                    <p className="mt-1 text-[11px] text-slate-500">
                      مدیر کلاب:{' '}
                      <Link
                        href={`/profile/${encodeURIComponent(club.leaderUsername)}`}
                        className="text-slate-300 hover:underline"
                      >
                        {club.leaderUsername}
                      </Link>
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <ClubStatCard
                  label="امتیاز کلاب"
                  value={fa(club.rating)}
                  hint="میانگین ریتینگ اعضا"
                />
                <ClubStatCard
                  label="اعضا"
                  value={fa(club.memberCount)}
                  hint="بدون سقف عضو"
                />
                <ClubStatCard
                  label="امتیاز جنگ"
                  value={fa(club.warPoints)}
                  hint="مجموع امتیازهای جنگ"
                />
                <ClubStatCard
                  label="جنگ‌ها"
                  value={fa(club.warsPlayed)}
                  hint={club.warEnabled ? 'جنگ فعال است' : 'جنگ غیرفعال'}
                />
              </div>

              {!viewerPresent ? (
                <div
                  className="space-y-3 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] p-5 text-center"
                  data-testid="club-profile-guest"
                >
                  <p className="text-sm font-semibold text-slate-200">
                    برای عضویت در کلاب وارد حساب کاربری شو.
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <Link href="/login" className={primaryButton}>
                      ورود
                    </Link>
                    <Link href="/signup" className={secondaryButton}>
                      ثبت‌نام
                    </Link>
                  </div>
                </div>
              ) : memberOfThisClub ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3"
                  data-testid="club-profile-membership"
                >
                  <p className="flex items-center gap-2 text-xs text-slate-300">
                    <Shield
                      className="h-4 w-4 text-slate-500"
                      aria-hidden="true"
                    />
                    تو عضو این کلاب هستی.
                  </p>
                  <Link href="/club" className={secondaryButton}>
                    کلاب من
                  </Link>
                </div>
              ) : memberOfAnotherClub ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3"
                  data-testid="club-profile-membership"
                >
                  <p className="flex items-center gap-2 text-xs text-slate-300">
                    <Shield
                      className="h-4 w-4 text-slate-500"
                      aria-hidden="true"
                    />
                    تو در حال حاضر عضو کلاب دیگری هستی.
                  </p>
                  <Link href="/club" className={secondaryButton}>
                    کلاب من
                  </Link>
                </div>
              ) : (
                <div className="space-y-2" data-testid="club-profile-membership">
                  <button
                    type="button"
                    onClick={() => void handleJoin()}
                    disabled={joinBusy}
                    data-testid="club-profile-join"
                    className={`${primaryButton} w-full sm:w-auto`}
                  >
                    {joinBusy ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <UserPlus className="h-4 w-4" aria-hidden="true" />
                    )}
                    عضویت در کلاب
                  </button>
                  {joinError ? (
                    <p
                      role="alert"
                      className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                    >
                      {joinError}
                    </p>
                  ) : null}
                </div>
              )}

              <div
                className="rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] p-4"
                data-testid="club-profile-members"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-100">
                    اعضای کلاب
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    {fa(club.memberCount)} عضو
                  </span>
                </div>
                {club.members.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-400">
                    هنوز عضوی ندارد.
                  </p>
                ) : (
                  <div className="mt-3 space-y-1">
                    {club.members.map((member) => (
                      <div
                        key={member.profileId}
                        className="flex items-center justify-between gap-3 rounded-lg border border-[#3A3A3A] bg-[#222222] px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <ProfileAvatar name={member.username} size={32} />
                          <div className="min-w-0">
                            <Link
                              href={`/profile/${encodeURIComponent(member.username)}`}
                              className="block truncate text-xs font-semibold text-slate-100 hover:underline"
                            >
                              {member.username}
                            </Link>
                            <p className="text-[10px] text-slate-500">
                              {roleLabel(member.role)}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs text-slate-400">
                          {fa(member.rating)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div
              className="rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-6 py-16 text-center"
              data-testid="club-profile-error"
            >
              <Shield
                className="mx-auto h-10 w-10 text-slate-500"
                aria-hidden="true"
              />
              <p className="mt-3 text-sm font-black text-slate-100">
                {error ?? 'این کلاب پیدا نشد یا منحل شده است.'}
              </p>
              <Link href="/club/clubs" className={`${secondaryButton} mt-4`}>
                بازگشت به کلاب‌ها
              </Link>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
