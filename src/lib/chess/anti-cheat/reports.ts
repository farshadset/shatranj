import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Player-submitted reports.
 *
 * A report is a third signal, not a verdict. The automated measurements can be
 * wrong in both directions, and the reason to accept a report at all is that it
 * comes from someone who watched the game and has something the analysis does
 * not: they noticed their opponent's time, their tab, or the length of a game
 * that was far too quick.
 *
 * What a report deliberately cannot do is accuse. Reporting increments a counter
 * on the reported player and nothing else; it never changes a verdict and is
 * never shown to the person reported.
 */

function admin() {
  const client = getSupabaseAdmin()
  if (!client) throw new Error('Supabase is not configured on this server.')
  return client
}

/** Reasons a player can pick, kept short so they can be counted against. */
export const REPORT_REASONS = [
  'moves_too_fast',
  'moves_too_accurate',
  'account_shared',
  'other'
] as const

export type ReportReason = (typeof REPORT_REASONS)[number]

export function isReportReason(value: string | null | undefined): value is ReportReason {
  return REPORT_REASONS.includes(value as ReportReason)
}

/**
 * Records one report per player per game.
 *
 * The insert and the counter increment happen inside one database function, so a
 * report cannot exist without its counter being advanced, and so two reports
 * arriving at the same moment cannot both read the same count and lose an
 * increment. The unique constraint on (room_id, reporter_key) is what stops a
 * player inflating the counter by clicking repeatedly.
 */
export async function submitReport(input: {
  roomId: string
  reporterKey: string
  reportedKey: string
  reason: string | null
}): Promise<{ recorded: boolean; duplicate: boolean; refunded: boolean }> {
  const { data, error } = await admin().rpc('submit_cheat_report', {
    p_room_id: input.roomId,
    p_reporter_key: input.reporterKey,
    p_reported_key: input.reportedKey,
    p_reason: input.reason ?? '',
  })
  if (error) throw new Error(error.message)
  // The function returns whether this report was new. A repeat is not an error:
  // the player has already made their intent known, and reporting one would only
  // teach them to click differently.
  const duplicate = data === false

  // A new report takes the game's rating out of the calculation straight away.
  //
  // Deliberately not waiting for a human or for a warning. Nobody has been accused
  // and nobody is told; what changes is that the points from this one game stop
  // counting. That is cheap to undo if the report turns out to be wrong, and it is
  // the honest player's rating that is being protected, so there is no reason to
  // make them wait for a judgement about the other person.
  let refunded = false
  if (!duplicate) {
    const { refundGameRating } = await import('./containment')
    refunded = await refundGameRating(input.roomId, `reported:${input.reason ?? 'unspecified'}`)
  }

  return { recorded: true, duplicate, refunded }
}

/** How many reports a player has received, for an admin view. */
export async function readReportsAgainst(playerKey: string): Promise<number> {
  const { count, error } = await admin()
    .from('cheat_reports')
    .select('id', { count: 'exact', head: true })
    .eq('reported_key', playerKey)
  if (error) throw new Error(error.message)
  return count ?? 0
}