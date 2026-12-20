'use client'

import { useMemo, useState } from 'react'
import { CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'

import {
  addJalaliMonths,
  formatJalaliDate,
  formatTehranPersianDateTime,
  jalaliMonthCells,
  PERSIAN_MONTH_NAMES,
  PERSIAN_WEEKDAY_NAMES,
  tehranDateTimeFromIso,
  tehranDateTimeToIso,
} from '@/lib/admin/persian-date'
import { toPersianDigits } from '@/lib/news/format'

interface ClubDateTimePickerProps {
  id?: string
  value: string
  onChange: (iso: string) => void
  disabled?: boolean
  testId?: string
}

const selectClass =
  'club-input rounded-lg border px-2 py-1 text-xs outline-none transition disabled:opacity-50'

function faNumber(value: number): string {
  return toPersianDigits(String(value).padStart(2, '0'))
}

export function ClubDateTimePicker({
  id,
  value,
  onChange,
  disabled = false,
  testId,
}: ClubDateTimePickerProps) {
  const [open, setOpen] = useState(false)
  const selected = useMemo(() => tehranDateTimeFromIso(value), [value])
  const [view, setView] = useState({ jy: selected.jy, jm: selected.jm })

  const today = useMemo(
    () => (open ? tehranDateTimeFromIso(new Date().toISOString()) : null),
    [open],
  )
  const cells = useMemo(() => jalaliMonthCells(view.jy, view.jm), [view])
  const years = useMemo(() => {
    const minYear = Math.min(selected.jy, view.jy, today?.jy ?? selected.jy) - 2
    const maxYear = Math.max(selected.jy, view.jy, today?.jy ?? selected.jy) + 10
    return Array.from({ length: maxYear - minYear + 1 }, (_, index) => minYear + index)
  }, [selected.jy, today?.jy, view.jy])

  const toggleOpen = () => {
    if (disabled) return
    if (!open) setView({ jy: selected.jy, jm: selected.jm })
    setOpen((current) => !current)
  }

  const moveMonth = (delta: number) => {
    setView((current) => addJalaliMonths(current.jy, current.jm, delta))
  }

  const chooseDay = (jd: number) => {
    onChange(
      tehranDateTimeToIso({
        jy: view.jy,
        jm: view.jm,
        jd,
        hour: selected.hour,
        minute: selected.minute,
      }),
    )
  }

  const chooseTime = (hour: number, minute: number) => {
    onChange(
      tehranDateTimeToIso({
        jy: selected.jy,
        jm: selected.jm,
        jd: selected.jd,
        hour,
        minute,
      }),
    )
  }

  return (
    <div dir="rtl">
      <button
        type="button"
        id={id}
        onClick={toggleOpen}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="club-input flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-right text-sm outline-none transition disabled:opacity-50"
        data-testid={testId}
      >
        <span className="flex min-w-0 items-center gap-2">
          <CalendarClock className="club-gold h-4 w-4 shrink-0" />
          <span className="truncate">{formatTehranPersianDateTime(value)}</span>
        </span>
        <ChevronDown
          className={`club-muted h-4 w-4 shrink-0 transition ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="انتخاب تاریخ و ساعت شمسی"
          className="club-card mt-2 rounded-xl border p-3"
          data-testid={testId ? `${testId}-panel` : undefined}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => moveMonth(-1)}
              aria-label="ماه قبل"
              className="club-btn-ghost flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-1.5">
              <select
                aria-label="ماه"
                value={view.jm}
                onChange={(event) =>
                  setView((current) => ({ ...current, jm: Number(event.target.value) }))
                }
                className={selectClass}
                data-testid={testId ? `${testId}-month` : undefined}
              >
                {PERSIAN_MONTH_NAMES.map((name, index) => (
                  <option key={name} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="سال"
                value={view.jy}
                onChange={(event) =>
                  setView((current) => ({ ...current, jy: Number(event.target.value) }))
                }
                className={selectClass}
                data-testid={testId ? `${testId}-year` : undefined}
              >
                {years.map((year) => (
                  <option key={year} value={year}>
                    {toPersianDigits(String(year))}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => moveMonth(1)}
              aria-label="ماه بعد"
              className="club-btn-ghost flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-7 gap-1 text-center">
            {PERSIAN_WEEKDAY_NAMES.map((weekday) => (
              <span key={weekday} className="club-muted py-1 text-[11px] font-bold">
                {weekday}
              </span>
            ))}
            {cells.map((cell, index) => {
              if (!cell) return <span key={`empty-${index}`} aria-hidden="true" />
              const isSelected =
                selected.jy === cell.jy &&
                selected.jm === cell.jm &&
                selected.jd === cell.jd
              const isToday =
                today !== null &&
                today.jy === cell.jy &&
                today.jm === cell.jm &&
                today.jd === cell.jd
              return (
                <button
                  key={`${cell.jy}-${cell.jm}-${cell.jd}`}
                  type="button"
                  onClick={() => chooseDay(cell.jd)}
                  aria-label={formatJalaliDate(cell.jy, cell.jm, cell.jd)}
                  aria-pressed={isSelected}
                  className={`flex h-8 items-center justify-center rounded-lg text-xs font-bold transition ${
                    isSelected
                      ? 'club-btn-primary'
                      : isToday
                        ? 'club-gold ring-1 ring-inset ring-[color:var(--club-focus)]'
                        : 'club-ink hover:bg-[var(--club-row-hover-bg)]'
                  }`}
                  data-testid={testId ? `${testId}-day-${cell.jd}` : undefined}
                >
                  {toPersianDigits(String(cell.jd))}
                </button>
              )
            })}
          </div>

          <div className="club-rule mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <div className="flex items-center gap-1.5">
              <label className="club-soft flex items-center gap-1.5 text-[11px]">
                <span>ساعت</span>
                <select
                  aria-label="ساعت"
                  value={selected.hour}
                  onChange={(event) =>
                    chooseTime(Number(event.target.value), selected.minute)
                  }
                  className={selectClass}
                  data-testid={testId ? `${testId}-hour` : undefined}
                >
                  {Array.from({ length: 24 }, (_, hour) => (
                    <option key={hour} value={hour}>
                      {faNumber(hour)}
                    </option>
                  ))}
                </select>
              </label>
              <span className="club-muted">:</span>
              <label className="flex items-center gap-1.5 text-[11px]">
                <span className="sr-only">دقیقه</span>
                <select
                  aria-label="دقیقه"
                  value={selected.minute}
                  onChange={(event) =>
                    chooseTime(selected.hour, Number(event.target.value))
                  }
                  className={selectClass}
                  data-testid={testId ? `${testId}-minute` : undefined}
                >
                  {Array.from({ length: 60 }, (_, minute) => (
                    <option key={minute} value={minute}>
                      {faNumber(minute)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="club-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition"
              data-testid={testId ? `${testId}-confirm` : undefined}
            >
              <Check className="h-3.5 w-3.5" />
              تعیین شد
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
