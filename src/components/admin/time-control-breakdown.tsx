import { faNumber } from '@/components/admin/admin-format'

/**
 * The popular time controls, split by where each game came from.
 *
 * A control can be popular for entirely different reasons: 60+0 that is all
 * imported from lichess says nothing about this site's lobby, while 10+2 mostly
 * played here is this site's own taste. The three sources keep the dashboard's
 * palette, and each row repeats the non-zero counts in words so the split is
 * readable without hovering the bar.
 */

export interface TimeControlSourceRow {
  label: string
  games: number
  site: number
  lichess: number
  chesscom: number
}

const SOURCES = [
  { key: 'site', label: 'این سایت', color: '#2F6A66' },
  { key: 'lichess', label: 'Lichess', color: '#749bbf' },
  { key: 'chesscom', label: 'Chess.com', color: '#c9a86a' },
] as const

export function TimeControlBreakdown({ items }: { items: TimeControlSourceRow[] }) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-xs text-[#7f7a73]">هنوز بازی‌ای ثبت نشده است</p>
  }
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px]">
        {SOURCES.map((source) => (
          <li key={source.key} className="flex items-center gap-1.5">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: source.color }}
            />
            <span className="text-[#9f9a92]">{source.label}</span>
          </li>
        ))}
      </ul>
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.label}>
            <div className="flex items-center justify-between gap-3 text-[11px]">
              <span className="truncate font-mono text-[#b9b5ae]" dir="ltr">
                {item.label}
              </span>
              <span className="shrink-0 rounded-full border border-[#3f3b38] bg-[#262626] px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-[#c8c4bd]">
                {faNumber(item.games)}
              </span>
            </div>
            <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-[#2a2a2a]">
              {SOURCES.map((source) =>
                item[source.key] > 0 ? (
                  <span
                    key={source.key}
                    className="h-full"
                    style={{
                      width: `${(item[source.key] / Math.max(1, item.games)) * 100}%`,
                      backgroundColor: source.color,
                    }}
                    title={`${source.label}: ${faNumber(item[source.key])}`}
                  />
                ) : null,
              )}
            </div>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[9px] text-[#6f6a63]">
              {SOURCES.filter((source) => item[source.key] > 0).map((source) => (
                <span key={source.key}>
                  {source.label}{' '}
                  <span className="tabular-nums text-[#9f9a92]">
                    {faNumber(item[source.key])}
                  </span>
                </span>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
