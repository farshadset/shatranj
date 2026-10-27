'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AdminChatRow } from '@/lib/admin/data'
import { faDateTime } from '@/components/admin/admin-format'

/**
 * The chat log with a delete control on each row.
 *
 * Deletion is real and local: the row goes and cannot be brought back, so the button
 * asks first. The room filter stands in for how complaints actually arrive — one room,
 * one dispute, a short window to read.
 */

const selectClass =
  'rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400'
const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'

export function ChatModeration() {
  const [roomSearch, setRoomSearch] = useState('')
  const [messages, setMessages] = useState<AdminChatRow[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: '100' })
      if (roomSearch.trim().length > 0) params.set('room', roomSearch.trim())
      const response = await fetch(`/api/admin/chat?${params}`, { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن گفتگوها ناموفق بود.')
        return
      }
      setMessages((payload as { messages: AdminChatRow[] }).messages)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [roomSearch])

  useEffect(() => {
    void load()
  }, [load])

  async function removeMessage(id: string) {
    if (deletingId) return
    if (!window.confirm('این پیام برای همیشه حذف شود؟')) return
    setDeletingId(id)
    setError(null)
    try {
      const response = await fetch(`/api/admin/chat?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        setError(payload?.error?.message ?? 'حذف پیام ناموفق بود.')
        return
      }
      await load()
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={roomSearch}
          onChange={(event) => setRoomSearch(event.target.value)}
          placeholder="شناسه اتاق (خالی = همه)"
          className={`${selectClass} min-w-48 flex-1`}
          dir="ltr"
          data-testid="admin-chat-room-filter"
        />
        <button type="button" className={buttonClass} onClick={() => void load()}>
          بازخوانی
        </button>
      </div>

      {error ? <p className="text-xs text-rose-300" role="alert">{error}</p> : null}

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
        <table className="w-full min-w-[640px] text-right text-xs" data-testid="admin-chat-table">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3 font-medium">زمان</th>
              <th className="px-3 py-3 font-medium">اتاق</th>
              <th className="px-3 py-3 font-medium">فرستنده</th>
              <th className="px-3 py-3 font-medium">پیام</th>
              <th className="px-3 py-3 font-medium">عمل</th>
            </tr>
          </thead>
          <tbody>
            {loading && messages === null ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                  در حال خواندن…
                </td>
              </tr>
            ) : messages && messages.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                  پیامی یافت نشد.
                </td>
              </tr>
            ) : (
              messages?.map((message) => (
                <tr key={message.id} className="border-b border-slate-800/60 last:border-0">
                  <td className="whitespace-nowrap px-3 py-3 text-slate-400">
                    {faDateTime(message.createdAt)}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-cyan-300" dir="ltr">
                    {message.roomId}
                  </td>
                  <td className="px-3 py-3">
                    <span className="font-bold" dir="ltr">
                      {message.senderName || '—'}
                    </span>
                    <span className="mr-1 text-slate-500">({message.senderColor})</span>
                  </td>
                  <td className="px-3 py-3 text-slate-200">{message.value}</td>
                  <td className="px-3 py-3">
                    <button
                      type="button"
                      className="rounded-lg border border-rose-700/70 px-2 py-1 text-[11px] font-bold text-rose-300 transition hover:border-rose-500"
                      disabled={deletingId !== null}
                      data-testid={`admin-chat-delete-${message.id}`}
                      onClick={() => void removeMessage(message.id)}
                    >
                      {deletingId === message.id ? 'در حال حذف…' : 'حذف'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
