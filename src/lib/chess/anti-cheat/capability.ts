/**
 * What this detector can and cannot currently do, in one place.
 *
 * Exists because the signal set makes the opposite impression. `SignalSet` carries six
 * keys, `detectSignals` returns six booleans, and the threshold table holds six
 * numbers, so a reader arriving cold reasonably concludes this is a six-signal detector.
 * Three of those signals are switched off, two of the remaining three produced no usable
 * data on the corpus they were measured against, and the one that works needs several
 * games of history before it will speak at all.
 *
 * None of that is visible from the types. This module states it in words, in one place,
 * and both the documentation and the status output read from here so the two cannot
 * drift apart and leave a confident reader with a false picture.
 */

/** Signals switched off, and the measurement that showed they do not separate. */
export const DISABLED_REASONS: Readonly<Record<string, string>> = {
  steadyThinking:
    'Think-time regularity. Measured over nineteen thousand real three-minute games: the first percentile is 0.12, the fifth 0.28, the median 0.57. A defensible false-positive rate now exists, at about one honest game in twenty, which is too expensive to sit beside a rating. What does not exist is evidence that it separates anything, because the only corpus with logged assistance had its clock contaminated by reading an on-screen hint, and no unprompted corpus exists. The threshold is set and the signal is still off.',
  engineLikeAccuracy:
    'Share of engine-best moves. Honest players already take the engine first choice about 35% of the time on their own, and assisted moves in the same corpus landed at 38%. Any threshold quiet enough to be safe also sits above every player.',
  bimodalPlay:
    'Splitting a game move ratings into two separated groups. Honest games produced the wider gap at the median and the two distributions only parted at the 99th percentile. It fired on nobody, honest or otherwise.'
}

/**
 * Signals that are enabled, and whether each has been measured to separate cheating
 * from ordinary play.
 *
 * `measuresSomething` is the honest column. Enabled signals with false are computed,
 * stored and reported, but do not contribute to the score or count toward the
 * agreement needed for a decision. They are still recorded because the record is what
 * a future recalibration would be done from.
 */
export const LIVE_SIGNAL_STATUS: ReadonlyArray<{
  name: string
  enabled: boolean
  measuresSomething: boolean
  note: string
}> = [
  {
    name: 'playedAboveLevel',
    enabled: true,
    measuresSomething: true,
    note: 'Within-player departure, judged against the player own move-quality spread rather than an absolute level, because an absolute one marked 38% of honest players. Measured on 309 real three-minute games from this application own format: 6.5% false positives at five or more games of history, inside the 7% budget, and 29.8% at four. That is why five is the floor. The earlier figure of 4.3% came from a five-minute tournament whose clock included time spent reading an on-screen engine suggestion, and it did not survive contact with our own data.'
  },
  {
    name: 'newAccount',
    enabled: true,
    measuresSomething: false,
    note: 'Account age relative to this site. A description of the account rather than of the play, so it cannot support a decision. It is recorded for measurement only and does not count toward the agreement requirement; it fired on none of the 1010 real player-games measured.'
  },
  {
    name: 'timeIgnoresComplexity',
    enabled: true,
    measuresSomething: false,
    note: 'Think time not responding to position complexity. Measured on nineteen thousand real three-minute games, the median correlation between think time and legal move count is 0.01, with half of honest games negative. Human think time in a no-increment game is driven by tension and clock, not by how many moves exist, so legal move count is a poor proxy and this measurement is noise around zero. Separately, only 4.8% of seats produce a ratio at all, because a game needs five-or-fewer and fifteen-or-more legal moves in quantity. Recorded for measurement only; it does not contribute to the score or count toward a decision.'
  },
  {
    name: 'steadyThinking',
    enabled: false,
    measuresSomething: false,
    note: DISABLED_REASONS.steadyThinking
  },
  {
    name: 'engineLikeAccuracy',
    enabled: false,
    measuresSomething: false,
    note: DISABLED_REASONS.engineLikeAccuracy
  },
  {
    name: 'bimodalPlay',
    enabled: false,
    measuresSomething: false,
    note: DISABLED_REASONS.bimodalPlay
  }
]

/** How many games of history the one live signal needs before it will speak. */
/**
 * The sample every timing figure above was measured on, so a reader can weigh them.
 */
export const MEASUREMENT_SAMPLE =
  '19,203 seats from 16,557 real three-minute games on lichess for the timing statistics, and 618 seats from 309 of those games run through Stockfish for the deviation signal: our own time control, centisecond clocks, nobody prompted'

export const HISTORY_REQUIREMENT =
  'at least seven games, which is where the measured false-positive rate stops falling'

/**
 * The one-line version, for a status line or a summary.
 *
 * Phrased so that nobody reading it later can mistake this for a working detector.
 */
export const STATUS_SUMMARY =
  'Disarmed, and currently incapable of issuing a warning: of six measured signals one is ' +
  'validated, two are enabled but unvalidated, and three are disabled. The validated one ' +
  `compares a game to the player's own history and stays silent until a player has ${HISTORY_REQUIREMENT}.`

/** A multi-line report, printed by the status script and embedded in the documentation. */
export function describeCapability(): string {
  const lines: string[] = []
  lines.push('anti-cheat capability')
  lines.push('')
  lines.push(`  ${STATUS_SUMMARY}`)
  lines.push('')
  lines.push(`  history required before the live signal speaks: ${HISTORY_REQUIREMENT}`)
  lines.push('')
  lines.push('  signals:')
  const width = Math.max(...LIVE_SIGNAL_STATUS.map((s) => s.name.length))
  for (const signal of LIVE_SIGNAL_STATUS) {
    const state = signal.enabled
      ? signal.measuresSomething
        ? 'enabled, validated'
        : 'enabled, UNVALIDATED'
      : 'disabled'
    lines.push(`    ${signal.name.padEnd(width)}  ${state}`)
    for (const chunk of wrap(signal.note, 76)) {
      lines.push(`      ${chunk}`)
    }
  }
  lines.push('')
  lines.push('  what real games settled:')
  lines.push('    an absolute quality threshold is chance, not caution')
  lines.push('    a threshold no player can reach is dead, not safe')
  lines.push('    the within-player comparison is the only thing that separated')
  return lines.join('\n')
}

function wrap(text: string, width: number): string[] {
  const words = text.split(' ')
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    if (line.length === 0) {
      line = word
    } else if (line.length + word.length + 1 <= width) {
      line += ` ${word}`
    } else {
      lines.push(line)
      line = word
    }
  }
  if (line.length > 0) lines.push(line)
  return lines
}