'use client'

import { useEffect, useState } from 'react'

import {
  cachedClientEntitlements,
  fetchClientEntitlements,
  type ClientEntitlements,
} from '@/lib/plans/client-entitlements'

/**
 * The reader's plan, read once per tab.
 *
 * `entitlements` is null only until the first lookup settles. Pages that run an
 * engine wait for it; pages that merely draw controls can keep showing every option
 * and clamp once the answer arrives. The lookup never rejects, so there is no error
 * state to render.
 */
export function usePlanEntitlements(): {
  entitlements: ClientEntitlements | null
  loading: boolean
} {
  const [entitlements, setEntitlements] = useState<ClientEntitlements | null>(() =>
    cachedClientEntitlements()
  )
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    void fetchClientEntitlements().then((next) => {
      if (cancelled) return
      setEntitlements(next)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return { entitlements, loading }
}
