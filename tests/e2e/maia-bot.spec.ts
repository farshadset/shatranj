import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { existsSync } from "node:fs";
import { BOT_TIERS, getBotTierByRating } from "@/lib/chess/bot-ladder";
import { requireDataApi } from "./data-api-guard";
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from "./helpers/google-account";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test.beforeAll(requireDataApi);

// The bot ladder spends server engine time, and the site now asks for an
// account verified through Google before it will. The helper signs the browser
// in as one without driving Google's consent screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, "bot");
});

test.afterAll(async () => {
  await cleanupGoogleAccounts();
});

/**
 * End-to-end cover for the Maia bot opponent.
 *
 * The model runs in the browser, so almost everything worth testing about it can only
 * be checked in a real browser: that the room is created with a bot seat, that the bot
 * is labelled rather than passed off as a person, that it actually answers a move, and
 * that none of it touches anybody's rating.
 */

const CREATED_ROOMS = new Set<string>();
const CREATED_GUESTS: string[] = [];

/** Playwright does not load .env.local, so cleanup needs it explicitly. */
const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim();
  if (fromProcess) return fromProcess;
  try {
    for (const line of readFileSync(
      resolve(process.cwd(), ".env.local"),
      "utf8",
    ).split("\n")) {
      const [name, ...rest] = line.trim().split("=");
      if (name?.trim() === key)
        return rest
          .join("=")
          .trim()
          .replace(/^["']|["']$/g, "");
    }
  } catch {
    // no .env.local
  }
  return "";
};

const cleanupRooms = async () => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key || CREATED_ROOMS.size === 0) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(",")})`;
  for (const table of ["game_moves", "game_chat", "game_sessions", "games"]) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, {
      method: "DELETE",
      headers,
    });
  }
  CREATED_ROOMS.clear();
};

test.afterEach(async () => {
  await cleanupRooms();
});

test.afterAll(async () => {
  await cleanupRooms();
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key || CREATED_GUESTS.length === 0) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  await fetch(
    `${url}/rest/v1/guest_ratings?client_id=in.(${CREATED_GUESTS.join(",")})`,
    {
      method: "DELETE",
      headers,
    },
  );
});

const gameRow = async (roomId: string) => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(
    `${url}/rest/v1/games?room_id=eq.${roomId}&select=status,turn,fen,opponent_is_bot,bot_rating,rated_applied,black_player_id,version,winner,draw_reason`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  const rows = (await response.json()) as Record<string, unknown>[];
  return rows[0];
};

/**
 * What the client is about to hand the model as elo_self.
 *
 * Read out of the rendered page rather than out of the database, because the
 * database is only the input: the question is whether the number survives all the
 * way to inference. The strength the engine actually receives is stashed on window
 * by the engine module while it runs, which is the only place it is visible without
 * opening the model up.
 */
const maiaRatingsInFlight = (page: Page): Promise<number[]> =>
  page.evaluate(() =>
    (
      (window as unknown as { __maiaRatings?: number[] }).__maiaRatings ?? []
    ).slice(),
  );

/**
 * Ends a bot game as a win for the human seat, without playing one out.
 *
 * The result card is about what the finished room shows, not about the strength of
 * the engine, and a real game against a 1100 rung is neither quick nor guaranteed.
 * The stored row is what the page polls, so writing it directly gives the card an
 * ended game to open on; the star request is stubbed in the test that uses this.
 */
const finishBotGameAsWin = async (roomId: string): Promise<void> => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  const current = await gameRow(roomId);
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}`, {
    method: "PATCH",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      status: "checkmate",
      winner: "white",
      turn: "black",
      version: Number(current.version) + 1,
      ended_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) {
    throw new Error(`could not finish bot game: ${await response.text()}`);
  }
};

const storedMoves = async (roomId: string) => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(
    `${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=ply,from_square,to_square&order=ply.asc`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  return (await response.json()) as {
    ply: number;
    from_square: string;
    to_square: string;
  }[];
};

const startBotGame = async (page: Page, levelId: string): Promise<string> => {
  // The ladder is on its own page rather than on the home screen, because it is
  // forty rungs and the home screen's column of ways to start a game is not where
  // a control that size belongs. Picking a rung starts the game, so the card is
  // the only click: there is no second button to confirm a choice already made.
  await page.goto("/bot");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId(`bot-level-${levelId}`).click();
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 });
  const roomId = new URL(page.url()).searchParams.get("room") ?? "";
  CREATED_ROOMS.add(roomId);
  await expect(page.getByTestId("chess-square-e2")).toBeVisible({
    timeout: 60_000,
  });
  return roomId;
};

/**
 * Finishes a bot game as a win and opens the analysis page it links to.
 *
 * The room keeps the game in memory until its poll notices the finished row, so the
 * result card is the signal that the analysis page will open on the same finished
 * game rather than on a stale active one. The star award is stubbed: it runs a
 * server review, and the tests that use this are about the browser's review.
 */
const openFinishedBotGameAnalysis = async (page: Page): Promise<string> => {
  const roomId = await startBotGame(page, "1100");

  await page.getByTestId("chess-square-e2").click();
  await page.getByTestId("chess-square-e4").click();
  await expect
    .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
    .toBeGreaterThanOrEqual(2);

  await page.route("**/api/chess/bot-stars", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ stars: 2, accuracy: 70, awarded: 2 }),
    }),
  );
  await finishBotGameAsWin(roomId);
  await expect(page.getByTestId("bot-win-modal")).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("link", { name: "تحلیل بازی" }).click();
  await expect(page).toHaveURL(new RegExp(`/analysis\\?room=${roomId}`));
  await expect(page.getByTestId("analysis-replay")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId("accuracy-overview")).toBeVisible({
    timeout: 60_000,
  });
  return roomId;
};

/**
 * Puts the player in a waiting room they own, without going through the queue.
 *
 * The waiting panel this test needs is reachable from any room that is still
 * `waiting`, and quick match cannot reliably provide one on a shared database: it
 * claims whatever is already queued, seats this browser as black, and then there is
 * no panel to act on. Creating the room directly gives a room nobody else is in, so
 * the panel and its buttons are guaranteed to be this player's to use.
 */
const startInWaitingRoom = async (page: Page): Promise<string> => {
  // A relative fetch only resolves on a real origin, so the page has to be somewhere
  // first. evaluate() runs before the first goto would leave it on about:blank.
  await page.goto("/");
  // The room has to be created under the identity the room page will send, because
  // releasing an abandoned waiting room only works for the client that owns it. The
  // page's own guest id is used for exactly that reason; an arbitrary one here would
  // leave the room queued forever and the handover below would be a lie.
  const created = await page.evaluate(async () => {
    const stored = localStorage.getItem("realtime-chess-client-id");
    const clientId = `g:${stored ?? `wait-widget-${Date.now()}`}`;
    localStorage.setItem(
      "realtime-chess-client-id",
      stored ?? clientId.slice(2),
    );
    const response = await fetch("/api/chess/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Wait-Widget",
        timeControlMinutes: 5,
        incrementSeconds: 3,
        clientId,
      }),
    });
    const body = await response.json();
    // The seat key is per room — the generic name this used to write is a key
    // nothing reads, and the page would try to join its own room and be told
    // a creator cannot sit at their own table.
    localStorage.setItem(
      `realtime-chess-session:${body.snapshot.roomId}`,
      JSON.stringify({ roomId: body.snapshot.roomId, session: body.session }),
    );
    return body.snapshot.roomId as string;
  });

  // Tracked so a failed run cannot leave a waiting room behind for the next one to
  // find. The test that uses this hands the room back to the bot, which deletes it,
  // but a failure partway through would otherwise skip that.
  CREATED_ROOMS.add(created);

  await page.goto(`/online?room=${created}`);
  await expect(page.getByTestId("waiting-actions-panel")).toBeVisible({
    timeout: 60_000,
  });
  return created;
};

test.describe("the bot ladder", () => {
  test("every rung carries a name of its own, and the ladder climbs", () => {
    // A picker lists forty rungs, so two of them sharing a name is a rung the
    // player cannot name back to the site afterwards. Duplicates did happen:
    // «کامران» and «نوید» were each handed to two rungs.
    const labels = BOT_TIERS.map((tier) => tier.label);
    expect(new Set(labels).size).toBe(BOT_TIERS.length);

    // And ascending, because the whole list is read as a climb: the picker shows
    // the rung and the picker sorts by it.
    const ratings = BOT_TIERS.map((tier) => tier.rating);
    expect([...ratings].sort((a, b) => a - b)).toEqual(ratings);
  });

  test("the rungs below Maia's floor are the scripted heuristic and the rest are engine-backed", () => {
    // The model covers 600–2600. Below 600 there is no human model to ask, so the
    // scripted heuristic plays; above 1900 Stockfish does. The 600–1000 rungs once
    // fell into the scripted band by accident, which is how a 1000 opponent ended
    // up playing like a 500.
    const engineAt = (rating: number) =>
      BOT_TIERS.find((tier) => tier.rating === rating)?.engine;
    expect(engineAt(300)).toBe("scripted");
    expect(engineAt(500)).toBe("scripted");
    expect(engineAt(600)).toBe("maia");
    expect(engineAt(1000)).toBe("maia");
    expect(engineAt(1900)).toBe("maia");
    expect(engineAt(2000)).toBe("stockfish");
  });

  test("a face on the ladder is a file that is there, and no two rungs share one", () => {
    const faces = BOT_TIERS.map((tier) => tier.face).filter(
      (face): face is string => Boolean(face),
    );
    // A rung whose face 404s shows a broken card rather than a face.
    for (const face of faces) {
      expect(
        existsSync(resolve(process.cwd(), "public", face.replace(/^\//, ""))),
      ).toBe(true);
    }
    // Two rungs wearing one photograph would make two different names look like
    // the same person, which is the one thing the ladder's names have to avoid.
    expect(new Set(faces).size).toBe(faces.length);
  });
});

test.describe("maia bot opponent", () => {
  test("the ladder offers every rung with the rating it will actually play at", async ({
    page,
  }) => {
    await page.goto("/bot");
    await expect(page.getByTestId("bot-level-picker")).toBeVisible();

    // Nothing is folded away, so the very first rung is on the page without a
    // click. This is the thing an accordion gets wrong: it shows six headings and
    // hides the answer to "who is the beginner" behind one.
    await expect(page.getByTestId("bot-level-300")).toBeVisible();

    // Every rung is offered with the rating it will actually play at, so the choice
    // is informed rather than a vague "easy/hard".
    for (const levelId of ["600", "1000", "1100", "1500", "1900"]) {
      const button = page.getByTestId(`bot-level-${levelId}`);
      await expect(button).toBeVisible();
      await expect(button).toContainText(levelId);
      await expect(button).toBeEnabled();
    }

    // The rungs named after a player are named and playable: an engine rung the
    // site cannot serve would be listed but not offered. Read the name off the
    // ladder rather than writing it here, where a rename would outlive it.
    const named = page.getByTestId("bot-level-2800");
    await expect(named).toContainText(getBotTierByRating(2800).label);
    await expect(named).toContainText("2800");
    await expect(named).toBeEnabled();

    // Past every human, still playable and still on the ladder.
    await expect(page.getByTestId("bot-level-3800")).toBeEnabled();

    // The rungs read as one ladder rather than six lists: every card is on the
    // page, and they appear in rating order from 300 to 3800.
    // `button`, not the testid prefix alone: the picker's own testid starts the
    // same way and would otherwise be counted as a rung.
    const order = await page.evaluate(() =>
      [...document.querySelectorAll('button[data-testid^="bot-level-"]')].map(
        (node) =>
          Number(node.getAttribute("data-testid")?.replace("bot-level-", "")),
      ),
    );
    // Counted against the ladder itself rather than a number written here, which
    // goes stale the moment a rung is added and stops noticing one that the picker
    // has quietly dropped.
    expect(order, "no rung may be hidden behind a click").toEqual(
      BOT_TIERS.map((tier) => tier.rating),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("the ladder page still leads to the ladder", async ({ page }) => {
    // The sidebar entry into the ladder is gone; /bot itself remains the route in
    // from a wide window, and the narrow-viewport button on the menu is the other.
    await page.goto("/bot");
    await expect(page.getByTestId("bot-level-picker")).toBeVisible();

    await page.setViewportSize({ width: 430, height: 900 });
    await page.goto("/");
    await page.getByTestId("mobile-offline-play-btn").click();
    await expect(page).toHaveURL(/\/bot$/, { timeout: 30_000 });
    await expect(page.getByTestId("bot-level-picker")).toBeVisible();
  });

  test("a bot game seats a labelled bot and the bot answers a move", async ({
    page,
  }) => {
    const roomId = await startBotGame(page, "1100");

    // Liking, sharing and reporting belong to a game with another person in it:
    // a bot game has no room to share in the history, no saved result to keep
    // and nobody to report. The row is not drawn at all rather than drawn
    // disabled.
    await expect(page.getByTestId("room-like-btn")).toHaveCount(0);
    await expect(page.getByTestId("room-share-btn")).toHaveCount(0);
    await expect(page.getByTestId("report-opponent-button")).toHaveCount(0);

    // The opponent must not be mistaken for a person. The bot portrait at the end of
    // its row is what says so; the name beside it is the rung that was chosen, and
    // carries nothing else.
    await expect(page.getByTestId("opponent-avatar-bot")).toBeVisible();
    // The rung's own name, taken from the ladder rather than written here: the bots
    // are named after people, and a name written into the test outlives the rename.
    await expect(page.getByTestId("opponent-name")).toHaveText(
      getBotTierByRating(1100).label,
    );

    const seated = await gameRow(roomId);
    expect(
      seated.opponent_is_bot,
      "the room should be flagged as a bot game",
    ).toBe(true);
    expect(
      seated.black_player_id,
      "the bot should hold the black seat",
    ).toBeTruthy();

    // White plays, and the bot has to answer on its own.
    await page.getByTestId("chess-square-e2").click();
    await page.getByTestId("chess-square-e4").click();

    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2);

    const moves = await storedMoves(roomId);
    expect(moves[0].from_square + moves[0].to_square).toBe("e2e4");
    // The reply has to be a real move in the position the human left behind. An
    // illegal one would mean the model's output was not checked, and the server
    // refusing it is exactly the failure this guards against.
    expect(moves[1].ply).toBe(2);
    // Every legal reply to the initial position, not a sample of the model's
    // favourites: the sampling hands out any of them (this suite has already
    // seen g7g6), and what keeps an illegal reply from ever being stored is
    // the server's own legality check — the retry test covers that path.
    expect([
      "a7a5", "a7a6", "b7b5", "b7b6", "c7c5", "c7c6", "d7d5", "d7d6",
      "e7e5", "e7e6", "f7f5", "f7f6", "g7g5", "g7g6", "h7h5", "h7h6",
      "b8a6", "b8c6", "g8f6", "g8h6",
    ]).toContain(moves[1].from_square + moves[1].to_square);
  });

  /**
   * Both ends of the model's band, and the rung that was reported: 600 is Maia's
   * floor, 1900 its ceiling on this ladder, and 1000 used to be served by the
   * scripted heuristic while the picker still called it a 1000.
   *
   * A single level would pass even with the strength still hardcoded, as long as the
   * hardcoded value happened to be the one being tested. Checking several means no
   * single constant can satisfy all of them.
   */
  for (const [levelId, rating] of [
    ["600", 600],
    ["1000", 1000],
    ["1900", 1900],
  ] as const) {
    test(`the ${levelId} level is stored and is the rating actually given to the model`, async ({
      page,
    }) => {
      const roomId = await startBotGame(page, levelId);

      // Stored on the game, so the strength is server-side and survives a reload or a
      // shared link rather than depending on this browser's localStorage.
      const stored = await gameRow(roomId);
      expect(
        stored.bot_rating,
        "the chosen strength belongs on the game row",
      ).toBe(rating);
      expect(stored.opponent_is_bot).toBe(true);

      await page.getByTestId("chess-square-e2").click();
      await page.getByTestId("chess-square-e4").click();
      await expect
        .poll(async () => (await storedMoves(roomId)).length, {
          timeout: 60_000,
        })
        .toBeGreaterThanOrEqual(2);

      // The part that actually matters. Everything above only proves the number was
      // stored; this proves it reached elo_self. When the strength was hardcoded on the
      // client this read [1500] for every level while the stored row said 1100.
      const used = await maiaRatingsInFlight(page);
      expect(
        used.length,
        "the bot should have run the model at least once",
      ).toBeGreaterThan(0);
      expect(
        used.every((value) => value === rating),
        `every inference should have run at ${rating}, got ${JSON.stringify(used)}`,
      ).toBe(true);
    });
  }

  test("the offline room's 1200 level is played by Maia, not the scripted heuristic", async ({
    page,
  }) => {
    // The offline room used to hand every level to the scripted heuristic, which
    // made its «متوسط 1200» a 1200 in name only. It resolves the engine from the
    // same ladder as the online board now, so the model has to be the one that
    // answers this move.
    await page.goto("/offline");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.getByTestId("offline-settings-btn").click();
    await page.getByTestId("offline-level-medium").click();
    await page.getByTestId("offline-reset-btn").click();
    await page.getByTestId("chess-square-e2").click();
    await page.getByTestId("chess-square-e4").click();

    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (
                (window as unknown as { __maiaRatings?: number[] })
                  .__maiaRatings ?? []
              ).slice(),
          ),
        { timeout: 60_000 },
      )
      .toContain(1200);
  });

  /**
   * The rungs above the model's band, where Stockfish plays instead.
   *
   * These are a different path end to end, not just a different number: the move is
   * computed by the engine in a Web Worker (or the server fallback) and the model
   * never sees it, so a test that only checked the stored rating would pass on a
   * rung whose engine was never wired up. Asserting that the bot actually answered
   * is what separates the two.
   */
  for (const [levelId, rating] of [
    ["2600", 2600],
    ["3800", 3800],
  ] as const) {
    test(`the ${levelId} engine rung is stored, named, and answers a move`, async ({
      page,
    }) => {
      const roomId = await startBotGame(page, levelId);

      const stored = await gameRow(roomId);
      expect(stored.bot_rating, "the chosen rung belongs on the game row").toBe(
        rating,
      );
      expect(stored.opponent_is_bot).toBe(true);

      // The player has to be able to see which rung they are about to face.
      // Named out of the ladder itself: a name written here outlives the rename.
      await expect(page.getByTestId("opponent-name")).toContainText(
        getBotTierByRating(rating).label,
      );

      await page.getByTestId("chess-square-e2").click();
      await page.getByTestId("chess-square-e4").click();
      await expect
        .poll(async () => (await storedMoves(roomId)).length, {
          timeout: 60_000,
        })
        .toBeGreaterThanOrEqual(2);
    });
  }

  test("a free bot game hides the live evaluation when the browser engine cannot start", async ({
    page,
  }) => {
    // A phone that cannot download the engine is exactly the device this rule is
    // about: the free plan gets no live bar and no server fallback per move, because
    // the post-game depth-8 review is its one engine answer. The game itself must
    // still be playable. The route goes in before navigation so the warm-up cannot
    // finish first and hide the failure.
    let engineAttempts = 0;
    await page.route("**/engine/**", (route) => {
      engineAttempts += 1;
      return route.abort();
    });
    const roomId = await startBotGame(page, "1100");
    let serverReviews = 0;
    await page.route("**/api/chess/bot-live-review", async (route) => {
      serverReviews += 1;
      await route.continue();
    });

    await page.getByTestId("chess-square-e2").click();
    await page.getByTestId("chess-square-e4").click();

    await expect.poll(() => engineAttempts, { timeout: 60_000 }).toBeGreaterThan(0);
    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2);

    await expect(page.getByTestId("evaluation-bar")).toHaveCount(0);
    await expect(page.getByTestId("bot-live-eval-popup")).toHaveCount(0);
    expect(serverReviews, "the free plan must not ask the server for live eval").toBe(0);
  });

  test("a paid bot game also hides the live evaluation when the browser engine cannot start", async ({
    page,
  }) => {
    // The live bar is the browser engine's, paid plan or not. A device that cannot
    // start it gets no bar and the room does not ask the server per move; a paid
    // plan's engine work is the post-game review and the star check, each one pass.
    await page.route("**/api/plans/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          plan: "gold",
          label: "طلایی",
          maxReviewDepth: 19,
          maxKeyDepth: 18,
          analysisPerDay: 100,
          keysPerDay: 100,
        }),
      }),
    );
    let engineAttempts = 0;
    await page.route("**/engine/**", (route) => {
      engineAttempts += 1;
      return route.abort();
    });
    const roomId = await startBotGame(page, "1100");
    let serverReviews = 0;
    await page.route("**/api/chess/bot-live-review", async (route) => {
      serverReviews += 1;
      await route.continue();
    });

    await page.getByTestId("chess-square-e2").click();
    await page.getByTestId("chess-square-e4").click();

    await expect.poll(() => engineAttempts, { timeout: 60_000 }).toBeGreaterThan(0);
    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2);

    await expect(page.getByTestId("evaluation-bar")).toHaveCount(0);
    await expect(page.getByTestId("bot-live-eval-popup")).toHaveCount(0);
    expect(
      serverReviews,
      "the paid plan must not ask the server for the live bar without the browser engine",
    ).toBe(0);
  });

  test("a bot game's live evaluation is answered by the browser, not the server", async ({
    page,
  }) => {
    const roomId = await startBotGame(page, "1100");

    // The browser is the first choice for a bot game: the engine is on the device
    // already, and the answer costs no round trip. Counting the server route is what
    // separates "the bar worked" from "the bar worked in the browser".
    let serverReviews = 0;
    await page.route("**/api/chess/bot-live-review", async (route) => {
      serverReviews += 1;
      await route.continue();
    });

    await page.getByTestId("chess-square-e2").click();
    await page.getByTestId("chess-square-e4").click();

    const bar = page.getByTestId("evaluation-bar");
    await expect(bar).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(async () => (await bar.textContent())?.trim() ?? "", { timeout: 60_000 })
      .not.toBe("");
    expect(serverReviews, "the browser engine should answer the bar").toBe(0);

    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2);
  });

  test("winning a bot game opens the result card with the stars it earned", async ({
    page,
  }) => {
    const roomId = await startBotGame(page, "1100");

    let starRequests = 0;
    await page.route("**/api/chess/bot-stars", async (route) => {
      starRequests += 1;
      // Slow enough that the pending state on the card is observable, and so the
      // test covers both halves of the card rather than only its end state.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ stars: 2, accuracy: 71.6, awarded: 2 }),
      });
    });

    await finishBotGameAsWin(roomId);

    const modal = page.getByTestId("bot-win-modal");
    await expect(modal).toBeVisible({ timeout: 60_000 });
    await expect(modal).toContainText("برنده شدی!");
    await expect(page.getByTestId("bot-win-stars")).toHaveAttribute(
      "data-stars",
      "2",
      { timeout: 60_000 },
    );
    await expect(modal).toContainText("دقت حرکات: ۷۲٪");
    expect(starRequests).toBe(1);
  });

  test("a finished bot game is reviewed in the browser, not on the server", async ({
    page,
  }) => {
    let serverReviews = 0;
    await page.route("**/api/chess/rooms/*/analysis", async (route) => {
      serverReviews += 1;
      await route.continue();
    });

    // Two plies are enough for a review, and they are also the positions the live
    // bar already answered: the browser review should be construction, not a second
    // engine pass.
    await openFinishedBotGameAnalysis(page);

    expect(serverReviews, "the browser review should not ask the server").toBe(0);
  });

  test("a bot game's engine line is answered by the browser, not the server", async ({
    page,
  }) => {
    let serverBestMoves = 0;
    await page.route("**/api/chess/best-move", async (route) => {
      serverBestMoves += 1;
      await route.continue();
    });

    await openFinishedBotGameAnalysis(page);

    // The key belongs to the reader's own strip. Pressing it asks the engine what
    // should have been played in the position the walk is standing in, which is the
    // Self-Analysis half of the split: the search belongs on this device.
    await page.getByTestId("own-variation-toggle").click();
    await expect(page.getByTestId("own-variation-line")).toBeVisible({
      timeout: 90_000,
    });
    await expect(page.getByTestId("own-variation-line")).toContainText(
      /[a-h][1-8]/,
    );
    expect(serverBestMoves, "the browser engine should answer the line").toBe(0);
  });

  test("a player stuck in matchmaking can switch to the bot from the waiting room", async ({
    page,
  }) => {
    const waitingRoomId = await startInWaitingRoom(page);

    // The panel is already up; the escape hatch appears once the countdown expires.
    const botButton = page.getByTestId("waiting-bot-btn");
    await expect(botButton).toBeVisible({ timeout: 60_000 });
    // The search repairs itself in the background; there is no retry button.
    await expect(page.getByTestId("waiting-retry-btn")).toHaveCount(0);
    await expect(page.getByTestId("waiting-share-btn")).toHaveCount(0);

    // It is a link to the bot ladder rather than a second room opened in place:
    // one page that owns "play a bot" is one page that cannot drift from it. The
    // game itself is covered where the ladder starts one, so this stops at the
    // landing and costs one navigation rather than a room.
    await botButton.click();
    await expect(page).toHaveURL(/\/bot/, { timeout: 60_000 });
    await expect(page.getByTestId("bot-level-picker")).toBeVisible();
  });

  test("a bot move that fails is retried rather than left unplayed", async ({
    page,
  }) => {
    // The failure a player sees most often is not "the bot chose badly" but a request
    // that never got an answer: a dropped connection, a server restarting, a deploy
    // landing mid-move. It used to end the game outright, because the position was
    // recorded as handled before the attempt was made and nothing ever asked again —
    // the board stayed live and the bot never answered until the page was reloaded.
    const roomId = await startBotGame(page, "1100");

    // Registered after the game starts because the bot only asks for a move once the
    // player has made one, so nothing before this point can be caught by it.
    let attempts = 0;
    await page.route("**/api/chess/rooms/*/bot-move", async (route) => {
      attempts += 1;
      if (attempts <= 2) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "UNAVAILABLE", message: "down" },
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.getByTestId("chess-square-e2").click();
    await page.getByTestId("chess-square-e4").click();

    // Retried on its own: no reload, and no second click from the player.
    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2);

    // Bounded by the retry delay rather than resent on every poll, so a server that
    // stays down is not turned into a hundred requests.
    expect(attempts).toBeLessThan(20);
  });

  test("a finished bot game moves no rating for anyone", async ({
    page,
    request,
  }) => {
    const guest = `bot-unrated-${Date.now()}`;
    CREATED_GUESTS.push(guest);
    await request.post("/api/profile/rating", {
      data: { clientId: guest, rating: 1400 },
    });

    const roomId = await startBotGame(page, "1100");

    // Resign, which is the cheapest way to end a rated-eligible game.
    await page.getByTestId("chess-square-e2").click();
    await page.getByTestId("chess-square-e4").click();
    await expect
      .poll(async () => (await storedMoves(roomId)).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2);
    await page.getByTestId("chat-resign-btn").click();
    // The bar's resign key asks first now; the dialog's confirm is the one that
    // actually ends the game.
    await page.getByTestId("resign-confirm").click();

    // Settling the rating happens after the result is committed, so it lands a moment
    // after the status flips. Reading too early would see a finished game that has not
    // been written up yet.
    await expect
      .poll(async () => (await gameRow(roomId)).rated_applied, {
        timeout: 30_000,
      })
      .toBe(true);
    await expect
      .poll(async () => (await gameRow(roomId)).status, { timeout: 30_000 })
      .not.toBe("active");

    const row = await gameRow(roomId);
    expect(
      row.rated_applied,
      "a bot game is settled without touching a rating",
    ).toBe(true);

    // The result card says why there is no number, rather than leaving the column
    // out and reading as a screen that never finished loading.
    await expect(page.getByTestId("game-over-rating-unrated")).toHaveText(
      "بدون امتیاز",
    );

    // And the player's own stored rating is untouched.
    const ratings = (await (
      await request.get(`/api/chess/rooms/${roomId}/ratings`)
    ).json()) as { white: { rating: number; gamesPlayed: number } | null };
    expect(ratings.white?.rating ?? 1400).toBe(1400);
    expect(ratings.white?.gamesPlayed ?? 0).toBe(0);
  });

  test("starting another bot game cancels the previous one instead of timing it out", async ({
    page,
  }) => {
    // A bot game has no clock, so its history must never read as a flag fall.
    // The old close wrote `timeout` with no winner, and the result card then
    // showed a drawn title over "black won on time" — the contradiction this
    // pins shut.
    const firstRoomId = await startBotGame(page, "1100");

    // The same browser identity, a different rung: this is the click that closes
    // the previous game through `close_previous_bot_games`.
    await page.goto("/bot");
    await page.getByTestId("bot-level-1300").click();
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 });
    const secondRoomId = new URL(page.url()).searchParams.get("room") ?? "";
    CREATED_ROOMS.add(secondRoomId);
    await expect(page.getByTestId("chess-square-e2")).toBeVisible({
      timeout: 60_000,
    });

    // The replaced game is a cancellation — never a timeout, never a winner.
    const row = await gameRow(firstRoomId);
    expect(row.status).toBe("draw");
    expect(row.winner).toBeNull();
    expect(row.draw_reason).toBe("aborted: replaced by a new bot game");
  });
});
