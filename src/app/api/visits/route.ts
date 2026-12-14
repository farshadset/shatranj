import { NextRequest } from 'next/server'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { classifyUserAgent } from '@/lib/visits/classify'
import { clientIp, locateIp } from '@/lib/visits/request-facts'

export const dynamic = 'force-dynamic'

const MAX_PATH_LENGTH = 120
const MAX_SECONDS = 7200

/**
 * One page view, counted anonymously.
 *
 * The body carries only what the browser knows it did: the path it was on and
 * how many seconds it stayed. Device and city come from the request itself and
 * are reduced before anything is written - the IP is resolved in memory and
 * discarded, and the agent string is never stored. Nothing answers but 204:
 * counting must never break a page, and a bad body is simply not counted.
 */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as {
      path?: unknown
      seconds?: unknown
    } | null
    const path = typeof body?.path === 'string' ? body.path.trim() : ''
    const seconds = Math.round(Number(body?.seconds ?? 0))

    const validPath =
      path.startsWith('/') &&
      !path.includes('?') &&
      path.length <= MAX_PATH_LENGTH &&
      !path.startsWith('/admin') &&
      !path.startsWith('/api')
    if (validPath && Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_SECONDS) {
      const admin = getSupabaseAdmin()
      if (admin) {
        const { device, os } = classifyUserAgent(request.headers.get('user-agent'))
        const { country, city } = locateIp(clientIp(request.headers))
        const { error } = await admin.rpc('record_visit', {
          p_path: path,
          p_device: device,
          p_os: os,
          p_country: country,
          p_city: city,
          p_seconds: seconds,
        })
        if (error) {
          console.warn('[visits] could not record a visit:', error.message)
        }
      }
    }
  } catch {
    // Counting is never allowed to be the reason a page fails.
  }
  return new Response(null, { status: 204 })
}
