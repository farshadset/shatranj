'use client'

import { useEffect, useId, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Info, X } from 'lucide-react'

export type ClubGuideRule = { title: string; body: string }

export function ClubGuideDialog({
  title,
  rules,
  footer,
  onClose,
}: {
  title: string
  rules: ClubGuideRule[]
  footer?: ReactNode
  onClose: () => void
}) {
  const titleId = useId()
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [classicFallback, setClassicFallback] = useState(false)

  useEffect(() => {
    const themed = document.querySelector<HTMLElement>('[data-club-theme]')
    setClassicFallback(!themed)
    setHost(themed ?? document.body)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  if (!host) return null

  return createPortal(
    <div
      className="club-dialog-layer"
      role="presentation"
      data-club-theme={classicFallback ? 'classic' : undefined}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="club-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto"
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
            aria-label="بستن راهنما"
            className="club-btn-ghost rounded-lg border p-1.5 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-2 space-y-2.5">
          {rules.map((rule) => (
            <p key={rule.title} className="club-dialog-message text-xs">
              <span className="club-gold font-black">{rule.title}: </span>
              {rule.body}
            </p>
          ))}
        </div>

        {footer ? (
          <p className="club-dialog-message mt-2 text-[11px]">{footer}</p>
        ) : null}
      </div>
    </div>,
    host,
  )
}
