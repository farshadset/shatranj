/**
 * Prints what the detector currently does, with the live database settings.
 *
 * Exists because the honest state of this system is not visible anywhere else. The
 * signal object has six keys, so it reads as a six-signal detector; the settings table
 * has thresholds in it, so it reads as tuned; and nothing at the entry point says that
 * three signals are switched off, that the fourth is silent until a player has history,
 * or that the whole thing is disarmed and could not warn anyone today.
 *
 * Intended to be the first thing run when picking this work up, and the thing to paste
 * into a discussion about it.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/status.ts
 */
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { DEFAULT_THRESHOLDS, DISABLED_SIGNALS } from './scoring'
import { describeCapability, LIVE_SIGNAL_STATUS } from './capability'
import { MIN_AGREEING_SIGNALS, MIN_ANALYSED_GAMES, MAX_SIGNAL_RATE } from './calibration'

interface SettingsRow {
  armed: boolean
  min_baseline_samples: number
  min_agreeing_signals: number
  min_games_flagged: number
  warning_cooldown_days: number
  min_plies: number
  skip_opening_plies: number
  engine_depth: number
}

async function main() {
  console.log(describeCapability())

  const admin = getSupabaseAdmin()
  if (!admin) {
    console.log('\n  live settings: unavailable (no service credentials)')
    return
  }

  const { data, error } = await admin
    .from('anti_cheat_settings')
    .select('*')
    .eq('id', true)
    .maybeSingle()

  if (error || !data) {
    console.log(`\n  live settings: could not be read (${error?.message ?? 'no row'})`)
    return
  }

  const settings = data as SettingsRow
  const analysed = await countAnalysedGames(admin)

  console.log('\n  live settings and settings in code:')
  console.log(
    `    armed                     ${settings.armed}` +
      (settings.armed ? '' : '   (nothing can be said to a player)')
  )
  console.log(
    `    min_agreeing_signals      ${settings.min_agreeing_signals} in database, ${MIN_AGREEING_SIGNALS} in code`
  )
  console.log(`    min_games_flagged         ${settings.min_games_flagged}`)
  console.log(`    min_baseline_samples      ${settings.min_baseline_samples} (the code floor is 4)`)
  console.log(`    min_plies                 ${settings.min_plies}`)
  console.log(`    skip_opening_plies        ${settings.skip_opening_plies}`)
  console.log(`    engine_depth              ${settings.engine_depth}`)
  console.log(`    analysed games on record  ${analysed} of ${MIN_ANALYSED_GAMES} the gate wants`)

  console.log('\n  thresholds, and whether any player can reach them:')
  const enabled = LIVE_SIGNAL_STATUS.filter((s) => s.enabled).map((s) => s.name)
  console.log(
    `    deviation threshold       ${DEFAULT_THRESHOLDS.minQualityDeviation} standard deviations, measured 4.3% false positives on honest games`
  )
  console.log(
    `    budget                    ${(MAX_SIGNAL_RATE * 100).toFixed(1)}% of measured seats, gate wants ${MIN_ANALYSED_GAMES} games with signal detail`
  )
  for (const name of ['steadyThinking', 'engineLikeAccuracy', 'bimodalPlay'] as const) {
    const value =
      name === 'steadyThinking'
        ? DEFAULT_THRESHOLDS.lowThinkCv
        : name === 'engineLikeAccuracy'
          ? DEFAULT_THRESHOLDS.highTopMoveRate
          : null
    const note =
      value === null
        ? 'no single threshold; it is a shape test'
        : `threshold ${value}`
    console.log(`    ${name.padEnd(25)} ${note}, disabled: ${DISABLED_SIGNALS.has(name)}`)
  }

  const capable = enabled.filter((name) => name === 'playedAboveLevel').length
  console.log(
    `\n  enabled signals: ${enabled.length}, of which ${capable} can currently reach a decision`
  )
  if (capable < MIN_AGREEING_SIGNALS) {
    console.log(
      `  note: fewer capable signals than the agreement requirement of ${MIN_AGREEING_SIGNALS},`
    )
    console.log(
      '        so the warning path is unreachable even if armed. That is deliberate, and'
    )
    console.log('        thresholds.probe checks that the requirement has not been lowered to hide it.')
  }
}

async function countAnalysedGames(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>
): Promise<number> {
  const { count } = await admin
    .from('game_strength_analyses')
    .select('room_id', { count: 'exact', head: true })
  return count ?? 0
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})