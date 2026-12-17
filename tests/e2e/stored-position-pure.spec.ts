import { expect, test } from "@playwright/test";
import { Chess } from "chess.js";

import { chessFromStoredGame } from "@/lib/chess/stored-position";

test.describe("stored position hydration", () => {
  test("loads the full PGN history, not only the FEN", () => {
    const complete = new Chess();
    for (const san of ["e4", "e5", "Nf3"]) complete.move(san);

    const chess = chessFromStoredGame({
      fen: complete.fen(),
      pgn: complete.pgn(),
    });

    expect(chess.history()).toEqual(["e4", "e5", "Nf3"]);
    chess.move("Nc6");
    expect(chess.history()).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    expect(chess.pgn()).toContain("1. e4 e5 2. Nf3 Nc6");
  });

  test("replays the move list when the PGN is missing", () => {
    const complete = new Chess();
    const sans = ["d4", "d5", "c4"];
    for (const san of sans) complete.move(san);

    const chess = chessFromStoredGame(
      { fen: complete.fen(), pgn: null },
      sans.map((san) => ({ san })),
    );

    expect(chess.history()).toEqual(sans);
  });

  test("ignores a PGN that does not match the stored FEN", () => {
    const complete = new Chess();
    for (const san of ["e4", "c5"]) complete.move(san);
    const stale = new Chess();
    stale.move("d4");

    const chess = chessFromStoredGame(
      { fen: complete.fen(), pgn: stale.pgn() },
      [{ san: "e4" }, { san: "c5" }],
    );

    expect(chess.history()).toEqual(["e4", "c5"]);
  });

  test("falls back to the bare FEN when no history is available", () => {
    const complete = new Chess();
    complete.move("e4");

    const chess = chessFromStoredGame({ fen: complete.fen(), pgn: null });

    expect(chess.fen()).toBe(complete.fen());
    expect(chess.history()).toEqual([]);
  });
});
