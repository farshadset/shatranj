import type { Metadata } from 'next'
import { AdminJoin } from '@/components/admin/admin-join'
import { findInviteByToken, AdminTeamError } from '@/lib/admin/users'

export const metadata: Metadata = {
  title: 'ساخت حساب ادمین | ChilliChess',
  robots: { index: false, follow: false },
}

/** The token decides everything on this page; never cache it. */
export const dynamic = 'force-dynamic'

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-[#171717] bg-[radial-gradient(circle_at_50%_0%,rgba(47,106,102,0.18),transparent_55%)] px-4 text-[#f0f0f0]"
    >
      <div className="w-full max-w-md rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-6 shadow-[0_24px_80px_-32px_rgba(0,0,0,0.8)]">
        <h1 className="text-lg font-black text-[#f0f0f0]">{title}</h1>
        {children}
      </div>
    </main>
  )
}

function Notice({ tone, children }: { tone: 'error' | 'info'; children: React.ReactNode }) {
  const color = tone === 'error' ? 'border-rose-700/60' : 'border-[#3f3b38]'
  return (
    <div className={`mt-4 rounded-[4px] border ${color} bg-[#262626] p-4 text-xs leading-6 text-[#b9b5ae]`}>
      {children}
    </div>
  )
}

export default async function AdminJoinPage(
  props: {
    searchParams: Promise<{ token?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const token = typeof searchParams.token === 'string' ? searchParams.token : ''
  if (!token) {
    return (
      <Shell title="دعوت معتبر نیست">
        <Notice tone="error">لینک دعوت ناقص است. از سوپر ادمین یک کد QR تازه بگیرید.</Notice>
      </Shell>
    )
  }

  let invite = null
  try {
    invite = await findInviteByToken(token)
  } catch (error) {
    const message =
      error instanceof AdminTeamError
        ? error.message
        : 'ارتباط با سرور برقرار نشد. دوباره تلاش کنید.'
    return (
      <Shell title="خطا">
        <Notice tone="error">{message}</Notice>
      </Shell>
    )
  }

  if (!invite) {
    return (
      <Shell title="دعوت پیدا نشد">
        <Notice tone="error">
          این لینک معتبر نیست یا باطل شده است. از سوپر ادمین یک دعوت تازه بگیرید.
        </Notice>
      </Shell>
    )
  }

  if (invite.used_at || invite.admin_id) {
    return (
      <Shell title="دعوت قبلاً استفاده شده">
        <Notice tone="error">
          این دعوت یک‌بار مصرف است. اگر هنوز فعال نشده‌اید، از سوپر ادمین بخواهید دعوت را لغو و
          دوباره بسازد.
        </Notice>
      </Shell>
    )
  }

  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return (
      <Shell title="دعوت منقضی شده">
        <Notice tone="error">
          عمر این لینک تمام شده است. از سوپر ادمین بخواهید یک دعوت تازه بسازد.
        </Notice>
      </Shell>
    )
  }

  return (
    <AdminJoin
      token={token}
      username={invite.username}
      displayName={invite.display_name}
      role={invite.role}
      expiresAt={invite.expires_at}
    />
  )
}
