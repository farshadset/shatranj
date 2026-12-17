'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import QRCode from 'react-qr-code'
import {
  ADMIN_ROLES,
  PERMISSIONS,
  PERMISSION_LABELS,
  ROLE_LABELS,
  isAssignablePermission,
  rolePermissions,
  type AdminRole,
} from '@/lib/admin/permissions'
import type { PendingMember, TeamMember } from '@/lib/admin/users'

type TeamData = { admins: TeamMember[]; pending: PendingMember[] }

type AuditRow = {
  id: number
  actor_name: string
  action: string
  target_id: string | null
  detail: Record<string, unknown> | null
  created_at: string
}

type CreatedInvite = {
  inviteId: string
  url: string
  username: string
  expiresAt: string
}

const ACTION_LABELS: Record<string, string> = {
  'admin.invite.created': 'دعوت ساخته شد',
  'admin.invite.claimed': 'دستگاه ثبت شد',
  'admin.invite.revoked': 'دعوت لغو شد',
  'admin.user.activated': 'ادمین فعال شد',
  'admin.user.activation_failed': 'کد فعال‌سازی اشتباه بود',
  'admin.user.updated': 'نقش یا دسترسی تغییر کرد',
  'admin.user.disabled': 'ادمین غیرفعال شد',
  'admin.user.deleted': 'ادمین حذف شد',
  'admin.login.password': 'ورود سوپر ادمین با رمز',
  'admin.login.passkey': 'ورود با اثر انگشت',
  'admin.login.failed': 'تلاش ناموفق برای ورود',
  'admin.logout': 'خروج',
  'admin.password.changed': 'تغییر رمز سوپر ادمین',
  'admin.passkey.registered': 'ثبت اثر انگشت سوپر ادمین',
  'admin.passkey.removed': 'حذف اثر انگشت سوپر ادمین',
  'panel.view': 'بازدید بخش',
}

const STATUS_LABELS: Record<string, string> = {
  active: 'فعال',
  pending: 'در انتظار تأیید',
  disabled: 'غیرفعال',
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(value),
    )
  } catch {
    return value
  }
}

function timeAgo(value: string | null): string {
  if (!value) return '—'
  const diff = Date.now() - new Date(value).getTime()
  if (!Number.isFinite(diff) || diff < 0) return formatDate(value)
  const minutes = Math.round(diff / 60000)
  if (minutes < 1) return 'همین حالا'
  if (minutes < 60) return `${minutes} دقیقه پیش`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} ساعت پیش`
  return formatDate(value)
}

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  return response.json().catch(() => null)
}

function errorMessage(payload: Record<string, unknown> | null, fallback: string): string {
  const error = payload?.error as { message?: unknown } | undefined
  return typeof error?.message === 'string' ? error.message : fallback
}

function ExtraPermissionPicker({
  role,
  selected,
  onChange,
  disabled,
}: {
  role: AdminRole
  selected: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
}) {
  const base = useMemo(() => new Set(rolePermissions(role)), [role])
  const options = useMemo(
    () =>
      PERMISSIONS.filter(
        (permission) => isAssignablePermission(permission) && !base.has(permission),
      ),
    [base],
  )

  if (role === 'owner') return null

  return (
    <div className="grid max-h-40 grid-cols-1 gap-1 overflow-y-auto rounded-[4px] border border-[#3f3b38] bg-[#262626] p-2 sm:grid-cols-2">
      {options.map((permission) => {
        const checked = selected.includes(permission)
        return (
          <label
            key={permission}
            className="flex cursor-pointer items-center gap-2 rounded-[3px] px-1.5 py-1 text-[11px] text-[#b9b5ae] hover:bg-[#2f2f2f]"
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(event) => {
                if (event.target.checked) onChange([...selected, permission])
                else onChange(selected.filter((item) => item !== permission))
              }}
              className="h-3.5 w-3.5 accent-[#2F6A66]"
            />
            {PERMISSION_LABELS[permission]}
          </label>
        )
      })}
    </div>
  )
}

export function AdminsManager() {
  const [team, setTeam] = useState<TeamData>({ admins: [], pending: [] })
  const [audit, setAudit] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState<AdminRole>('moderator')
  const [extras, setExtras] = useState<string[]>([])
  const [expiresInMinutes, setExpiresInMinutes] = useState(15)
  const [invite, setInvite] = useState<CreatedInvite | null>(null)

  const [editing, setEditing] = useState<TeamMember | null>(null)
  const [editName, setEditName] = useState('')
  const [editRole, setEditRole] = useState<AdminRole>('viewer')
  const [editExtras, setEditExtras] = useState<string[]>([])

  const [activating, setActivating] = useState<PendingMember | null>(null)
  const [activationCode, setActivationCode] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [teamResponse, auditResponse] = await Promise.all([
        fetch('/api/admin/users', { cache: 'no-store' }),
        fetch('/api/admin/audit?limit=50', { cache: 'no-store' }),
      ])
      const teamPayload = await readJson(teamResponse)
      if (!teamResponse.ok) {
        throw new Error(errorMessage(teamPayload, 'فهرست ادمین‌ها خوانده نشد.'))
      }
      setTeam((teamPayload as unknown as TeamData) ?? { admins: [], pending: [] })
      if (auditResponse.ok) {
        const auditPayload = await readJson(auditResponse)
        setAudit((auditPayload?.rows as AuditRow[] | undefined) ?? [])
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function createInvite() {
    if (busy) return
    setBusy('invite')
    setError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          displayName,
          role,
          permissions: extras,
          expiresInMinutes,
        }),
      })
      const payload = await readJson(response)
      if (!response.ok) throw new Error(errorMessage(payload, 'ساخت دعوت ناموفق بود.'))

      setInvite({
        inviteId: String(payload?.inviteId ?? ''),
        url: String(payload?.url ?? ''),
        username: username.trim(),
        expiresAt: String(payload?.expiresAt ?? ''),
      })
      setUsername('')
      setDisplayName('')
      setExtras([])
      setNotice('دعوت ساخته شد. QR را به ادمین جدید نشان دهید.')
      await load()
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : 'ساخت دعوت ناموفق بود.')
    } finally {
      setBusy(null)
    }
  }

  async function cancelInvite(inviteId: string) {
    if (!window.confirm('این دعوت لغو شود؟ اگر دستگاه ثبت شده باشد، حساب در انتظار هم حذف می‌شود.')) {
      return
    }
    setBusy(`revoke:${inviteId}`)
    setError(null)
    try {
      const response = await fetch(`/api/admin/users/invites/${inviteId}`, { method: 'DELETE' })
      const payload = await readJson(response)
      if (!response.ok) throw new Error(errorMessage(payload, 'لغو دعوت ناموفق بود.'))
      if (invite?.inviteId === inviteId) setInvite(null)
      setNotice('دعوت لغو شد.')
      await load()
    } catch (revokeError) {
      setError(revokeError instanceof Error ? revokeError.message : 'لغو دعوت ناموفق بود.')
    } finally {
      setBusy(null)
    }
  }

  async function submitActivation() {
    if (!activating || busy) return
    setBusy(`activate:${activating.id}`)
    setError(null)
    try {
      const response = await fetch(`/api/admin/users/${activating.id}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: activationCode }),
      })
      const payload = await readJson(response)
      if (!response.ok) throw new Error(errorMessage(payload, 'فعال‌سازی ناموفق بود.'))
      setNotice(`«${activating.username}» فعال شد و حالا می‌تواند با اثر انگشت وارد شود.`)
      setActivating(null)
      setActivationCode('')
      await load()
    } catch (activationError) {
      setError(activationError instanceof Error ? activationError.message : 'فعال‌سازی ناموفق بود.')
    } finally {
      setBusy(null)
    }
  }

  async function removeMember(member: TeamMember, mode: 'disable' | 'delete') {
    const question =
      mode === 'disable'
        ? `دسترسی «${member.username}» قطع شود؟ دستگاهش باطل می‌شود و نشست‌هایش از کار می‌افتند.`
        : `«${member.username}» برای همیشه حذف شود؟ این کار برگشت‌پذیر نیست.`
    if (!window.confirm(question)) return
    setBusy(`${mode}:${member.id}`)
    setError(null)
    try {
      const response = await fetch(`/api/admin/users/${member.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      })
      const payload = await readJson(response)
      if (!response.ok) throw new Error(errorMessage(payload, 'این عملیات انجام نشد.'))
      setNotice(mode === 'disable' ? 'دسترسی ادمین قطع شد.' : 'ادمین حذف شد.')
      await load()
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'این عملیات انجام نشد.')
    } finally {
      setBusy(null)
    }
  }

  function openEdit(member: TeamMember) {
    setEditing(member)
    setEditName(member.displayName ?? '')
    setEditRole(member.role)
    setEditExtras([...member.permissions])
    setError(null)
  }

  async function saveEdit() {
    if (!editing || busy) return
    setBusy(`edit:${editing.id}`)
    setError(null)
    try {
      const response = await fetch(`/api/admin/users/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editName,
          role: editRole,
          permissions: editExtras,
        }),
      })
      const payload = await readJson(response)
      if (!response.ok) throw new Error(errorMessage(payload, 'ذخیرهٔ تغییرات ناموفق بود.'))
      setNotice('تغییرات ذخیره شد؛ اگر دسترسی عوض شده باشد، نشست فعلی او باطل می‌شود.')
      setEditing(null)
      await load()
    } catch (editError) {
      setError(editError instanceof Error ? editError.message : 'ذخیرهٔ تغییرات ناموفق بود.')
    } finally {
      setBusy(null)
    }
  }

  async function copyInvite() {
    if (!invite) return
    try {
      await navigator.clipboard.writeText(invite.url)
      setNotice('لینک دعوت کپی شد.')
    } catch {
      setNotice('کپی نشد؛ لینک را از QR بخوانید.')
    }
  }

  return (
    <div className="space-y-5">
      {error ? (
        <p
          role="alert"
          className="rounded-[4px] border border-rose-700/60 bg-[#262626] p-3 text-xs leading-6 text-rose-300"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="rounded-[4px] border border-emerald-700/60 bg-[#262626] p-3 text-xs leading-6 text-emerald-300"
        >
          {notice}
        </p>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-[#f0f0f0]">ادمین‌های فعال</h2>
              <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
                هر حساب به یک دستگاه و اثر انگشت همان دستگاه بسته است.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-[4px] border border-[#3f3b38] px-3 py-1.5 text-[11px] font-bold text-[#b9b5ae] hover:border-[#5a554f] hover:text-[#f0f0f0]"
            >
              بازخوانی
            </button>
          </div>

          {loading ? (
            <p className="mt-4 text-xs text-[#9f9a92]">در حال خواندن…</p>
          ) : team.admins.length === 0 ? (
            <p className="mt-4 rounded-[4px] border border-dashed border-[#3f3b38] p-4 text-center text-xs text-[#9f9a92]">
              هنوز ادمین دیگری فعال نشده است. از فرم کنار یک دعوت بسازید.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#3f3b38]">
              {team.admins.map((member) => (
                <li key={member.id} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-[#f0f0f0]" dir="ltr">
                          {member.username}
                        </p>
                        <span className="rounded-[3px] border border-[#3f3b38] px-1.5 py-0.5 text-[10px] text-[#b9b5ae]">
                          {ROLE_LABELS[member.role]}
                        </span>
                        <span
                          className={`rounded-[3px] px-1.5 py-0.5 text-[10px] ${
                            member.status === 'active'
                              ? 'bg-emerald-900/40 text-emerald-300'
                              : 'bg-amber-900/30 text-amber-300'
                          }`}
                        >
                          {STATUS_LABELS[member.status] ?? member.status}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#9f9a92]">
                        {member.displayName || 'بدون نام نمایشی'} · دستگاه:{' '}
                        {member.device?.name || 'ثبت نشده'} · آخرین ورود:{' '}
                        {timeAgo(member.lastLoginAt)}
                      </p>
                      <p className="mt-0.5 text-[10px] text-[#6f6a63]">
                        {member.lastLoginIp ? `IP ${member.lastLoginIp}` : 'بدون IP ثبت‌شده'} ·
                        ساخت {formatDate(member.createdAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(member)}
                        className="rounded-[4px] border border-[#3f3b38] px-2.5 py-1 text-[11px] font-bold text-[#b9b5ae] hover:border-[#5a554f] hover:text-[#f0f0f0]"
                      >
                        ویرایش
                      </button>
                      {member.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => void removeMember(member, 'disable')}
                          disabled={busy === `disable:${member.id}`}
                          className="rounded-[4px] border border-amber-700/60 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-900/20 disabled:opacity-50"
                        >
                          قطع دسترسی
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void removeMember(member, 'delete')}
                        disabled={busy === `delete:${member.id}`}
                        className="rounded-[4px] border border-rose-800/60 px-2.5 py-1 text-[11px] font-bold text-rose-300 hover:bg-rose-900/20 disabled:opacity-50"
                      >
                        حذف
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
          <h2 className="text-sm font-black text-[#f0f0f0]">دعوت ادمین جدید</h2>
          <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
            نام کاربری و نقش را انتخاب کنید، سپس QR را به دستگاه او بدهید. لینک یک‌بارمصرف و
            کوتاه‌عمر است.
          </p>

          <label className="mt-3 block text-[11px] font-bold text-[#b9b5ae]">
            نام کاربری
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="مثلاً sara"
              dir="ltr"
              className="mt-1 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-2.5 py-1.5 text-sm text-[#f0f0f0] outline-none focus:border-[#2F6A66]"
            />
          </label>
          <label className="mt-2 block text-[11px] font-bold text-[#b9b5ae]">
            نام نمایشی (اختیاری)
            <input
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              className="mt-1 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-2.5 py-1.5 text-sm text-[#f0f0f0] outline-none focus:border-[#2F6A66]"
            />
          </label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="block text-[11px] font-bold text-[#b9b5ae]">
              نقش
              <select
                value={role}
                onChange={(event) => setRole(event.target.value as AdminRole)}
                className="mt-1 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-2.5 py-1.5 text-xs text-[#f0f0f0] outline-none focus:border-[#2F6A66]"
              >
                {ADMIN_ROLES.map((item) => (
                  <option key={item} value={item}>
                    {ROLE_LABELS[item]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] font-bold text-[#b9b5ae]">
              اعتبار لینک
              <select
                value={expiresInMinutes}
                onChange={(event) => setExpiresInMinutes(Number(event.target.value))}
                className="mt-1 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-2.5 py-1.5 text-xs text-[#f0f0f0] outline-none focus:border-[#2F6A66]"
              >
                <option value={15}>۱۵ دقیقه</option>
                <option value={30}>۳۰ دقیقه</option>
                <option value={60}>۱ ساعت</option>
              </select>
            </label>
          </div>

          <div className="mt-3">
            <p className="mb-1 text-[11px] font-bold text-[#b9b5ae]">
              دسترسی‌های اضافه (اختیاری)
            </p>
            <ExtraPermissionPicker role={role} selected={extras} onChange={setExtras} />
          </div>

          <button
            type="button"
            onClick={() => void createInvite()}
            disabled={busy === 'invite' || username.trim().length < 3}
            className="mt-3 w-full rounded-[4px] bg-[#2F6A66] px-3 py-2 text-xs font-bold text-[#E8E2D4] hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'invite' ? 'در حال ساخت…' : 'ساخت دعوت و QR'}
          </button>

          {invite ? (
            <div className="mt-3 rounded-[4px] border border-[#2F6A66]/60 bg-[#262626] p-3 text-center">
              <p className="text-[11px] font-bold text-[#f0f0f0]">
                QR دعوت «{invite.username}»
              </p>
              <div className="mx-auto mt-2 w-fit rounded-[4px] bg-white p-3">
                <QRCode value={invite.url} size={168} />
              </div>
              <p className="mt-2 text-[10px] text-[#9f9a92]">
                اعتبار تا {formatDate(invite.expiresAt)} · لینک فقط یک‌بار نمایش داده می‌شود
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void copyInvite()}
                  className="rounded-[4px] border border-[#3f3b38] px-2.5 py-1 text-[11px] font-bold text-[#b9b5ae] hover:text-[#f0f0f0]"
                >
                  کپی لینک
                </button>
                <button
                  type="button"
                  onClick={() => void cancelInvite(invite.inviteId)}
                  className="rounded-[4px] border border-rose-800/60 px-2.5 py-1 text-[11px] font-bold text-rose-300 hover:bg-rose-900/20"
                >
                  لغو دعوت
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
        <h2 className="text-sm font-black text-[#f0f0f0]">در انتظار تأیید</h2>
        <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
          دستگاهشان ثبت شده اما هنوز فعال نیست. کد ۶ رقمی روی صفحهٔ او را بگیرید و اینجا وارد
          کنید.
        </p>
        {team.pending.length === 0 ? (
          <p className="mt-3 rounded-[4px] border border-dashed border-[#3f3b38] p-4 text-center text-xs text-[#9f9a92]">
            دعوت تأییدنشده‌ای وجود ندارد.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[#3f3b38]">
            {team.pending.map((member) => (
              <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="text-sm font-bold text-[#f0f0f0]" dir="ltr">
                    {member.username}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9f9a92]">
                    {ROLE_LABELS[member.role]} · دستگاه {member.device?.name || '—'} · ثبت{' '}
                    {timeAgo(member.createdAt)} · تلاش‌های کد: {member.invite.attempts}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActivating(member)
                      setActivationCode('')
                      setError(null)
                    }}
                    className="rounded-[4px] bg-[#2F6A66] px-2.5 py-1 text-[11px] font-bold text-[#E8E2D4] hover:bg-[#3A7D78]"
                  >
                    وارد کردن کد
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelInvite(member.invite.id)}
                    className="rounded-[4px] border border-rose-800/60 px-2.5 py-1 text-[11px] font-bold text-rose-300 hover:bg-rose-900/20"
                  >
                    حذف حساب در انتظار
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
        <h2 className="text-sm font-black text-[#f0f0f0]">گزارش فعالیت</h2>
        <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
          آخرین ۵۰ رویداد. این گزارش فقط اضافه می‌شود و حذف یا ویرایش ندارد.
        </p>
        {audit.length === 0 ? (
          <p className="mt-3 text-xs text-[#9f9a92]">هنوز رویدادی ثبت نشده است.</p>
        ) : (
          <div className="mt-3 max-h-[420px] overflow-y-auto">
            <table className="w-full text-right text-[11px]">
              <thead className="sticky top-0 bg-[#1e1e1e] text-[#6f6a63]">
                <tr>
                  <th className="pb-2 font-bold">زمان</th>
                  <th className="pb-2 font-bold">ادمین</th>
                  <th className="pb-2 font-bold">رویداد</th>
                  <th className="pb-2 font-bold">جزئیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2f2f2f]">
                {audit.map((row) => (
                  <tr key={row.id} className="align-top text-[#b9b5ae]">
                    <td className="py-1.5 pl-2 whitespace-nowrap">{formatDate(row.created_at)}</td>
                    <td className="py-1.5 pl-2 font-bold text-[#f0f0f0]">{row.actor_name}</td>
                    <td className="py-1.5 pl-2">
                      {ACTION_LABELS[row.action] ?? row.action}
                      {row.detail && typeof row.detail.username === 'string' ? (
                        <span className="text-[#6f6a63]"> — {row.detail.username}</span>
                      ) : null}
                    </td>
                    <td className="py-1.5 text-[#6f6a63]">
                      {row.detail && typeof row.detail.deviceName === 'string'
                        ? row.detail.deviceName
                        : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {activating ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-sm rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
            <h3 className="text-sm font-black text-[#f0f0f0]">
              کد فعال‌سازی «{activating.username}»
            </h3>
            <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
              کد ۶ رقمی که صفحهٔ دستگاه او نشان می‌دهد را وارد کنید. پنج تلاش اشتباه، کد را
              باطل می‌کند.
            </p>
            <input
              value={activationCode}
              onChange={(event) => setActivationCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoFocus
              dir="ltr"
              placeholder="000000"
              className="mt-3 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-3 py-2 text-center text-2xl font-black tracking-[0.3em] text-[#f0f0f0] outline-none focus:border-[#2F6A66]"
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActivating(null)}
                className="rounded-[4px] border border-[#3f3b38] px-3 py-1.5 text-xs font-bold text-[#b9b5ae] hover:text-[#f0f0f0]"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => void submitActivation()}
                disabled={activationCode.length !== 6 || busy === `activate:${activating.id}`}
                className="rounded-[4px] bg-[#2F6A66] px-3 py-1.5 text-xs font-bold text-[#E8E2D4] hover:bg-[#3A7D78] disabled:opacity-50"
              >
                {busy === `activate:${activating.id}` ? 'در حال بررسی…' : 'تأیید و فعال‌سازی'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {editing ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-md rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
            <h3 className="text-sm font-black text-[#f0f0f0]">ویرایش «{editing.username}»</h3>
            <label className="mt-3 block text-[11px] font-bold text-[#b9b5ae]">
              نام نمایشی
              <input
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                className="mt-1 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-2.5 py-1.5 text-sm text-[#f0f0f0] outline-none focus:border-[#2F6A66]"
              />
            </label>
            <label className="mt-2 block text-[11px] font-bold text-[#b9b5ae]">
              نقش
              <select
                value={editRole}
                onChange={(event) => setEditRole(event.target.value as AdminRole)}
                className="mt-1 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-2.5 py-1.5 text-xs text-[#f0f0f0] outline-none focus:border-[#2F6A66]"
              >
                {ADMIN_ROLES.map((item) => (
                  <option key={item} value={item}>
                    {ROLE_LABELS[item]}
                  </option>
                ))}
              </select>
            </label>
            <div className="mt-2">
              <p className="mb-1 text-[11px] font-bold text-[#b9b5ae]">دسترسی‌های اضافه</p>
              <ExtraPermissionPicker role={editRole} selected={editExtras} onChange={setEditExtras} />
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-[4px] border border-[#3f3b38] px-3 py-1.5 text-xs font-bold text-[#b9b5ae] hover:text-[#f0f0f0]"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => void saveEdit()}
                disabled={busy === `edit:${editing.id}`}
                className="rounded-[4px] bg-[#2F6A66] px-3 py-1.5 text-xs font-bold text-[#E8E2D4] hover:bg-[#3A7D78] disabled:opacity-50"
              >
                {busy === `edit:${editing.id}` ? 'در حال ذخیره…' : 'ذخیره'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
