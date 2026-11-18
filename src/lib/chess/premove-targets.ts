import type { Chess, Square } from "chess.js";

const FILES = "abcdefgh";

function squareAt(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${FILES[file]}${rank + 1}` as Square;
}

function findKing(chess: Chess, colour: "w" | "b"): Square | null {
  for (let rank = 0; rank < 8; rank += 1) {
    for (let file = 0; file < 8; file += 1) {
      const square = squareAt(file, rank)!;
      const piece = chess.get(square);
      if (piece?.type === "k" && piece.color === colour) return square;
    }
  }
  return null;
}

/**
 * Every square the selected piece can be pointed at during a pre-move.
 *
 * The legality of a pre-move is only known when the turn comes, so this list is
 * deliberately wider than `chess.moves()`: a pinned piece may be unpinned by the
 * opponent's reply, a piece blocked by its own men may have them captured or moved
 * by the plan that precedes it, and a pawn may push into a square the opponent is
 * about to vacate. Offering only the moves that are legal *now* hides those plans
 * from the player. Every queued move is still checked against the real position at
 * play time; this list only decides what the player is allowed to ask for.
 *
 * The one thing the plan cannot control is the opponent's men, so their pieces stop
 * a sliding ray at the square they occupy — a capture is offered, a move through
 * them is not. Kings are never targets: a king cannot be captured, and one's own
 * king cannot step aside before the pre-move is played.
 */
export function premoveTargets(
  chess: Chess,
  square: Square,
  ownColour: "w" | "b",
): Square[] {
  const targets = new Set<Square>(
    chess.moves({ square, verbose: true }).map((move) => move.to as Square),
  );

  const piece = chess.get(square);
  const ownKing = findKing(chess, ownColour);
  const enemyKing = findKing(chess, ownColour === "w" ? "b" : "w");
  // `chess.js` will name the enemy king as a destination in a position where it is
  // already attacked, which is not a position the room can be in — but a king is
  // never a square a pre-move may point at, so the answer is the same either way.
  if (ownKing) targets.delete(ownKing);
  if (enemyKing) targets.delete(enemyKing);
  if (!piece || piece.color !== ownColour) return Array.from(targets);

  const add = (next: Square | null): boolean => {
    if (!next || next === ownKing || next === enemyKing) return false;
    targets.add(next);
    return true;
  };

  const file = FILES.indexOf(square[0]);
  const rank = Number(square[1]) - 1;

  if (piece.type === "p") {
    const direction = ownColour === "w" ? 1 : -1;
    const one = rank + direction;
    // Occupied or not: both the piece ahead and an enemy on the diagonal may move
    // before the turn arrives. Promotion needs no special case here; the chooser
    // asks for the piece whenever the destination is the last rank.
    add(squareAt(file, one));
    if (rank === (ownColour === "w" ? 1 : 6)) {
      add(squareAt(file, rank + 2 * direction));
    }
    add(squareAt(file - 1, one));
    add(squareAt(file + 1, one));
    return Array.from(targets);
  }

  if (piece.type === "n" || piece.type === "k") {
    const steps =
      piece.type === "n"
        ? [
            [1, 2],
            [2, 1],
            [2, -1],
            [1, -2],
            [-1, -2],
            [-2, -1],
            [-2, 1],
            [-1, 2],
          ]
        : [
            [1, 0],
            [1, 1],
            [0, 1],
            [-1, 1],
            [-1, 0],
            [-1, -1],
            [0, -1],
            [1, -1],
          ];
    for (const [df, dr] of steps) add(squareAt(file + df, rank + dr));

    if (piece.type === "k") {
      const homeRank = ownColour === "w" ? 0 : 7;
      if (rank === homeRank && file === 4) {
        const rights = chess.getCastlingRights(ownColour);
        const rookAt = (rookFile: number) => {
          const rook = chess.get(squareAt(rookFile, homeRank) as Square);
          return rook?.type === "r" && rook.color === ownColour;
        };
        if (rights.k && rookAt(7)) add(squareAt(6, homeRank));
        if (rights.q && rookAt(0)) add(squareAt(2, homeRank));
      }
    }
    return Array.from(targets);
  }

  const directions =
    piece.type === "b"
      ? [
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ]
      : piece.type === "r"
        ? [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]
        : [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
            [1, 1],
            [1, -1],
            [-1, 1],
            [-1, -1],
          ];

  for (const [df, dr] of directions) {
    for (let step = 1; step < 8; step += 1) {
      const next = squareAt(file + df * step, rank + dr * step);
      if (!next) break;
      const occupant = chess.get(next);
      if (occupant?.type === "k") break;
      if (!add(next)) break;
      if (occupant && occupant.color !== ownColour) break;
    }
  }

  return Array.from(targets);
}
