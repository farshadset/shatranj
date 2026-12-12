'use client'

import { MinusCircle, Swords, Trophy, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ToastCard, type ToastTone } from '@/components/ui/app-toast'

/**
 * The catalog of the site's messages, each previewed on the surface where a
 * visitor actually meets it: the cream toast at the top, an inline notice, or a
 * popup. The list is generated from the source by scripts/extract-site-messages.mjs,
 * so what is previewed here is the code's own wording and its own surface.
 *
 * The toast preview mounts the same `ToastCard` the site uses; the inline and
 * popup previews use the same classes as the components that show them, so the
 * admin page cannot quietly grow a second look for the site's messages.
 */

type MessageSurface = 'toast' | 'inline' | 'dialog'

export interface SiteMessageEntry {
  id: string
  text: string
  file: string
  line: number
  group: string
  surface?: MessageSurface
  tone?: ToastTone
}

/** Mirrors the extractor for a catalog generated before `surface` existed. */
function surfaceOf(message: SiteMessageEntry): MessageSurface {
  if (message.surface) return message.surface
  if (message.file === 'src/lib/plans/entitlements.ts') return 'dialog'
  if (message.file === 'src/lib/chess/game-result.ts') return 'dialog'
  if (message.file === 'src/components/chess/game-over-modal.tsx') return 'dialog'
  if (message.file === 'src/components/chess/bot-win-modal.tsx') return 'dialog'
  if (message.file.startsWith('src/app/api/admin')) return 'inline'
  if (message.file.startsWith('src/app/api/')) return 'toast'
  if (message.file.startsWith('src/lib/security/')) return 'toast'
  return 'inline'
}

/**
 * The class of the element that shows the message in its own component — the
 * red strip above the board, the rose line under an admin form, the muted
 * empty-state paragraph in the audience chart.
 */
function inlineClassOf(file: string): string {
  if (file.includes('audience-chart')) return 'py-10 text-center text-[11px] text-[#7f7a73]'
  if (file.startsWith('src/components/chess')) {
    return 'rounded-[4px] bg-[#b91b1b]/40 px-4 py-3 text-sm text-red-100'
  }
  if (file.startsWith('src/components/sync')) {
    return 'rounded-lg bg-rose-500/10 px-4 py-3 text-center text-sm text-rose-200'
  }
  if (file.startsWith('src/components/auth')) {
    return 'rounded-lg bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-300'
  }
  if (file.startsWith('src/components/analysis') || file.startsWith('src/lib/chess/anti-cheat')) {
    return 'rounded-[4px] bg-[#262421] p-5 text-center text-sm leading-6 text-[#b9b5ae]'
  }
  if (file.startsWith('src/components/news') || file.startsWith('src/lib/news')) {
    return 'text-[11px] leading-5 text-rose-300'
  }
  if (file.startsWith('src/components/clubs') || file.startsWith('src/lib/clubs')) {
    return 'rounded-xl border border-rose-800/50 bg-rose-950/20 px-3 py-2 text-[11px] leading-5 text-rose-200'
  }
  if (file.startsWith('src/components/classroom')) return 'text-xs text-red-300'
  if (
    file.startsWith('src/components/admin') ||
    file.startsWith('src/lib/admin') ||
    file.startsWith('src/app/api/admin')
  ) {
    return 'text-xs leading-6 text-rose-300'
  }
  return 'rounded-lg bg-rose-500/10 px-4 py-3 text-center text-sm leading-6 text-rose-200'
}

const SURFACE_LABELS: Record<MessageSurface, string> = {
  toast: 'توست بالای صفحه',
  inline: 'داخل صفحه',
  dialog: 'پاپ‌آپ',
}

type GameOverOutcome = 'won' | 'lost' | 'drawn' | 'aborted'

/** Mirrors OUTCOME_STYLES in game-over-modal.tsx. */
const GAME_OVER_MEDALLIONS: Record<GameOverOutcome, string> = {
  won: 'bg-gradient-to-b from-[#f7df8c] via-[#e8b74a] to-[#b87918] text-[#3b2a0b] shadow-[0_10px_30px_rgba(232,183,74,0.35)]',
  lost: 'bg-gradient-to-b from-[#8f8a84] via-[#57544f] to-[#37342f] text-[#f0f0f0] shadow-[0_10px_30px_rgba(0,0,0,0.45)]',
  drawn:
    'bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] text-[#0c1517] shadow-[0_10px_30px_rgba(58,125,120,0.35)]',
  aborted:
    'bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] text-[#0c1517] shadow-[0_10px_30px_rgba(58,125,120,0.35)]',
}

const RESULT_TITLES: Record<string, GameOverOutcome> = {
  'برنده شدی!': 'won',
  'باختی': 'lost',
  مساوی: 'drawn',
  'بازی لغو شد': 'aborted',
}

function dialogKindOf(message: SiteMessageEntry): 'result' | 'bot' | 'quota' | 'generic' {
  if (message.file.endsWith('game-over-modal.tsx') || message.file.endsWith('game-result.ts')) {
    return 'result'
  }
  if (message.file.endsWith('bot-win-modal.tsx')) return 'bot'
  if (message.file.endsWith('quota-limit-dialog.tsx') || message.file.endsWith('entitlements.ts')) {
    return 'quota'
  }
  return 'generic'
}

/**
 * A title is the whole card; a reason line sits under the outcome it names.
 * A checkmate or timeout reason does not say which seat the reader held, so its
 * card keeps a neutral medallion rather than guessing a win or a loss.
 */
function resultCardOf(text: string): {
  outcome: GameOverOutcome | null
  title: string
  body: string | null
} {
  const titled = RESULT_TITLES[text]
  if (titled) return { outcome: titled, title: text, body: null }
  if (text.startsWith('تساوی')) return { outcome: 'drawn', title: 'مساوی', body: text }
  if (text.startsWith('بازی لغو شد')) return { outcome: 'aborted', title: 'بازی لغو شد', body: text }
  return { outcome: null, title: 'نتیجهٔ بازی', body: text }
}

function outcomeIcon(outcome: GameOverOutcome | null) {
  if (outcome === 'won') return <Trophy strokeWidth={2.2} />
  if (outcome === 'lost') return <Swords strokeWidth={2.2} />
  return <MinusCircle strokeWidth={2.2} />
}

function PreviewCloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="بستن"
      className="absolute left-3 top-3 z-10 rounded-full p-1.5 text-[#8f8a84] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
    >
      <X className="h-4 w-4" />
    </button>
  )
}

/**
 * The popup a visitor would actually meet: the finished-game card for a result,
 * the bot's star card for a bot win, and the quota dialog for a spent allowance.
 * The card markup and classes mirror those components; the source line sits
 * outside the card so the preview itself stays the site's own shape.
 */
function DialogPreview({ message, onClose }: { message: SiteMessageEntry; onClose: () => void }) {
  const kind = dialogKindOf(message)

  let card: ReactNode
  if (kind === 'result') {
    const { outcome, title, body } = resultCardOf(message.text)
    card = (
      <div className="relative rounded-2xl bg-[#262421] px-6 pb-6 pt-8 text-center text-[#f0f0f0] shadow-[0_24px_80px_rgba(0,0,0,0.7)]">
        <PreviewCloseButton onClose={onClose} />
        <div
          aria-hidden="true"
          className={`mx-auto flex h-20 w-20 items-center justify-center rounded-[20px] ${GAME_OVER_MEDALLIONS[outcome ?? 'drawn']}`}
        >
          <span className="h-10 w-10 [&>svg]:h-full [&>svg]:w-full">{outcomeIcon(outcome)}</span>
        </div>
        <h2 className="mt-4 text-3xl font-black leading-tight text-[#f7f2e8]">{title}</h2>
        {body ? <p className="mt-3 text-sm leading-6 text-[#b9b5ae]">{body}</p> : null}
      </div>
    )
  } else if (kind === 'bot') {
    card = (
      <div className="bot-win-in relative rounded-2xl bg-[#262421] px-6 pb-6 pt-8 text-center text-[#f0f0f0] shadow-[0_24px_80px_rgba(0,0,0,0.7)]">
        <PreviewCloseButton onClose={onClose} />
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-b from-[#f7df8c] via-[#e8b74a] to-[#b87918] shadow-[0_10px_30px_rgba(232,183,74,0.35)]">
          <Trophy className="h-10 w-10 text-[#3b2a0b]" strokeWidth={2.2} />
        </div>
        <h2 className="mt-4 text-3xl font-black leading-tight text-[#f7f2e8]">برنده شدی!</h2>
        <p
          className={[
            'mt-3 text-sm font-semibold',
            message.text === 'ستاره‌ها این بار ثبت نشدند.'
              ? 'text-[#c9a3a0]'
              : message.text === 'در حال محاسبه ستاره‌ها…'
                ? 'animate-pulse text-[#f0e2a8]'
                : 'text-[#b9b5ae]',
          ].join(' ')}
        >
          {message.text}
        </p>
      </div>
    )
  } else if (kind === 'quota') {
    const google = message.text.includes('گوگل')
    const feature = message.text.includes('کلید') ? 'کلید' : 'تحلیل'
    card = (
      <div className="rounded-lg border border-[#4a4744] bg-[#262421] p-5 text-right text-[#f0f0f0] shadow-2xl">
        <h2 className="text-lg font-bold">
          {google ? 'سهمیهٔ شما به اتمام رسید' : `سهمیه ${feature} امروز تمام شد`}
        </h2>
        <p className="mt-2 text-sm leading-6 text-[#b9b5ae]">{message.text}</p>
        {google ? (
          <p className="mt-2 text-xs leading-6 text-[#7e766f]">
            برای استفاده از این قابلیت، یا حساب خود را ارتقا دهید یا تا پایان محدودیت سهمیه صبر
            کنید.
          </p>
        ) : null}
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            className="rounded-[4px] bg-[#81b64c] px-4 py-2 text-center text-sm font-bold text-[#1f1d1a] transition-colors hover:bg-[#95ca5a]"
          >
            ارتقای اشتراک
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-[4px] bg-[#403d39] px-4 py-2 text-sm font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
          >
            بستن
          </button>
        </div>
      </div>
    )
  } else {
    card = (
      <div className="rounded-lg border border-[#4a4744] bg-[#262421] p-5 text-right text-[#f0f0f0] shadow-2xl">
        <p className="text-sm leading-6 text-[#b9b5ae]">{message.text}</p>
        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-[4px] bg-[#2F6A66] px-3 py-2 text-sm font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78]"
        >
          بستن
        </button>
      </div>
    )
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="پیش‌نمایش پیام"
      onClick={onClose}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 overflow-y-auto bg-black/65 p-4"
    >
      <div onClick={(event) => event.stopPropagation()} className="w-full max-w-sm">
        {card}
      </div>
      <p className="text-center text-[10px] font-medium text-[#c8c4bd]">
        {message.group} ·{' '}
        <span dir="ltr" className="font-mono">
          {message.file.split('/').slice(-2).join('/')}
          {message.line > 0 ? `:${message.line}` : ''}
        </span>
      </p>
    </div>
  )
}

export function MessagesPreview({ messages }: { messages: SiteMessageEntry[] }) {
  const [query, setQuery] = useState('')
  const [surfaceFilter, setSurfaceFilter] = useState<MessageSurface | 'all'>('all')
  const [selected, setSelected] = useState<SiteMessageEntry | null>(null)

  const surfaceCounts = useMemo(() => {
    const counts: Record<MessageSurface, number> = { dialog: 0, toast: 0, inline: 0 }
    for (const message of messages) counts[surfaceOf(message)] += 1
    return counts
  }, [messages])

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = messages.filter((message) => {
      if (surfaceFilter !== 'all' && surfaceOf(message) !== surfaceFilter) return false
      if (needle.length === 0) return true
      return (
        message.text.toLowerCase().includes(needle) ||
        message.group.toLowerCase().includes(needle) ||
        message.file.toLowerCase().includes(needle)
      )
    })
    const byGroup = new Map<string, SiteMessageEntry[]>()
    for (const message of filtered) {
      const list = byGroup.get(message.group) ?? []
      list.push(message)
      byGroup.set(message.group, list)
    }
    return [...byGroup.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fa'))
  }, [messages, query, surfaceFilter])

  useEffect(() => {
    if (!selected) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  const shown = groups.reduce((sum, [, items]) => sum + items.length, 0)
  const selectedSurface = selected ? surfaceOf(selected) : null

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-w-[240px] flex-1 items-center gap-2 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-3 py-2">
          <span className="text-[10px] font-bold text-[#7f7a73]">جستجو</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="متن پیام، گروه یا مسیر فایل…"
            className="w-full bg-transparent text-[11px] text-[#e8e2d4] outline-none placeholder:text-[#5c5751]"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[10px] font-bold text-[#7fb8b2] hover:text-[#a8d5d0]"
            >
              پاک کردن
            </button>
          ) : null}
        </label>
        <p className="text-[10px] font-medium text-[#7f7a73]">
          {shown === messages.length
            ? `${messages.length.toLocaleString('fa-IR')} پیام از کد استخراج شده است`
            : `${shown.toLocaleString('fa-IR')} از ${messages.length.toLocaleString('fa-IR')} پیام`}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="فیلتر سطح نمایش">
        {(['all', 'dialog', 'toast', 'inline'] as const).map((surface) => {
          const count = surface === 'all' ? messages.length : surfaceCounts[surface]
          const active = surfaceFilter === surface
          return (
            <button
              key={surface}
              type="button"
              onClick={() => setSurfaceFilter(surface)}
              aria-pressed={active}
              className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition-colors ${
                active
                  ? 'border-[#3A7D78] bg-[#2F6A66] text-[#E8E2D4]'
                  : 'border-[#3f3b38] text-[#9f9a92] hover:border-[#5c5751] hover:text-[#c8c4bd]'
              }`}
            >
              {surface === 'all' ? 'همه' : SURFACE_LABELS[surface]}
              <span className="mr-1.5 tabular-nums opacity-70">{count.toLocaleString('fa-IR')}</span>
            </button>
          )
        })}
      </div>

      {groups.length === 0 ? (
        <p className="py-12 text-center text-[11px] text-[#7f7a73]">چیزی پیدا نشد.</p>
      ) : null}

      {groups.map(([group, items]) => (
        <section key={group} className="mt-5">
          <h3 className="flex items-center gap-2 text-[11px] font-black text-[#c8c4bd]">
            {group}
            <span className="rounded-full border border-[#3f3b38] bg-[#242424] px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-[#9f9a92]">
              {items.length.toLocaleString('fa-IR')}
            </span>
          </h3>
          <ul className="mt-2 divide-y divide-[#2b2927] overflow-hidden rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e]">
            {items.map((message) => {
              const surface = surfaceOf(message)
              const isSelected = selected?.id === message.id
              return (
                <li key={message.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(isSelected ? null : message)}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-right transition-colors ${
                      isSelected ? 'bg-[#2a2a2a]' : 'hover:bg-[#242424]'
                    }`}
                  >
                    <span className="truncate text-[11px] text-[#e8e2d4]">{message.text}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full border border-[#3f3b38] px-1.5 py-0.5 text-[8px] font-bold text-[#6f6a63]">
                        {SURFACE_LABELS[surface]}
                      </span>
                      <span dir="ltr" className="font-mono text-[9px] text-[#6f6a63]">
                        {message.file.split('/').slice(-2).join('/')}
                        {message.line > 0 ? `:${message.line}` : ''}
                      </span>
                    </span>
                  </button>
                  {isSelected && surface === 'inline' ? (
                    <div className="border-t border-[#2b2927] px-3 py-3">
                      <p className={inlineClassOf(message.file)}>{message.text}</p>
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {selected && selectedSurface === 'toast' ? (
        <ToastCard
          message={selected.text}
          tone={selected.tone ?? 'info'}
          onClose={() => setSelected(null)}
        />
      ) : null}

      {selected && selectedSurface === 'dialog' ? (
        <DialogPreview message={selected} onClose={() => setSelected(null)} />
      ) : null}
    </div>
  )
}
