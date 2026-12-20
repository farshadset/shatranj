'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export function ClubDialogLayer({
  onClose,
  children,
}: {
  onClose: () => void
  children: React.ReactNode
}) {
  const [host, setHost] = useState<HTMLElement | null>(null)

  useEffect(() => {
    setHost(document.querySelector<HTMLElement>('[data-club-theme]'))
  }, [])

  if (!host) return null

  return createPortal(
    <div className="club-dialog-layer" role="presentation" onClick={onClose}>
      {children}
    </div>,
    host,
  )
}
