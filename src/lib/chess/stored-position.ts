import { Chess } from "chess.js";

type StoredPosition = {
  fen: string;
  pgn?: string | null;
};

type SanMove = {
  san: string;
};

function positionKey(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

export function chessFromStoredGame(
  row: StoredPosition,
  moves?: readonly SanMove[],
): Chess {
  if (row.pgn && row.pgn.trim()) {
    const fromPgn = new Chess();
    try {
      fromPgn.loadPgn(row.pgn);
      if (positionKey(fromPgn.fen()) === positionKey(row.fen)) {
        return fromPgn;
      }
    } catch {
      // Fall through to replaying the move list or loading the bare position.
    }
  }

  if (moves && moves.length > 0) {
    const replayed = new Chess();
    try {
      for (const move of moves) {
        replayed.move(move.san);
      }
      if (positionKey(replayed.fen()) === positionKey(row.fen)) {
        return replayed;
      }
    } catch {
      // Fall through to the bare position.
    }
  }

  const fallback = new Chess();
  fallback.load(row.fen);
  return fallback;
}
