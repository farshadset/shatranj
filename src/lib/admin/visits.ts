import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * What the visit aggregates say, folded for the panel.
 *
 * The rows are counts, not people: a "view" is one page shown, and there is no
 * identifier anywhere to count a returning visitor with. The page says so
 * rather than presenting the number as an audience.
 */
export interface VisitSummary {
  totalViews: number
  totalSeconds: number
  days: Array<{ day: string; views: number; seconds: number }>
  devices: Array<{ label: string; views: number }>
  operatingSystems: Array<{ label: string; views: number }>
  cities: Array<{ label: string; country: string; views: number }>
  paths: Array<{ label: string; views: number }>
}

const DEVICE_LABELS: Record<string, string> = {
  mobile: 'گوشی',
  tablet: 'تبلت',
  desktop: 'رایانه',
  unknown: 'نامشخص',
}

/** The first of the whole UTC days the window covers, as `YYYY-MM-DD`. */
function sinceDay(days: number): string {
  return new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10)
}

const topEntries = (counts: Map<string, number>, limit: number) =>
  [...counts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([label, views]) => ({ label, views }))

export async function readVisits(days: number): Promise<VisitSummary> {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('visit storage is not configured')

  const { data, error } = await admin
    .from('visit_daily')
    .select('day,path,device,os,country,city,views,seconds')
    .gte('day', sinceDay(days))
    .order('day', { ascending: false })
  if (error) throw new Error(error.message)

  const byDay = new Map<string, { day: string; views: number; seconds: number }>()
  const devices = new Map<string, number>()
  const systems = new Map<string, number>()
  const cities = new Map<string, { country: string; views: number }>()
  const paths = new Map<string, number>()
  let totalViews = 0
  let totalSeconds = 0

  for (const row of data ?? []) {
    const day = byDay.get(row.day) ?? { day: row.day, views: 0, seconds: 0 }
    day.views += row.views
    day.seconds += row.seconds
    byDay.set(row.day, day)

    devices.set(row.device, (devices.get(row.device) ?? 0) + row.views)
    systems.set(row.os, (systems.get(row.os) ?? 0) + row.views)
    paths.set(row.path, (paths.get(row.path) ?? 0) + row.views)
    const city = cities.get(row.city) ?? { country: row.country, views: 0 }
    city.views += row.views
    cities.set(row.city, city)
    totalViews += row.views
    totalSeconds += row.seconds
  }

  return {
    totalViews,
    totalSeconds,
    days: [...byDay.values()].sort((left, right) => (left.day < right.day ? 1 : -1)),
    devices: topEntries(devices, 4).map(({ label, views }) => ({
      label: DEVICE_LABELS[label] ?? label,
      views,
    })),
    operatingSystems: topEntries(systems, 8),
    cities: [...cities.entries()]
      .sort((left, right) => right[1].views - left[1].views)
      .slice(0, 12)
      .map(([city, value]) => ({ label: city || 'نامشخص', country: value.country, views: value.views })),
    paths: topEntries(paths, 12),
  }
}
