import {
  analysePosition,
  analysePositions,
  EngineBusyError,
  ENGINE_VARIANT_NAME,
} from '@/lib/chess/anti-cheat/engine'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { readCachedAnswer, writeCachedAnswer } from '@/lib/chess/analysis/engine-answer-store'
import {
  evaluationInWhiteFrame,
  type EngineOpinion,
} from '@/lib/chess/analysis/engine-opinion'
import { applyFreeMove, type FreeMove } from '@/lib/chess/free-moves'
import { classifyByExpectedPoints, expectedWinChance, type MoveClass } from '@/lib/chess/anti-cheat/review'
import { Chess, type Square } from 'chess.js'
import { requireEngineAccess, resolveViewer } from '@/lib/plans/entitlements'
import { trackLiveTask } from '@/lib/server/live-activity'

interface BestMoveBody {
  fen: string
  depth?: number
  /**
   * The move the reader has just made on the board, when they have made one.
   *
   * Its squares rather than a SAN, because the reader's move may belong to the side that
   * was not to move, and chess.js will not resolve a notation that says so.
   */
  played?: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }
}

/**
 * What the page learns about a move the reader has played on the board.
 *
 * Judged exactly as the review judges a move played in the game: the best line's value
 * and the move's own value, both from the side that moved, and the difference between
 * them on the review's own bands. So a move made on the board carries the same kind of
 * mark as a move read off the move list, and the chart can plot it beside the game
 * without a second set of rules for what a class means.
 */
interface JudgedFreeMove extends FreeMove {
  evaluationCp: number
  moveClass: MoveClass
  expectedPointsLost: number
}

async function judgeFreeMove(
  fen: string,
  bestCp: number,
  bestUci: string,
  sideToMove: 'w' | 'b',
  played: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' },
  depth: number
): Promise<JudgedFreeMove | null> {
  const applied = applyFreeMove(fen, played.from as Square, played.to as Square, played.promotion)
  if (!applied) return null

  const [after] = await analysePositions([applied.fen], depth, 1)
  if (!after) return null

  /* Both numbers are from the side that moved, which is the side the engine scored the
     position from before the move and the side it will score the position after the
     move from the other way round. Turning the second one over is the whole of the
     comparison; without it a move that gave nothing away reads as the worst move in the
     position. The turn is the opponent's whatever colour moved, so the flip is the same
     one on both sides. */
  const bestWin = expectedWinChance(bestCp)
  const playedWin = expectedWinChance(-after.cp)
  const pointsLost = Math.max(0, bestWin - playedWin)
  // The engine's UCI carries the promotion piece (`e7e8q`), so the played move has to
  // carry it too or a promotion played as the best move is classified as a different
  // move that happened to land on the same squares.
  const playedUci = `${played.from}${played.to}${played.promotion ?? ''}`
  return {
    san: applied.san,
    from: played.from as Square,
    to: played.to as Square,
    color: applied.color,
    evaluationCp: evaluationInWhiteFrame(-after.cp, sideToMove),
    moveClass: classifyByExpectedPoints(pointsLost, playedUci === bestUci),
    expectedPointsLost: pointsLost,
  }
}

/**
 * What the engine would play in this position.
 *
 * The review on the analysis page carries an engine answer for every move of the game,
 * and that answer is what the arrow on the board and the line beside the key are drawn
 * from. This endpoint is the same engine asked again, live, about the position the
 * reader is actually standing in: the stored answer is an answer about the game as it
 * was played, and once a move has been taken back on the page the question is no longer
 * about that game. One search per call, because one search is the smallest thing that
 * can be called a question — a batch would have to be asked for before the reader knew
 * which position they were going to ask about.
 */
/**
 * The stored answer and the position's own evaluation, as one opinion.
 *
 * Both come out of the same search, so they cannot be from two different moments or
 * two different positions — which is the whole reason they are put together here
 * rather than assembled by each of the three places on the page that read them.
 */
function toOpinion(
  answer: { san: string; uci: string; cp: number; topMoves: Array<{ san: string; cp: number }> },
  sideToMove: 'w' | 'b'
): EngineOpinion {
  return {
    best: { san: answer.san, uci: answer.uci, cp: answer.cp },
    alternatives: answer.topMoves,
    sideToMove,
    evaluationCp: evaluationInWhiteFrame(answer.cp, sideToMove),
  }
}

export async function POST(request: Request): Promise<Response> {
  // Counted for the admin dashboard while the search runs: the key is the second
  // kind of heavy work the server does for a reader, and a number that only ever
  // appears after the answer would tell the panel nothing about load.
  return trackLiveTask('key', () => handleKeyRequest(request))
}

async function handleKeyRequest(request: Request): Promise<Response> {
  try {
    const body = await parseJson<BestMoveBody>(request)
    const fen = typeof body.fen === 'string' ? body.fen : ''
    if (!fen) {
      return jsonResponse(
        { error: { code: 'bad_request', message: 'جای تخته لازم است.' } },
        400
      )
    }

    // The position is checked here rather than handed to the engine: a FEN the engine
    // cannot read is a FEN no answer can be given for, and saying so is quicker and
    // clearer than the search failing on it.
    let san: string | null = null
    try {
      new Chess(fen)
    } catch {
      return jsonResponse(
        { error: { code: 'bad_request', message: 'این جای تخته خوانده نمی‌شود.' } },
        400
      )
    }

    /* Capped rather than refused: this is an interactive page, and a caller that asks
       for a depth the engine cannot finish inside its own timeout would otherwise get a
       timeout rather than a move — a search that runs past thirty seconds returns
       nothing at all, and the request that started it is left holding a half-finished
       engine. Eighteen is where the answers were still matching sixteen's on every
       position measured, so nothing is lost by stopping there. */
    const viewer = await resolveViewer(request)
    // The key is a server search: guests and accounts that never verified
    // through Google are refused here rather than after the engine has run.
    requireEngineAccess(viewer, 'key')
    const asked = Number.isFinite(body.depth) ? Number(body.depth) : 16
    const depth = Math.max(
      1,
      Math.min(18, viewer.entitlements.maxKeyDepth, Math.round(asked))
    )

    /* The answer is looked for before it is searched for. A position's answer does not
       change, and a reader who presses the key, turns it off and presses it again
       should not pay for the same searches twice — the second time round the line
       appears as fast as the first, because it was kept rather than computed. */
    const identity = { engineDepth: depth, engineVariant: ENGINE_VARIANT_NAME }
    const sideToMove = new Chess(fen).turn() === 'w' ? 'w' : 'b'

    const judge = async (bestCp: number, bestUci: string) =>
      body.played
        ? judgeFreeMove(fen, bestCp, bestUci, sideToMove, body.played, depth)
        : null

    const cached = await readCachedAnswer(fen, identity)
    if (cached) {
      return jsonResponse({
        opinion: toOpinion(cached, sideToMove),
        played: await judge(cached.cp, cached.uci),
        cached: true,
      })
    }

    const move = await analysePosition(fen, depth)
    if (move) {
      // The engine answers in UCI; the page and the notation beside the key are both in
      // SAN, and converting it here means the two cannot disagree about what was played.
      const chess = new Chess(fen)
      try {
        san = chess.move(move.uci).san
      } catch {
        san = null
      }
    }

    if (move && san) {
      /* The engine's other lines for the same position, converted to the notation the
         page reads. They come out of the same search as the best move, so the reader is
         shown the next best things as well as the best thing without a second search
         being paid for. */
      /* A fresh board for every alternative. One board played the first move and was
         then asked to play the second on a position that no longer existed, so every
         alternative after the first was thrown away and the reader was shown one move
         where the engine had given ten. */
      const topMoves = move.topMoves
        .map((entry) => {
          try {
            return { san: new Chess(fen).move(entry.uci).san, cp: entry.cp }
          } catch {
            return null
          }
        })
        .filter((entry): entry is { san: string; uci: string; cp: number } => entry !== null)
      const answer = { san, uci: move.uci, cp: move.cp, topMoves }
      // Written after the answer, never before it: a row that says a position has an
      // answer when the search failed would be a lie the next request believes.
      await writeCachedAnswer(fen, answer, identity)
      return jsonResponse({
        opinion: toOpinion(answer, sideToMove),
        played: await judge(move.cp, move.uci),
      })
    }

    return jsonResponse({ opinion: null })
  } catch (error: unknown) {
    if (error instanceof EngineBusyError) {
      return jsonResponse(
        {
          error: {
            code: error.code,
            message: 'موتور تحلیل در حال حاضر اشباع است. چند لحظه بعد دوباره تلاش کنید.',
          },
        },
        error.status,
        { 'Retry-After': String(error.retryAfterSeconds) }
      )
    }
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}