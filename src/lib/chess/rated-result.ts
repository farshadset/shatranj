/**
 * Which finished games the ladder counts.
 *
 * The rule is deliberately narrow: a game is left off the ladder only when it was an
 * agreement rather than a contest — an accepted draw inside five full moves with the
 * material still level. Everything else is rated, including a short mate and a short
 * resignation, because those are results somebody earned on the board.
 *
 * A short draw is not automatically worthless. A draw between unequal ratings moves a
 * point from the higher seat to the lower one, so two accounts can farm a little
 * rating with a three-move handshake; that is the game this rule is for. But a draw
 * where one side is a piece up is not a handshake — the material says the result was
 * worth playing on — so it counts and the ordinary Elo result applies.
 *
 * Chess.com draws a narrower line still: a Daily game that ends before the fourth move
 * is not treated as started and moves no rating, except a checkmate. This mirrors the
 * spirit of that — short, unearned endings do not move the ladder — while keeping the
 * test about what the game actually was: an agreement, with nothing on the board to
 * separate the two players.
 *
 * The decision lives here, shared by the room service and the page, because the card
 * has to explain the same decision the server made. A second copy of the rule in the
 * client is how a card ends up claiming a game was rated that was not.
 */
/** Plies below which an accepted draw can be treated as an agreement. */
export const MIN_RATED_DRAW_PLIES = 10;

/** The one draw reason an accepted draw offer produces. */
const AGREED_DRAW_REASON = "draw by agreement";

/**
 * True when the stored reason is the handshake, not the board.
 *
 * Stalemate, repetition, the fifty-move rule and insufficient material each produce a
 * different reason, and every one of them is a real result that the ladder counts.
 */
export function isAgreedDraw(drawReason: string | null | undefined): boolean {
  return (drawReason ?? "").trim().toLowerCase() === AGREED_DRAW_REASON;
}

/** Piece values in pawns, for the material test. A king is not material. */
const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

/**
 * Material on the board, in pawns, from white's side.
 *
 * Read straight off the position rather than off the captured lists: a promotion puts
 * a queen on the board that nobody captured, and the board already counts it as one.
 * Equal material is exactly zero, which is the only answer the rule cares about.
 */
export function materialBalance(fen: string): number {
  const [board = ""] = fen.split(" ");
  let balance = 0;
  for (const square of board) {
    if (square === "/" || (square >= "1" && square <= "8")) continue;
    const value = PIECE_VALUE[square.toLowerCase()] ?? 0;
    balance += square === square.toUpperCase() ? value : -value;
  }
  return balance;
}

/** Why a finished game stays off the ladder, or null when it counts. */
export type UnratedReason = "short-agreed-draw" | null;

export function unratedReason(input: {
  /** Plies played, the same count the trigger in `games.move_count` keeps. */
  plies: number;
  drawReason: string | null | undefined;
  fen: string;
}): UnratedReason {
  if (input.plies >= MIN_RATED_DRAW_PLIES) return null;
  if (!isAgreedDraw(input.drawReason)) return null;
  if (materialBalance(input.fen) !== 0) return null;
  return "short-agreed-draw";
}
