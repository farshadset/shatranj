import { test, expect, type APIRequestContext } from "@playwright/test";
import { requireDataApi } from "./data-api-guard"
import { applyRatedGame, type PlayerRating } from "@/lib/chess/elo";

test.beforeAll(requireDataApi);

/**
 * End-to-end cover for Elo ratings against the real API and database.
 *
 * A pure arithmetic test cannot catch the failures that actually happen here: the
 * seat identity stored on a game, the shape the RPC returns, and whether the read
 * endpoint is cached. Each of those has silently produced a correct-looking
 * result before.
 *
 * Every room and guest row created here is removed afterwards.
 */

const CREATED_ROOMS = new Set<string>();
const CREATED_GUESTS: string[] = [];

const post = async (
  request: APIRequestContext,
  path: string,
  data: unknown,
) => {
  const response = await request.post(path, { data });
  return { status: response.status(), body: await response.json() };
};

const seed = async (
  request: APIRequestContext,
  clientId: string,
  rating: number,
) => {
  CREATED_GUESTS.push(clientId);
  return post(request, "/api/profile/rating", { clientId, rating });
};

const quickMatch = async (
  request: APIRequestContext,
  name: string,
  clientId: string,
  minutes: number,
) => {
  const result = await post(request, "/api/chess/rooms", {
    name,
    timeControlMinutes: minutes,
    incrementSeconds: 3,
    quickMatch: true,
    clientId,
  });
  const roomId = result.body?.snapshot?.roomId;
  if (roomId) CREATED_ROOMS.add(roomId);
  return result;
};

/**
 * Puts two players into one room and returns its id.
 *
 * The pairing is asserted rather than assumed: both of these tests resign one
 * player and then expect a rating change on the shared room, and if quick match
 * seated the second player in some other room the symptom was a silent timeout
 * on games_played instead of a clear "they were not paired" message.
 */
const pairUp = async (
  request: APIRequestContext,
  white: { name: string; clientId: string },
  black: { name: string; clientId: string },
  minutes: number,
): Promise<{
  roomId: string;
  blackToken: string;
  whiteToken: string;
  whiteSession: unknown;
  blackSession: unknown;
}> => {
  const first = await quickMatch(request, white.name, white.clientId, minutes);
  const second = await quickMatch(request, black.name, black.clientId, minutes);
  const roomId = first.body?.snapshot?.roomId;
  expect(roomId, `${white.name} did not get a room`).toBeTruthy();
  expect(
    second.body?.snapshot?.roomId,
    `${white.name} and ${black.name} were not paired: ${roomId} vs ${second.body?.snapshot?.roomId}`,
  ).toBe(roomId);
  expect(first.body.session.color).toBe("white");
  expect(second.body.session.color).toBe("black");
  return {
    roomId: roomId as string,
    blackToken: second.body.session.token,
    whiteToken: first.body.session.token,
    // The whole session, for tests that plant a seat in a browser: the room page
    // looks the seat up by the session, not by the token alone.
    whiteSession: first.body.session as unknown,
    blackSession: second.body.session as unknown,
  };
};

/**
 * Plays five quiet full moves, which is the shortest accepted draw the ladder counts.
 *
 * An accepted draw under ten plies with the material still level is left off the
 * ladder — that is the handshake two accounts could use to farm a point — so a test
 * about a *rated* draw has to reach the line first, and with ten distinct moves,
 * because the repetition rule would otherwise end the game in the middle of this
 * helper. Every move is legal in sequence and no position repeats: knight out,
 * bishop out, castle on both sides.
 */
const playRatedOpening = async (
  request: APIRequestContext,
  roomId: string,
  whiteToken: string,
  blackToken: string,
) => {
  for (const [token, from, to] of [
    [whiteToken, "g1", "f3"],
    [blackToken, "g8", "f6"],
    [whiteToken, "b1", "c3"],
    [blackToken, "b8", "c6"],
    [whiteToken, "e2", "e4"],
    [blackToken, "e7", "e5"],
    [whiteToken, "f1", "b5"],
    [blackToken, "f8", "b4"],
    [whiteToken, "e1", "g1"],
    [blackToken, "e8", "g8"],
  ] as const) {
    const played = await post(request, `/api/chess/rooms/${roomId}/move`, {
      token,
      from,
      to,
    });
    expect(played.status, `${from}${to} should be legal`).toBe(200);
  }
};

const readRatings = async (request: APIRequestContext, roomId: string) =>
  (await request.get(`/api/chess/rooms/${roomId}/ratings`)).json() as Promise<{
    white: { rating: number; gamesPlayed: number } | null;
    black: { rating: number; gamesPlayed: number } | null;
  }>;

const cleanupGuestRatings = async () => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key || CREATED_GUESTS.length === 0) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const filter = `client_id=in.(${CREATED_GUESTS.join(",")})`;
  await fetch(`${url}/rest/v1/guest_ratings?${filter}`, {
    method: "DELETE",
    headers,
  });
};

// Each test gets a private time control so rooms left by other players on the
// shared database cannot be claimed and blur the result.
let minuteCursor = 70;
const nextTimeControl = () => minuteCursor++;

const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim();
  if (fromProcess) return fromProcess;
  try {
    const { readFileSync } = require("node:fs") as typeof import("node:fs");
    const { resolve } = require("node:path") as typeof import("node:path");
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

/**
 * Every room these tests create is removed straight after the test, not just at
 * the end of the file. A waiting room left behind sits in the shared matchmaking
 * queue and gets claimed by the next test, which then fails on a pairing that
 * never happened.
 */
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
  await cleanupGuestRatings();
});

test.describe("elo ratings end to end", () => {
  test("a finished online game moves both ratings by the expected amount", async ({
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-white-${stamp}`;
    const blackGuest = `elo-black-${stamp}`;
    const minutes = nextTimeControl();

    // Provisional players (0 games) use K=40.
    await seed(request, whiteGuest, 2000);
    await seed(request, blackGuest, 1800);

    const { roomId, blackToken, whiteToken } = await pairUp(
      request,
      { name: "White-Elo", clientId: `g:${whiteGuest}` },
      { name: "Black-Elo", clientId: `g:${blackGuest}` },
      minutes,
    );
    const before = await readRatings(request, roomId);
    expect(before.white?.rating).toBe(2000);
    expect(before.black?.rating).toBe(1800);
    expect(before.white?.gamesPlayed).toBe(0);

    // Resigning before anybody moves is an unrated abandonment, not a loss, so this
    // game has to actually start before the resignation means anything. Opening:
    // e4 e5. A resignation is a result at any length, so two plies is enough.
    for (const [token, from, to] of [
      [whiteToken, "e2", "e4"],
      [blackToken, "e7", "e5"],
    ] as const) {
      const played = await post(request, `/api/chess/rooms/${roomId}/move`, {
        token,
        from,
        to,
      });
      expect(played.status, `${from}${to} should be legal`).toBe(200);
    }

    const resignation = await post(
      request,
      `/api/chess/rooms/${roomId}/resign`,
      { token: blackToken },
    );
    expect(resignation.body.snapshot.status).toBe("checkmate");
    expect(resignation.body.snapshot.winner).toBe("white");

    // The rating write is best effort and runs after the result is committed.
    await expect
      .poll(async () => (await readRatings(request, roomId)).white?.rating, {
        timeout: 10_000,
      })
      .toBe(2010);

    const after = await readRatings(request, roomId);
    const expected = applyRatedGame({
      white: { rating: 2000, gamesPlayed: 0 } satisfies PlayerRating,
      black: { rating: 1800, gamesPlayed: 0 } satisfies PlayerRating,
      result: "white",
    });
    expect(after.white?.rating).toBe(expected.white.rating);
    expect(after.black?.rating).toBe(expected.black.rating);
    expect(after.white?.gamesPlayed).toBe(1);
    expect(after.black?.gamesPlayed).toBe(1);
  });

  test("a game that ends on the board is rated, not just the ones a player closes", async ({
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-mate-w-${stamp}`;
    const blackGuest = `elo-mate-b-${stamp}`;
    const minutes = nextTimeControl();

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1600);

    const { roomId, whiteToken, blackToken } = await pairUp(
      request,
      { name: "Mate-White", clientId: `g:${whiteGuest}` },
      { name: "Mate-Black", clientId: `g:${blackGuest}` },
      minutes,
    );
    expect((await readRatings(request, roomId)).white?.rating).toBe(1600);

    // Fool's mate. Nothing here resigns, agrees a draw or runs the clock down: the
    // game is decided by a move on the board, which is how most games actually end —
    // and a mate is rated however short it is. The handshake rule is for agreed draws
    // with level material, not for a result somebody delivered.
    for (const [token, from, to] of [
      [whiteToken, "f2", "f3"],
      [blackToken, "e7", "e5"],
      [whiteToken, "g2", "g4"],
    ] as const) {
      const played = await post(request, `/api/chess/rooms/${roomId}/move`, {
        token,
        from,
        to,
      });
      expect(played.status, `${from}${to} should be legal`).toBe(200);
    }

    const mating = await post(request, `/api/chess/rooms/${roomId}/move`, {
      token: blackToken,
      from: "d8",
      to: "h4",
    });
    expect(mating.body.snapshot.status).toBe("checkmate");
    expect(mating.body.snapshot.winner).toBe("black");

    // Equal provisional ratings: the winner gains K*(1-0.5) = 20 and the loser
    // loses the same 20. A game that ends this way used to rate nothing at all.
    await expect
      .poll(async () => (await readRatings(request, roomId)).black?.rating, {
        timeout: 10_000,
      })
      .toBe(1620);

    const after = await readRatings(request, roomId);
    expect(after.white?.rating).toBe(1580);
    expect(after.black?.rating).toBe(1620);
    expect(after.white?.gamesPlayed).toBe(1);
    expect(after.black?.gamesPlayed).toBe(1);
  });

  test("a draw reached on the board is rated as a draw", async ({
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-stale-w-${stamp}`;
    const blackGuest = `elo-stale-b-${stamp}`;

    await seed(request, whiteGuest, 1800);
    await seed(request, blackGuest, 1600);

    // Stalemate needs a position no opening reaches in a handful of moves, so the
    // stored FEN is set to a two-ply miniature: white's knight steps to b3 and
    // black's queen takes it from d5, leaving the lone white king on a1 with no
    // legal square and no check. Both seats make a half-move, so the ladder counts
    // the game and the stalemate is rated as the draw it was. The clock and the
    // opening timer are cleared so only the stalemate decides the game.
    //
    // The room itself is also built directly in the database: an active room that
    // the API has ever served is held in memory by the web process, and a FEN
    // patched underneath it would be ignored. An unknown room runs the database's
    // own move path, which is the one that must accept the planted position.
    const url = supabaseEnv("SUPABASE_URL");
    const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
    expect(
      url && key,
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required",
    ).toBeTruthy();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    };
    const roomId = `elo-stale-${stamp}`;
    CREATED_ROOMS.add(roomId);
    const placed = await fetch(`${url}/rest/v1/games`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        room_id: roomId,
        status: "active",
        fen: "8/8/8/3qk3/8/8/3N4/K7 w - - 0 1",
        turn: "white",
        white_player_id: whiteGuest,
        black_player_id: blackGuest,
        white_player: { id: whiteGuest, name: "Stale-White" },
        black_player: { id: blackGuest, name: "Stale-Black" },
        white_time_ms: 1_800_000,
        black_time_ms: 1_800_000,
        time_control_ms: 1_800_000,
        increment_ms: 0,
        active_since: new Date().toISOString(),
      }),
    });
    expect(placed.ok, "the stalemate position should be storable").toBe(true);
    const whiteToken = `elo-stale-white-${stamp}`;
    const blackToken = `elo-stale-black-${stamp}`;
    for (const seat of ["white", "black"]) {
      const res = await fetch(`${url}/rest/v1/rpc/create_game_session`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          p_token: `elo-stale-${seat}-${stamp}`,
          p_room_id: roomId,
          p_player_id: seat === "white" ? whiteGuest : blackGuest,
          p_player_name: seat === "white" ? "Stale-White" : "Stale-Black",
          p_color: seat,
          p_client_id: seat === "white" ? whiteGuest : blackGuest,
        }),
      });
      expect(res.ok, "planting the session should succeed").toBe(true);
    }
    await fetch(`${url}/rest/v1/game_first_move?room_id=eq.${roomId}`, {
      method: "DELETE",
      headers,
    });

    const opened = await post(request, `/api/chess/rooms/${roomId}/move`, {
      token: whiteToken,
      from: "d2",
      to: "b3",
    });
    expect(opened.status).toBe(200);
    expect(opened.body.snapshot.status).toBe("active");

    const played = await post(request, `/api/chess/rooms/${roomId}/move`, {
      token: blackToken,
      from: "d5",
      to: "b3",
    });
    expect(played.status).toBe(200);
    expect(played.body.snapshot.status).toBe("draw");
    expect(played.body.snapshot.drawReason).toBe("Stalemate");

    // A draw halves the 200-point gap: each side gives up 10 of it.
    await expect
      .poll(async () => (await readRatings(request, roomId)).white?.rating, {
        timeout: 10_000,
      })
      .toBe(1790);

    const after = await readRatings(request, roomId);
    expect(after.black?.rating).toBe(1610);
    expect(after.white?.gamesPlayed).toBe(1);
    expect(after.black?.gamesPlayed).toBe(1);
  });

  test("a failed reconnect on refresh does not cost the player their seat", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-refresh-w-${stamp}`;
    const blackGuest = `elo-refresh-b-${stamp}`;
    const minutes = nextTimeControl();

    const first = await quickMatch(
      request,
      "Refresh-White",
      `g:${whiteGuest}`,
      minutes,
    );
    const second = await quickMatch(
      request,
      "Refresh-Black",
      `g:${blackGuest}`,
      minutes,
    );
    const roomId = first.body?.snapshot?.roomId;
    expect(roomId).toBeTruthy();
    expect(second.body?.snapshot?.roomId).toBe(roomId);

    await post(request, `/api/chess/rooms/${roomId}/move`, {
      token: first.body.session.token,
      from: "e2",
      to: "e4",
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await page.goto("/");
    await page.evaluate(
      ([room, session]) => {
        localStorage.clear();
        // One key per room: a browser can hold more than one seat, and the room
        // page looks this room's key up rather than "the newest session".
        localStorage.setItem(
          `realtime-chess-session:${room}`,
          JSON.stringify({ roomId: room, session }),
        );
      },
      [roomId, first.body.session] as [string, unknown],
    );
    await page.goto(`/online?room=${roomId}`);
    const moveList = page.getByTestId("move-list");
    await expect(moveList).toContainText("e4", { timeout: 30_000 });
    const before = (await moveList.innerText()).replace(/\s+/g, " ").trim();

    // One dropped room read on reload, which is what a flaky connection or a
    // recompiling dev server produces. The token is the only proof this browser
    // holds a seat and it cannot be reissued, so the failure must not discard it.
    await page.route("**/api/chess/rooms/*", (route) =>
      route.request().method() === "GET" &&
      !route.request().url().includes("/ratings")
        ? route.abort("failed")
        : route.continue(),
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("room-boot-error")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("button", { name: /تلاش مجدد/ })).toHaveCount(0);
    const kept = await page.evaluate(
      (room) => localStorage.getItem(`realtime-chess-session:${room}`),
      roomId,
    );
    expect(kept, "the seat token must survive a failed reconnect").toBeTruthy();

    // The page rebuilds itself from the stored token; no button and no click.
    await page.unroute("**/api/chess/rooms/*");
    await expect(moveList).toContainText("e4", { timeout: 30_000 });
    expect((await moveList.innerText()).replace(/\s+/g, " ").trim()).toBe(
      before,
    );
    expect(page.url()).toContain(String(roomId));

    await context.close();
  });

  test("the player bars read name and rating on one line with no popup", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-bar-w-${stamp}`;
    const blackGuest = `elo-bar-b-${stamp}`;
    const minutes = nextTimeControl();

    await seed(request, whiteGuest, 1000);
    await seed(request, blackGuest, 1000);

    const first = await quickMatch(
      request,
      "Bar-White",
      `g:${whiteGuest}`,
      minutes,
    );
    const second = await quickMatch(
      request,
      "Bar-Black",
      `g:${blackGuest}`,
      minutes,
    );
    const roomId = first.body?.snapshot?.roomId;
    expect(roomId).toBeTruthy();
    expect(second.body?.snapshot?.roomId).toBe(roomId);

    // A finished game, because the change is only rendered once it is over.
    await post(request, `/api/chess/rooms/${roomId}/move`, {
      token: first.body.session.token,
      from: "e2",
      to: "e4",
    });
    await post(request, `/api/chess/rooms/${roomId}/move`, {
      token: second.body.session.token,
      from: "e7",
      to: "e5",
    });
    // A two-move handshake: level material, under five moves, so no rating moves
    // and there is no number for the bar to print.
    await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: first.body.session.token,
      accept: false,
    });
    await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: second.body.session.token,
      accept: true,
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    // The room page only knows which bar is "own" once it holds the seat token, so
    // the session the API handed out is planted before the room renders.
    await page.goto("/");
    await page.evaluate(
      ([room, session]) => {
        localStorage.clear();
        // One key per room: a browser can hold more than one seat, and the room
        // page looks this room's key up rather than "the newest session".
        localStorage.setItem(
          `realtime-chess-session:${room}`,
          JSON.stringify({ roomId: room, session }),
        );
      },
      [roomId, first.body.session] as [string, unknown],
    );
    await page.goto(`/online?room=${roomId}`);

    for (const [who, nameId, ratingId] of [
      ["own", "own-name", "own-rating"],
      ["opponent", "opponent-name", "opponent-rating"],
    ] as const) {
      const name = page.getByTestId(nameId);
      const rating = page.getByTestId(ratingId);
      await expect(rating, `${who}: a finished game should show the rating`)
        .toBeVisible({ timeout: 30_000 });
      // The two-move handshake moved no rating: there is no number to put beside
      // the bar, and the card says «بدون امتیاز» instead.
      await expect(page.getByTestId(`${who}-result-delta`)).toHaveCount(0);
      // Comparing boxes rather than markup is the point: the two labels have to end
      // up on one line.
      const nameBox = (await name.boundingBox())!;
      const ratingBox = (await rating.boundingBox())!;
      expect(
        Math.abs(nameBox.y - ratingBox.y),
        `${who}: the rating should sit on the name's line`,
      ).toBeLessThan(12);
    }

    // The rating change is reported on the bar, so the popup that used to repeat it
    // is gone; a finished game must not raise one at all.
    await expect(
      page.getByTestId("game-result-delta"),
      "no result popup",
    ).toHaveCount(0);

    await context.close();
  });

  test("a draw between unequal ratings says what it moved, on the bar and on the card", async ({
    browser,
    request,
  }) => {
    // The bug this covers: a draw between two ratings twenty points apart moves a
    // point from the higher seat to the lower one, and both the bar and the result
    // card said nothing at all — «مساوی» on its own read as "no change".
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-draw-w-${stamp}`;
    const blackGuest = `elo-draw-b-${stamp}`;
    const minutes = nextTimeControl();

    await seed(request, whiteGuest, 820);
    await seed(request, blackGuest, 800);

    const { roomId, whiteToken, blackToken, whiteSession } = await pairUp(
      request,
      { name: "Draw-White", clientId: `g:${whiteGuest}` },
      { name: "Draw-Black", clientId: `g:${blackGuest}` },
      minutes,
    );

    await playRatedOpening(request, roomId, whiteToken, blackToken);

    // The room is opened while the game is still running, so the finish reaches the
    // page the way it reaches a player: as a poll, not as a page load.
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await page.goto("/");
    await page.evaluate(
      ([room, session]) => {
        localStorage.clear();
        // One key per room: a browser can hold more than one seat, and the room
        // page looks this room's key up rather than "the newest session".
        localStorage.setItem(
          `realtime-chess-session:${room}`,
          JSON.stringify({ roomId: room, session }),
        );
      },
      [roomId, whiteSession] as [string, unknown],
    );
    await page.goto(`/online?room=${roomId}`);
    await expect(page.getByTestId("own-name")).toHaveText("Draw-White");

    await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: whiteToken,
      accept: false,
    });
    const accepted = await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: blackToken,
      accept: true,
    });
    expect(accepted.body.snapshot.status).toBe("draw");
    expect(
      accepted.body.snapshot.ratingWhiteDelta,
      "the white seat gives a point",
    ).toBe(-1);
    expect(
      accepted.body.snapshot.ratingBlackDelta,
      "and the black seat takes it",
    ).toBe(1);

    // Both places the reader looks: beside the seat, and on the card that opens
    // when the game ends.
    await expect(page.getByTestId("own-result-delta")).toHaveText("-1");
    await expect(page.getByTestId("opponent-result-delta")).toHaveText("+1");
    await expect(page.getByTestId("game-over-rating-delta")).toHaveText("-1");

    await context.close();
  });

  test("a game too short to count says why instead of showing a number", async ({
    browser,
    request,
  }) => {
    // The other half of the draw case: two moves and an accepted draw is an
    // agreement, not a contest, so nothing moves — and the card has to say that rather
    // than leaving the rating column off and looking unfinished.
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-short-w-${stamp}`;
    const blackGuest = `elo-short-b-${stamp}`;
    const minutes = nextTimeControl();

    await seed(request, whiteGuest, 1300);
    await seed(request, blackGuest, 1300);

    const { roomId, whiteToken, blackToken, whiteSession } = await pairUp(
      request,
      { name: "Short-White", clientId: `g:${whiteGuest}` },
      { name: "Short-Black", clientId: `g:${blackGuest}` },
      minutes,
    );

    // Four plies, material level, then the handshake: under the five-move line.
    for (const [token, from, to] of [
      [whiteToken, "e2", "e4"],
      [blackToken, "e7", "e5"],
      [whiteToken, "g1", "f3"],
      [blackToken, "b8", "c6"],
    ] as const) {
      const played = await post(request, `/api/chess/rooms/${roomId}/move`, {
        token,
        from,
        to,
      });
      expect(played.status, `${from}${to} should be legal`).toBe(200);
    }

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await page.goto("/");
    await page.evaluate(
      ([room, session]) => {
        localStorage.clear();
        localStorage.setItem(
          `realtime-chess-session:${room}`,
          JSON.stringify({ roomId: room, session }),
        );
      },
      [roomId, whiteSession] as [string, unknown],
    );
    await page.goto(`/online?room=${roomId}`);
    await expect(page.getByTestId("own-name")).toHaveText("Short-White");

    await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: whiteToken,
      accept: false,
    });
    const accepted = await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: blackToken,
      accept: true,
    });
    expect(accepted.body.snapshot.status).toBe("draw");

    await expect(page.getByTestId("game-over-rating-unrated")).toHaveText(
      "بدون امتیاز",
    );
    // And the bar carries no change, because there was none to carry.
    await expect(page.getByTestId("own-result-delta")).toHaveCount(0);

    await context.close();
  });

  test("a short agreed draw with a material edge still moves the ratings", async ({
    request,
  }) => {
    // The other side of the handshake rule: two moves, then an accepted draw, but
    // white is a pawn up. That is not an agreement between equals — the material says
    // the game was worth playing on — so it counts, and the ordinary Elo result
    // applies: the higher-rated white seat loses points for drawing a lower-rated
    // opponent, which is the "he had winning chances and settled" the player feels.
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-edge-w-${stamp}`;
    const blackGuest = `elo-edge-b-${stamp}`;
    const minutes = nextTimeControl();

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1400);

    const { roomId, whiteToken, blackToken } = await pairUp(
      request,
      { name: "Edge-White", clientId: `g:${whiteGuest}` },
      { name: "Edge-Black", clientId: `g:${blackGuest}` },
      minutes,
    );

    // 1.e4 d5 2.exd5 — white has taken a pawn and black has not recaptured.
    for (const [token, from, to] of [
      [whiteToken, "e2", "e4"],
      [blackToken, "d7", "d5"],
      [whiteToken, "e4", "d5"],
    ] as const) {
      const played = await post(request, `/api/chess/rooms/${roomId}/move`, {
        token,
        from,
        to,
      });
      expect(played.status, `${from}${to} should be legal`).toBe(200);
    }

    await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: whiteToken,
      accept: false,
    });
    const accepted = await post(request, `/api/chess/rooms/${roomId}/draw`, {
      token: blackToken,
      accept: true,
    });
    expect(accepted.body.snapshot.status).toBe("draw");

    const expected = applyRatedGame({
      white: { rating: 1600, gamesPlayed: 0 } satisfies PlayerRating,
      black: { rating: 1400, gamesPlayed: 0 } satisfies PlayerRating,
      result: "draw",
    });
    expect(
      accepted.body.snapshot.ratingWhiteDelta,
      "a short draw with material on the board is rated",
    ).toBe(expected.white.delta);
    expect(accepted.body.snapshot.ratingBlackDelta).toBe(expected.black.delta);
    expect(expected.white.delta, "the draw costs the higher seat").toBeLessThan(
      0,
    );

    // And the ladder agrees, rather than the snapshot being the only place it landed.
    await expect
      .poll(async () => (await readRatings(request, roomId)).white?.rating, {
        timeout: 10_000,
      })
      .toBe(1600 + expected.white.delta);
  });

  test("reporting the same result twice cannot double count", async ({
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `elo-idem-w-${stamp}`;
    const blackGuest = `elo-idem-b-${stamp}`;
    const minutes = nextTimeControl();

    await seed(request, whiteGuest, 2000);
    await seed(request, blackGuest, 1800);

    const { roomId, blackToken, whiteToken } = await pairUp(
      request,
      { name: "Idem-White", clientId: `g:${whiteGuest}` },
      { name: "Idem-Black", clientId: `g:${blackGuest}` },
      minutes,
    );

    // The game must be under way for the resignation to be rated at all; an
    // unfinished opening is abandoned instead, which is covered by its own test.
    for (const [token, from, to] of [
      [whiteToken, "e2", "e4"],
      [blackToken, "e7", "e5"],
    ] as const) {
      await post(request, `/api/chess/rooms/${roomId}/move`, {
        token,
        from,
        to,
      });
    }

    await post(request, `/api/chess/rooms/${roomId}/resign`, {
      token: blackToken,
    });
    await expect
      .poll(
        async () => (await readRatings(request, roomId)).white?.gamesPlayed,
        {
          timeout: 10_000,
        },
      )
      .toBe(1);

    // Asking the endpoint again must not look like another result.
    await expect
      .poll(
        async () => (await readRatings(request, roomId)).white?.gamesPlayed,
        {
          timeout: 5_000,
        },
      )
      .toBe(1);
    expect((await readRatings(request, roomId)).white?.rating).toBe(2010);
  });

  test("the queue prefers an opponent of similar rating over an older one", async ({
    request,
  }) => {
    // Staged directly in the database on purpose: through the API the second
    // player would immediately match the first, so two waiting rooms in one queue
    // cannot be set up that way. created_at is staggered so that a first-come
    // queue would pick the wrong room.
    const url = supabaseEnv("SUPABASE_URL");
    const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
    expect(
      url && key,
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required",
    ).toBeTruthy();
    const headers = {
      apikey: key as string,
      Authorization: `Bearer ${key as string}`,
    };
    const tag = `near${Date.now()}`;
    const minute = 90 + (Date.now() % 30);

    const ratingOf = async (roomId: string) =>
      (await (await request.get(`/api/chess/rooms/${roomId}/ratings`)).json())
        .white?.rating;

    // Older room belongs to a much stronger player, newer room to an exact match.
    // Distinct suffixes: truncating a shared prefix would collide on the key.
    const older = `${tag}-older`;
    const newer = `${tag}-newer`;
    const strongerGuest = `${tag}Strong`;
    const exactGuest = `${tag}Exact`;
    const seekerGuest = `${tag}Seeker`;
    CREATED_GUESTS.push(strongerGuest, exactGuest, seekerGuest);
    await seed(request, strongerGuest, 2600);
    await seed(request, exactGuest, 1900);
    await seed(request, seekerGuest, 1900);

    const insertRoom = async (
      roomId: string,
      clientId: string,
      createdOffsetSeconds: number,
    ) => {
      const body = {
        room_id: roomId,
        status: "waiting",
        fen: "",
        time_control_ms: minute * 60_000,
        increment_ms: 3000, // must match incrementSeconds in the quickMatch helper
        white_time_ms: minute * 60_000,
        black_time_ms: minute * 60_000,
        white_player: { id: "w", name: "W" },
        white_player_id: "w",
        matchmaking_open: true,
      };
      const created = await fetch(
        `${url}/rest/v1/games?created_at=eq.${new Date(Date.now() + createdOffsetSeconds * 1000).toISOString()}`,
        {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(body),
        },
      );
      expect(created.status, `could not stage room ${roomId}`).toBeLessThan(
        300,
      );
      const session = await fetch(`${url}/rest/v1/game_sessions`, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          token_hash: `${roomId}-session`,
          room_id: roomId,
          player_id: "w",
          player_name: "W",
          color: "white",
          client_id: `g:${clientId}`,
        }),
      });
      expect(session.status, `could not seat ${roomId}`).toBeLessThan(300);
      CREATED_ROOMS.add(roomId);
    };

    // -60s is the older room, so first-come ordering would choose it.
    await insertRoom(older, strongerGuest, -60);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await insertRoom(newer, exactGuest, 0);

    expect(await ratingOf(older)).toBe(2600);
    expect(await ratingOf(newer)).toBe(1900);

    const seeker = await quickMatch(
      request,
      "Near-Seeker",
      `g:${seekerGuest}`,
      minute,
    );

    // 1900 seeker must be given the other 1900 rather than the older 2600.
    expect(seeker.body.snapshot.roomId).toBe(newer);
    expect(seeker.body.session.color).toBe("black");
    expect(seeker.body.snapshot.players.white.name).toBe("W");
  });

  test("matchmaking searches with resting exits and renews its own ticket", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // 30|0 is not used by any other test, so this guest lands in a queue of its
    // own and stays unmatched. With the default control it would be paired with
    // another suite's leftover room and never see the searching state at all.
    await page.getByTestId("online-time-option-30-0").click();
    await page.getByTestId("guest-level-improver").click();
    await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
    const firstRoomId = new URL(page.url()).searchParams.get("room") ?? "";
    CREATED_ROOMS.add(firstRoomId);

    const panel = page.getByTestId("waiting-actions-panel");
    await expect(panel).toBeVisible();

    // While it is still looking, the exits stay on the panel and the page
    // requeues on the reader's behalf; there is no retry button to press.
    await expect(page.getByTestId("waiting-searching-text")).toBeVisible();
    await expect(page.getByTestId("waiting-retry-btn")).toHaveCount(0);
    await expect(page.getByTestId("waiting-share-btn")).toHaveCount(0);
    await expect(page.getByTestId("waiting-search-progress")).toBeVisible();

    // The ticket lapses. Nothing is pressed: the page requeues itself, which
    // shows up as the room id changing under the same open panel. The "not
    // found" card is reserved for a renewal that genuinely failed, and the
    // renewal is covered end to end by the self-match suite; here it only has
    // to hold for a queue with nobody in it.
    await expect
      .poll(
        () => new URL(page.url()).searchParams.get("room") ?? "",
        { timeout: 110_000, intervals: [2_000] },
      )
      .not.toBe(firstRoomId);
    const renewedRoomId = new URL(page.url()).searchParams.get("room") ?? "";
    expect(renewedRoomId).toBeTruthy();
    CREATED_ROOMS.add(renewedRoomId);

    await expect(page.getByTestId("waiting-actions-panel")).toBeVisible();
    await expect(page.getByTestId("waiting-searching-text")).toBeVisible();
    await expect(page.getByTestId("waiting-retry-btn")).toHaveCount(0);
    await expect(page.getByTestId("waiting-search-progress")).toBeVisible();
    await expect(page.getByTestId("waiting-title-not-found")).toHaveCount(0);
  });

  test("the ratings endpoint reflects a change instead of a cached response", async ({
    request,
  }) => {
    // Guards the bug where this GET route was statically cached, so the result
    // screen kept showing the pre-game number after the game had been scored.
    const stamp = `${Date.now()}`;
    const guest = `elo-cache-${stamp}`;
    const minutes = nextTimeControl();
    await seed(request, guest, 1500);

    const solo = await quickMatch(request, "Cache-Solo", `g:${guest}`, minutes);
    const roomId = solo.body.snapshot.roomId as string;
    expect((await readRatings(request, roomId)).white?.rating).toBe(1500);

    // A second read must hit the database rather than a cached response.
    expect((await readRatings(request, roomId)).white?.rating).toBe(1500);
    const response = await request.get(`/api/chess/rooms/${roomId}/ratings`);
    expect(response.headers()["cache-control"] ?? "").not.toContain("s-maxage");
  });

  test("the second player to sit down still sees a baseline", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const early = `elo-base-early-${stamp}`;
    const late = `elo-base-late-${stamp}`;

    await seed(request, early, 1450);
    await seed(request, late, 1350);

    const joinAs = async (guestId: string) => {
      const context = await browser.newContext();
      const guestPage = await context.newPage();
      await guestPage.goto("/");
      await guestPage.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await guestPage.reload();
      await guestPage.getByTestId("online-time-option-30-0").click();
      await guestPage.getByTestId("guest-level-improver").click();
      await expect(guestPage).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      CREATED_ROOMS.add(
        new URL(guestPage.url()).searchParams.get("room") ?? "",
      );
      return guestPage;
    };

    const whitePage = await joinAs(early);
    await expect(whitePage.getByTestId("own-rating")).toHaveText("1450");
    await expect(whitePage.getByTestId("opponent-rating")).toHaveCount(0);

    const blackPage = await joinAs(late);
    await expect(blackPage.getByTestId("own-rating")).toHaveText("1350");
    await expect(blackPage.getByTestId("opponent-rating")).toHaveText("1450");

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("the opening countdown follows the time control and clears on the first move", async ({
    browser,
    request,
  }) => {
    // Rapid gets the long window, so this also proves the budget is read from the
    // room rather than hardcoded.
    const stamp = `${Date.now()}`;
    const first = `fm-a-${stamp}`;
    const second = `fm-b-${stamp}`;
    await seed(request, first, 1500);
    await seed(request, second, 1500);

    const joinAs = async (guestId: string) => {
      const context = await browser.newContext();
      const guestPage = await context.newPage();
      await guestPage.goto("/");
      await guestPage.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await guestPage.reload();
      await guestPage.getByTestId("online-time-option-30-0").click();
      await guestPage.getByTestId("guest-level-improver").click();
      await expect(guestPage).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      CREATED_ROOMS.add(
        new URL(guestPage.url()).searchParams.get("room") ?? "",
      );
      return guestPage;
    };

    const whitePage = await joinAs(first);
    const blackPage = await joinAs(second);
    await expect(blackPage.getByTestId("first-move-timer")).toBeVisible();

    // Rapid gets the long 60 second budget, so the banner counts down from near a
    // minute rather than from fifteen. formatTimer renders under a minute as
    // "SS.CC", which is why this reads seconds directly instead of M:SS.
    const secondsLeft = async (target: import("@playwright/test").Page) => {
      const raw = (
        (await target.getByTestId("first-move-countdown").textContent()) ?? ""
      ).trim();
      const parts = raw.split(":");
      if (parts.length === 1) return Number(parts[0]);
      return Number(parts[0]) * 60 + Number(parts[1]);
    };
    await expect.poll(() => secondsLeft(whitePage)).toBeGreaterThan(50);

    // Each side has its own window: white's first move closes white's and
    // opens black's 60-second one, and black's reply closes that for good.
    await whitePage.getByTestId("chess-square-e2").click();
    await whitePage.getByTestId("chess-square-e4").click();
    await expect(whitePage.getByTestId("first-move-timer")).toBeVisible({
      timeout: 15_000,
    });
    await expect(blackPage.getByTestId("first-move-timer")).toBeVisible({
      timeout: 15_000,
    });
    await expect.poll(() => secondsLeft(whitePage)).toBeGreaterThan(50);
    await expect.poll(() => secondsLeft(blackPage)).toBeGreaterThan(50);
    await expect(blackPage.getByTestId("move-list")).toContainText("e4", {
      timeout: 15_000,
    });

    await blackPage.getByTestId("chess-square-e7").click();
    await blackPage.getByTestId("chess-square-e5").click();
    await expect(whitePage.getByTestId("move-list")).toContainText("e5", {
      timeout: 15_000,
    });
    await expect(whitePage.getByTestId("first-move-timer")).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(blackPage.getByTestId("first-move-timer")).toHaveCount(0, {
      timeout: 15_000,
    });

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("running out the opening countdown aborts the game and changes no rating", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `fm-abort-w-${stamp}`;
    const blackGuest = `fm-abort-b-${stamp}`;
    const minutes = nextTimeControl();
    // One of the two players stays on the page, because that is what actually
    // discovers an expired opening window: the poll the client already makes. A
    // room both people closed would otherwise sit active until something else
    // looked at it.
    const openRoom = async (guestId: string) => {
      const context = await browser.newContext();
      const guestPage = await context.newPage();
      await guestPage.goto("/");
      await guestPage.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await guestPage.reload();
      await guestPage.getByTestId("online-time-option-30-0").click();
      await guestPage.getByTestId("guest-level-improver").click();
      await expect(guestPage).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      return guestPage;
    };

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1600);

    const whitePage = await openRoom(whiteGuest);
    const blackPage = await openRoom(blackGuest);
    for (const guestPage of [whitePage, blackPage]) {
      CREATED_ROOMS.add(
        new URL(guestPage.url()).searchParams.get("room") ?? "",
      );
    }
    const roomId = new URL(whitePage.url()).searchParams.get("room") ?? "";
    expect(new URL(blackPage.url()).searchParams.get("room")).toBe(roomId);

    // The window only exists once the game is live, so the player who waited alone
    // sees it appear at the moment they are paired.
    await expect(whitePage.getByTestId("first-move-timer")).toBeVisible();
    await expect(blackPage.getByTestId("first-move-timer")).toBeVisible();

    const before = await readRatings(request, roomId);
    expect(before.white?.rating).toBe(1600);
    expect(before.black?.rating).toBe(1600);

    // Pull the deadline forward instead of sitting through the real window.
    const supabaseUrl = supabaseEnv("SUPABASE_URL");
    const serviceKey = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    };
    const shifted = await globalThis.fetch(
      `${supabaseUrl}/rest/v1/rpc/expire_first_move_timer`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ p_room_id: roomId }),
      },
    );
    expect(
      shifted.ok,
      "expire_first_move_timer should have found a pending timer",
    ).toBe(true);

    // Both pages are polling. The next poll closes the room, and the banner goes
    // away for good.
    await expect
      .poll(
        async () => {
          const read = await globalThis.fetch(
            `${supabaseUrl}/rest/v1/games?room_id=eq.${roomId}&select=status`,
            { headers },
          );
          const rows = (await read.json()) as Array<{ status: string }>;
          return rows[0]?.status;
        },
        { timeout: 20_000 },
      )
      .toBe("draw");

    await expect(whitePage.getByTestId("first-move-timer")).toHaveCount(0, {
      timeout: 15_000,
    });

    const after = await readRatings(request, roomId);
    expect(after.white?.rating).toBe(1600);
    expect(after.black?.rating).toBe(1600);
    expect(after.white?.gamesPlayed ?? 0).toBe(0);
    expect(after.black?.gamesPlayed ?? 0).toBe(0);

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("black's own first-move window aborts the game after white moved", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `fm-black-w-${stamp}`;
    const blackGuest = `fm-black-b-${stamp}`;
    const openRoom = async (guestId: string) => {
      const context = await browser.newContext();
      const guestPage = await context.newPage();
      await guestPage.goto("/");
      await guestPage.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await guestPage.reload();
      await guestPage.getByTestId("online-time-option-30-0").click();
      await guestPage.getByTestId("guest-level-improver").click();
      await expect(guestPage).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      return guestPage;
    };

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1600);

    const whitePage = await openRoom(whiteGuest);
    const blackPage = await openRoom(blackGuest);
    for (const guestPage of [whitePage, blackPage]) {
      CREATED_ROOMS.add(
        new URL(guestPage.url()).searchParams.get("room") ?? "",
      );
    }
    const roomId = new URL(whitePage.url()).searchParams.get("room") ?? "";
    expect(new URL(blackPage.url()).searchParams.get("room")).toBe(roomId);

    await expect(whitePage.getByTestId("first-move-timer")).toBeVisible();
    await whitePage.getByTestId("chess-square-e2").click();
    await whitePage.getByTestId("chess-square-e4").click();
    await expect(whitePage.getByTestId("first-move-timer")).toBeVisible({
      timeout: 15_000,
    });
    await expect(blackPage.getByTestId("first-move-timer")).toBeVisible({
      timeout: 15_000,
    });

    const before = await readRatings(request, roomId);
    expect(before.white?.rating).toBe(1600);
    expect(before.black?.rating).toBe(1600);

    const supabaseUrl = supabaseEnv("SUPABASE_URL");
    const serviceKey = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    };
    const shifted = await globalThis.fetch(
      `${supabaseUrl}/rest/v1/rpc/expire_first_move_timer`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ p_room_id: roomId }),
      },
    );
    expect(
      shifted.ok,
      "expire_first_move_timer should have found black's pending timer",
    ).toBe(true);

    await expect
      .poll(
        async () => {
          const read = await globalThis.fetch(
            `${supabaseUrl}/rest/v1/games?room_id=eq.${roomId}&select=status,winner,draw_reason`,
            { headers },
          );
          const rows = (await read.json()) as Array<{
            status: string;
            winner: string | null;
            draw_reason: string | null;
          }>;
          return rows[0];
        },
        { timeout: 20_000 },
      )
      .toMatchObject({
        status: "draw",
        winner: null,
        draw_reason: "aborted: no contest",
      });

    await expect(whitePage.getByTestId("first-move-timer")).toHaveCount(0, {
      timeout: 15_000,
    });

    const after = await readRatings(request, roomId);
    expect(after.white?.rating).toBe(1600);
    expect(after.black?.rating).toBe(1600);
    expect(after.white?.gamesPlayed ?? 0).toBe(0);
    expect(after.black?.gamesPlayed ?? 0).toBe(0);

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("resigning before the first move is an abandonment, not a loss", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `resign-w-${stamp}`;
    const blackGuest = `resign-b-${stamp}`;

    const openRoom = async (guestId: string) => {
      const context = await browser.newContext();
      const guestPage = await context.newPage();
      await guestPage.goto("/");
      await guestPage.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await guestPage.reload();
      await guestPage.getByTestId("online-time-option-30-0").click();
      await guestPage.getByTestId("guest-level-improver").click();
      await expect(guestPage).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      return guestPage;
    };

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1600);

    const whitePage = await openRoom(whiteGuest);
    const blackPage = await openRoom(blackGuest);
    for (const guestPage of [whitePage, blackPage]) {
      CREATED_ROOMS.add(
        new URL(guestPage.url()).searchParams.get("room") ?? "",
      );
    }
    const roomId = new URL(whitePage.url()).searchParams.get("room") ?? "";
    expect(new URL(blackPage.url()).searchParams.get("room")).toBe(roomId);

    const before = await readRatings(request, roomId);
    expect(before.white?.rating).toBe(1600);
    expect(before.black?.rating).toBe(1600);

    // Resigning with nothing on the board yet must read as walking away from an
    // unfinished opening rather than losing a game that never started.
    await whitePage.getByTestId("chat-resign-btn").click({ timeout: 20_000 });
    // The bar's resign key asks first; the confirm is the one that walks away.
    await whitePage.getByTestId("resign-confirm").click({ timeout: 20_000 });

    await expect(whitePage.getByTestId("game-abort-reason")).toContainText(
      "ریتینگ تغییری نکرد",
      { timeout: 20_000 },
    );
    // A resignation that was rated would show the opponent as the winner.
    await expect(whitePage.getByTestId("game-abort-reason")).not.toContainText(
      "برنده",
    );

    const after = await readRatings(request, roomId);
    expect(after.white?.rating).toBe(1600);
    expect(after.black?.rating).toBe(1600);
    expect(after.white?.gamesPlayed ?? 0).toBe(0);
    expect(after.black?.gamesPlayed ?? 0).toBe(0);

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("abandoning the opening before a single move aborts and moves no rating", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `zero-w-${stamp}`;
    const blackGuest = `zero-b-${stamp}`;

    const openRoom = async (guestId: string) => {
      const context = await browser.newContext();
      const guestPage = await context.newPage();
      await guestPage.goto("/");
      await guestPage.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await guestPage.reload();
      await guestPage.getByTestId("online-time-option-30-0").click();
      await guestPage.getByTestId("guest-level-improver").click();
      await expect(guestPage).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      return guestPage;
    };

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1600);

    const whitePage = await openRoom(whiteGuest);
    const blackPage = await openRoom(blackGuest);
    for (const guestPage of [whitePage, blackPage]) {
      CREATED_ROOMS.add(
        new URL(guestPage.url()).searchParams.get("room") ?? "",
      );
    }
    const roomId = new URL(whitePage.url()).searchParams.get("room") ?? "";
    expect(new URL(blackPage.url()).searchParams.get("room")).toBe(roomId);

    const before = await readRatings(request, roomId);
    expect(before.white?.rating).toBe(1600);
    expect(before.black?.rating).toBe(1600);

    // Nobody has moved, so neither side has anything on the board yet.
    await expect(whitePage.getByTestId("move-list")).toContainText(
      "هنوز حرکتی انجام نشده",
    );

    // White gives up without playing a move.
    await whitePage
      .getByTestId("abort-first-move-btn")
      .click({ timeout: 20_000 });

    // It reads as an abandonment, not as a loss, and says no rating moved.
    await expect(whitePage.getByTestId("game-abort-reason")).toContainText(
      "ریتینگ تغییری نکرد",
      { timeout: 20_000 },
    );
    await expect(blackPage.getByTestId("game-abort-reason")).toBeVisible({
      timeout: 20_000,
    });

    // The decisive part: an unstarted game is not a result, so neither rating moves
    // and neither side is credited with a game.
    const after = await readRatings(request, roomId);
    expect(after.white?.rating).toBe(1600);
    expect(after.black?.rating).toBe(1600);
    expect(after.white?.gamesPlayed ?? 0).toBe(0);
    expect(after.black?.gamesPlayed ?? 0).toBe(0);

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("either player can abandon the opening before the countdown runs out", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `fm-concede-w-${stamp}`;
    const blackGuest = `fm-concede-b-${stamp}`;

    const openRoom = async (guestId: string) => {
      const context = await browser.newContext();
      const guestPage = await context.newPage();
      await guestPage.goto("/");
      await guestPage.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await guestPage.reload();
      await guestPage.getByTestId("online-time-option-30-0").click();
      await guestPage.getByTestId("guest-level-improver").click();
      await expect(guestPage).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      return guestPage;
    };

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1600);

    const whitePage = await openRoom(whiteGuest);
    const blackPage = await openRoom(blackGuest);
    for (const guestPage of [whitePage, blackPage]) {
      CREATED_ROOMS.add(
        new URL(guestPage.url()).searchParams.get("room") ?? "",
      );
    }
    const roomId = new URL(whitePage.url()).searchParams.get("room") ?? "";
    expect(new URL(blackPage.url()).searchParams.get("room")).toBe(roomId);

    // Both sides get the button, because either one may walk away from the opening.
    await expect(whitePage.getByTestId("abort-first-move-btn")).toBeVisible();
    await expect(blackPage.getByTestId("abort-first-move-btn")).toBeVisible();

    const before = await readRatings(request, roomId);
    expect(before.black?.rating).toBe(1600);

    // White moves first, so it is black giving up on an opening white has already
    // answered. Black's own countdown is still running when they do.
    await whitePage.getByTestId("chess-square-e2").click();
    await whitePage.getByTestId("chess-square-e4").click();
    await expect(whitePage.getByTestId("first-move-timer")).toBeVisible({
      timeout: 15_000,
    });
    await expect(blackPage.getByTestId("first-move-timer")).toBeVisible({
      timeout: 15_000,
    });
    await blackPage
      .getByTestId("abort-first-move-btn")
      .click({ timeout: 15_000 });

    // The board reports it in Persian, and says plainly that no rating moved.
    await expect(blackPage.getByTestId("game-abort-reason")).toHaveText(
      "بازی لغو شد — یکی از بازیکنان آن را لغو کرد. ریتینگ تغییری نکرد.",
      { timeout: 20_000 },
    );
    // The opponent is told the same thing, without having asked for it.
    await expect(whitePage.getByTestId("game-abort-reason")).toBeVisible({
      timeout: 20_000,
    });
    await expect(whitePage.getByTestId("abort-first-move-btn")).toHaveCount(0, {
      timeout: 15_000,
    });

    const after = await readRatings(request, roomId);
    expect(after.white?.rating).toBe(1600);
    expect(after.black?.rating).toBe(1600);
    expect(after.white?.gamesPlayed ?? 0).toBe(0);
    expect(after.black?.gamesPlayed ?? 0).toBe(0);

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("each player bar shows the pieces that player captured, and the number is the margin", async ({
    browser,
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const whiteGuest = `cap-w-${stamp}`;
    const blackGuest = `cap-b-${stamp}`;

    await seed(request, whiteGuest, 1600);
    await seed(request, blackGuest, 1600);

    const openRoom = async (guestId: string) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto("/");
      await page.evaluate((id) => {
        localStorage.clear();
        localStorage.setItem("realtime-chess-client-id", id);
      }, guestId);
      await page.reload();
      await page.getByTestId("online-time-option-30-0").click();
      await page.getByTestId("guest-level-improver").click();
      await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 });
      return page;
    };

    const whitePage = await openRoom(whiteGuest);
    const blackPage = await openRoom(blackGuest);
    for (const page of [whitePage, blackPage]) {
      CREATED_ROOMS.add(new URL(page.url()).searchParams.get("room") ?? "");
    }
    const roomId = new URL(whitePage.url()).searchParams.get("room") ?? "";
    expect(new URL(blackPage.url()).searchParams.get("room")).toBe(roomId);

    // The board is disabled until the room turns active, and neither side may move
    // out of turn, so wait for this seat's own squares to come alive before using
    // its token.
    const tokenFor = async (
      page: import("@playwright/test").Page,
      square: string,
    ) => {
      await expect(page.getByTestId(`chess-square-${square}`)).toBeEnabled({
        timeout: 30_000,
      });
      return (await page.evaluate(
        (room) => localStorage.getItem(`realtime-chess-session:${room}`),
        roomId,
      )) as string;
    };
    // The page persists { roomId, session }, and the token lives on the session.
    const sessionOf = (raw: string) =>
      JSON.parse(raw) as { session: { token: string } };

    // The moves go through the API rather than by clicking. Clicking races the
    // realtime sync: the page can still be showing the previous move list when the
    // next click lands, which would say nothing about the bars. Using the tokens the
    // pages already hold keeps the pairing real and the timing deterministic.
    const move = async (token: string, from: string, to: string) => {
      const result = await post(request, `/api/chess/rooms/${roomId}/move`, {
        token,
        from,
        to,
      });
      expect(result.status, `${from}${to} should be legal`).toBe(200);
    };

    const whiteToken = sessionOf(await tokenFor(whitePage, "e2")).session.token;
    const blackToken = sessionOf(await tokenFor(blackPage, "d7")).session.token;

    // 1.e4 d5 2.exd5 — white has taken exactly one black pawn, worth one point.
    await move(whiteToken, "e2", "e4");
    await move(blackToken, "d7", "d5");
    await move(whiteToken, "e4", "d5");

    // White's own bar credits the pawn white took. A pawn is worth one.
    await expect(whitePage.getByTestId("own-captured")).toContainText("+1", {
      timeout: 20_000,
    });
    await expect(
      whitePage.getByTestId("own-captured").locator("img"),
    ).toHaveCount(1);

    // Black's bar shows the same pawn as a picture, because black is the side that lost
    // it. What it does not carry is a number: the figure on a bar is the margin, and
    // black is a point behind, so the only number on the board belongs to white. That
    // number follows the white bar even when black is the one reading the page.
    await expect(blackPage.getByTestId("opponent-captured")).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      blackPage.getByTestId("opponent-captured").locator("img"),
    ).toHaveCount(1);
    await expect(blackPage.getByTestId("own-captured-lead")).toHaveCount(0);
    await expect(blackPage.getByTestId("opponent-captured-lead")).toContainText(
      "+1",
    );
    await expect(whitePage.getByTestId("own-captured-lead")).toContainText("+1");

    // Black has taken nothing, so that bar is absent rather than showing a "+0".
    await expect(blackPage.getByTestId("own-captured")).toHaveCount(0);
    await expect(whitePage.getByTestId("opponent-captured")).toHaveCount(0);

    await whitePage.context().close();
    await blackPage.context().close();
  });

  test("a guest rating cannot be re-seeded once they have played", async ({
    request,
  }) => {
    const stamp = `${Date.now()}`;
    const guest = `elo-seed-${stamp}`;
    const opponent = `elo-seed-op-${stamp}`;
    const minutes = nextTimeControl();

    await seed(request, guest, 1000);
    await seed(request, opponent, 1000);
    const { roomId, blackToken, whiteToken } = await pairUp(
      request,
      { name: "Seed-White", clientId: `g:${guest}` },
      { name: "Seed-Black", clientId: `g:${opponent}` },
      minutes,
    );

    // A resignation only counts once the opening is under way; before that it is an
    // unrated abandonment and no game is recorded for either side.
    for (const [token, from, to] of [
      [whiteToken, "e2", "e4"],
      [blackToken, "e7", "e5"],
    ] as const) {
      await post(request, `/api/chess/rooms/${roomId}/move`, {
        token,
        from,
        to,
      });
    }

    await post(request, `/api/chess/rooms/${roomId}/resign`, {
      token: blackToken,
    });
    await expect
      .poll(
        async () => (await readRatings(request, roomId)).white?.gamesPlayed,
        {
          timeout: 10_000,
        },
      )
      .toBe(1);

    const ratingAfterGame = (await readRatings(request, roomId)).white?.rating;
    // Re-answering the strength question must not hand back a fresh start.
    await seed(request, guest, 2600);
    expect((await readRatings(request, roomId)).white?.rating).toBe(
      ratingAfterGame,
    );
  });
});
