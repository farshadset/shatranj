'use client'

import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'

/**
 * A panel that folds.
 *
 * The same fold the home page's own drawer uses: the children render inside a grid
 * whose single row animates between zero and one fraction of itself, so the panel
 * slides open and shut instead of popping. The children stay mounted through the
 * closing half of the motion, because a panel that vanishes the instant it is told
 * to close skips the very animation that says it closed.
 *
 * The two states carry their own animation in the stylesheet — `fold-open` spreads
 * 300ms out, `fold-close` takes it back — and the enter/exit pair is timed here only
 * for the unmount.
 */
export function FoldPanel({ open, children }: { open: boolean; children: ReactNode }) {
  const [rendered, setRendered] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => {
    if (open) {
      setCollapsed(false)
      setRendered(true)
      return
    }
    if (!rendered) {
      return
    }
    setCollapsed(true)
    // The animation runs 330ms; a shorter wait would cut the fold visibly, a longer
    // one leaves a blank gap the reader could catch.
    const timer = setTimeout(() => setRendered(false), 330)
    return () => clearTimeout(timer)
  }, [open, rendered])
  if (!rendered) {
    return null
  }
  return (
    <div className={collapsed ? 'fold-close' : 'fold-open'}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}
