import type { GameAnalysis } from '@/lib/chess/analysis/types'
import type { GameForAnalysis } from '@/lib/chess/anti-cheat/types'
import type { PlayableGame } from '@/lib/history/game-loader'
import type { RoomSnapshot } from '@/lib/chess/types'
import { gameFromSnapshot } from '@/lib/chess/analysis/browser-review'
import {
  gameForPlayableGame,
  generatePuzzlesFromAnalysis,
  type PlayerPuzzleSource,
} from '@/lib/chess/my-puzzles'
import { saveMyPuzzles } from '@/lib/chess/client'

interface SaveFromGameInput {
  game: GameForAnalysis
  analysis: GameAnalysis
  playerKey: string
  playerColor: 'white' | 'black'
  source: PlayerPuzzleSource
  sourceGameId: string
  gameUrl?: string | null
}

async function saveFromGame(input: SaveFromGameInput): Promise<number> {
  const seat = input.analysis[input.playerColor]
  if (!input.analysis.available || !seat || seat.isBot) return 0

  const drafts = generatePuzzlesFromAnalysis({
    analysis: input.analysis,
    game: input.game,
    playerKey: input.playerKey,
    playerColor: input.playerColor,
    source: input.source,
    sourceGameId: input.sourceGameId,
    gameUrl: input.gameUrl ?? null,
  })
  if (drafts.length === 0) return 0

  const response = await saveMyPuzzles(input.playerKey, drafts)
  return response.saved ?? 0
}

/** Files the local player's puzzles after a browser review of a room game. */
export async function savePlayerPuzzlesFromSnapshot(input: {
  snapshot: RoomSnapshot
  analysis: GameAnalysis
  playerKey: string
  playerColor: 'white' | 'black' | null
}): Promise<number> {
  if (!input.playerColor) return 0
  return saveFromGame({
    game: gameFromSnapshot(input.snapshot),
    analysis: input.analysis,
    playerKey: input.playerKey,
    playerColor: input.playerColor,
    source: 'site',
    sourceGameId: input.snapshot.roomId,
  })
}

/** Files the reader's puzzles after a browser review of an imported game. */
export async function savePlayerPuzzlesFromHistory(input: {
  game: PlayableGame
  analysis: GameAnalysis
  playerKey: string
  playerColor: 'white' | 'black'
  source: PlayerPuzzleSource
  sourceGameId: string
  gameUrl?: string | null
}): Promise<number> {
  return saveFromGame({
    game: gameForPlayableGame(input.game, `${input.source}:${input.sourceGameId}`),
    analysis: input.analysis,
    playerKey: input.playerKey,
    playerColor: input.playerColor,
    source: input.source,
    sourceGameId: input.sourceGameId,
    gameUrl: input.gameUrl,
  })
}
