import type { GameAnalysis } from '@/lib/chess/analysis/types'
import type { GameForAnalysis } from '@/lib/chess/anti-cheat/types'
import {
  generatePuzzlesFromAnalysis,
  isPlayerPuzzleKey,
  type PlayerPuzzleSource,
} from '@/lib/chess/my-puzzles'
import { savePlayerPuzzles } from '@/lib/chess/player-puzzle-store'

/**
 * Generates puzzles for the human seats of a reviewed game.
 *
 * The seats come from the review itself: a bot's moves are not a puzzle for a
 * person, and a seat without a rating identity has no history to file them in.
 */
export async function generateAndSavePlayerPuzzles(input: {
  analysis: GameAnalysis
  game: GameForAnalysis
  source: PlayerPuzzleSource
  sourceGameId: string
  gameUrl?: string | null
}): Promise<number> {
  if (!input.analysis.available) return 0

  let saved = 0
  for (const playerColor of ['white', 'black'] as const) {
    const seat = input.analysis[playerColor]
    const playerKey = playerColor === 'white' ? input.game.whiteKey : input.game.blackKey
    if (!seat || seat.isBot || !playerKey || !isPlayerPuzzleKey(playerKey)) continue

    const drafts = generatePuzzlesFromAnalysis({
      analysis: input.analysis,
      game: input.game,
      playerKey,
      playerColor,
      source: input.source,
      sourceGameId: input.sourceGameId,
      gameUrl: input.gameUrl ?? null,
    })
    if (drafts.length === 0) continue

    try {
      saved += await savePlayerPuzzles(drafts)
    } catch (error) {
      console.warn(
        `[puzzles] could not save personal puzzles for ${playerColor} of ${input.sourceGameId}`,
        error
      )
    }
  }

  return saved
}
