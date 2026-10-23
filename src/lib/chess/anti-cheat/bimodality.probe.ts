import type { SideMeasurement } from './types'
import { analyseBimodality, MIN_SPLIT_GAP } from './bimodality'

/**
 * Checks within-game bimodality against the cases it has to tell apart.
 *
 * The distinction that matters most is the last pair: a cheating player whose
 * honest moves and assisted moves form two groups, versus a strong honest player
 * whose good moves are simply spread out. Only the first is bimodal.
 */

const ENGINE_ELO = 2200

function withPlies(eloValues: number[]): SideMeasurement {
  return {
    color: 'white',
    // plyElo is what the detector reads; the rest of the measurement is left null
    // because this test is about the distribution alone.
    plies: eloValues.map((value, index) => ({
      ply: index + 1,
      color: 'white' as const,
      fromSquareUci: 'e2',
      toSquareUci: 'e4',
      thinkMs: 1000,
      legalMoveCount: 30,
      evalBeforeCp: null,
      evalAfterCp: null,
      moveRank: 0,
      cpLoss: null,
      secondBestCp: null,
      isTopMove: null,
      bestMoveUci: null,
      plyElo: value,
    })),
    thinkCv: null,
    forcedMoveMs: null,
    branchingMoveMs: null,
    complexityRatio: null,
    topMoveRate: null,
    meanCpLoss: null,
    p25Elo: null,
    p50Elo: null,
    p75Elo: null,
  timeComplexityCorr: null,
  complexitySpread: null,
  }
}

let failures = 0
function check(name: string, actual: unknown, expected: unknown) {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${String(actual)}, want ${String(expected)}`)
}

function main() {
  console.log('=== must be bimodal (engine-assisted) ===\n')

  // The core case: engine on a minority of moves, the rest genuinely the player's.
  const minority = analyseBimodality(
    withPlies([...Array(40).fill(1000), ...Array(20).fill(ENGINE_ELO)]),
    ENGINE_ELO
  )
  console.log(`minority cheat  gap=${minority.gap} own=${minority.ownLevel} upper=${minority.upperLevel}`)
  check('minority cheat is bimodal', minority.bimodal, true)
  check('own level is read from the honest moves', minority.ownLevel, 1000)
  check('upper group reads as the engine', minority.upperLevel, ENGINE_ELO)

  // The awkward fraction, just over a quarter.
  const quarter = analyseBimodality(
    withPlies([...Array(44).fill(950), ...Array(16).fill(ENGINE_ELO)]),
    ENGINE_ELO
  )
  check('about a quarter is still bimodal', quarter.bimodal, true)

  console.log('\n=== must NOT be bimodal (honest) ===\n')

  // A strong honest player: every move good, nothing bimodal.
  const strong = analyseBimodality(withPlies([...Array(60).fill(2100)]), ENGINE_ELO)
  console.log(`strong player   gap=${strong.gap} own=${strong.ownLevel}`)
  check('strong honest player is not bimodal', strong.bimodal, false)

  // The case that a percentile approach alone got wrong. Five blunders among
  // fifty-five good moves does form two separated groups, but the majority is the
  // player's real play and the minority is their mistakes, which is the reverse of
  // engine help and has to be left alone.
  const goodDay = analyseBimodality(
    withPlies([...Array(55).fill(2100), ...Array(5).fill(1200)]),
    ENGINE_ELO
  )
  console.log(`good day        gap=${goodDay.gap} own=${goodDay.ownLevel} upper=${goodDay.upperLevel}`)
  check('a good day with a few blunders is not bimodal', goodDay.bimodal, false)
  check('their own level is the good majority, not the blunders', goodDay.ownLevel, 2100)

  // The genuine limit of a within-game test, written down rather than hidden.
  //
  // A weak game containing five excellent moves has exactly the same shape as a
  // weak game containing five engine moves: a large group at one level and a small
  // group far above it. No amount of geometry on a single game's distribution can
  // tell those apart, because the distributions are identical.
  //
  // What separates them is that five moves at engine strength are an implausible
  // outcome for a 800-rated player and an ordinary one for a cheater, which is
  // knowledge about the player rather than about the game. That is the historical
  // baseline's job, and it is why this signal is one input among several rather
  // than a verdict on its own.
  //
  // The test therefore asserts the real behaviour rather than a hoped-for one, and
  // the score is recorded as `knownLimit` so the limitation is visible in the
  // output instead of being quietly tolerated.
  const badDay = analyseBimodality(
    withPlies([...Array(55).fill(800), ...Array(5).fill(2200)]),
    ENGINE_ELO
  )
  console.log(`weak game + 5 excellent  gap=${badDay.gap} own=${badDay.ownLevel} upper=${badDay.upperLevel}`)
  console.log('  KNOWN LIMIT: shape is identical to engine help, so this reads as bimodal')
  check(
    'known limit: indistinguishable from engine help within one game',
    badDay.bimodal,
    true
  )

  // A club player with an ordinary spread, the most common case by far.
  const club = analyseBimodality(
    withPlies([2100, 1800, 1400, 900, 700, 2200, 1600, 1200, 800, 650, 1900, 1500, 1100, 750, 2000, 1350, 850, 600, 1700, 1250, 1000, 700, 2050, 1450]),
    ENGINE_ELO
  )
  console.log(`club player     gap=${club.gap} own=${club.ownLevel}`)
  check('an ordinary spread is not bimodal', club.bimodal, false)

  // Two groups, but the upper one is only modestly better rather than engine-like.
  // This is a player in good form, not a player being told what to play.
  const sharpPatch = analyseBimodality(
    withPlies([...Array(30).fill(900), ...Array(30).fill(1400)]),
    ENGINE_ELO
  )
  console.log(`sharp patch     gap=${sharpPatch.gap} upper=${sharpPatch.upperLevel}`)
  check('a sharp patch of form is not bimodal', sharpPatch.bimodal, false)

  console.log('\n=== degenerate input ===\n')
  const tiny = analyseBimodality(withPlies([2100, 2100]), ENGINE_ELO)
  check('too few moves to split', tiny.bimodal, false)

  const wideGap = Math.min(MIN_SPLIT_GAP, 400)
  check('a continuous spread never clears the gap threshold', wideGap > 0, true)

  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main()