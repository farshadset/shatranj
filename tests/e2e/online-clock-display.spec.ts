import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

import { requireDataApi } from "./data-api-guard";

test.beforeAll(requireDataApi);

/**
 * The clock the room paints against the verdict the server hands down.
 *
 * A 5-minute game ran out with the loser still looking at seconds on the bar. The
 * result itself was right — the database says so — but the bar is painted from the
 * server's absolute anchor minus the browser's own Date.now(), so any browser whose
 * clock sits a few seconds off the server's shows seconds that do not exist. The
 * flag falls, the card says so, and the number beside it never reached zero.
 *
 * These tests run a real game to its flag on the local stack and read the bar the
 * way a player reads it: continuously, until the result card appears. A truthful
 * bar must have reached near zero — and stay there — before the card says the seat
 * lost on time; a bar fed by a skewed clock cannot.
 *
 * Every room created here is removed afterwards.
 */

const CREATED_ROOMS = new Set<string>();
/** How far behind the server the test browser's clock is held. */
const SKEW_MS = 8_000;
/**
 * The clock the seat is handed when the patch lands, and everything the page has
 * to get done before its first poll.
 *
 * Four seconds was the first value and it lost races: a dev server that has
 * never served the room pages compiles them for longer than the clock runs, so
 * the flag fell while the page was still loading and the card was up before the
 * sampler had read the bar once. The routes are now warmed on a throwaway room
 * first, and the budget is wide enough that a slow load cannot eat it.
 */
const CLOCK_BUDGET_MS = 8_000;
/** Generous ceiling on what an honest bar may show once the patch has landed. */
const HONEST_CEILING_S = CLOCK_BUDGET_MS / 1000 + 1.5;
/**
 * The bar must have actually reached zero before the card may say the seat lost
 * on time.
 *
 * Not "near zero" — a bar that freezes a little above it is exactly the lie under
 * test: a browser running behind the server clamps the elapsed time it subtracts
 * at zero, so the number holds still at whatever the last snapshot stored and the
 * card lands while the bar is still showing time that is already gone.
 */
const TRUTH_FLOOR_S = 0.35;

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

const cleanupRooms = async () => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key || CREATED_ROOMS.size === 0) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(",")})`;
  for (const table of ["game_moves", "game_chat", "game_sessions", "games"]) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: "DELETE", headers });
  }
  CREATED_ROOMS.clear();
};

test.afterEach(cleanupRooms);

const post = async (request: APIRequestContext, path: string, data: unknown) => {
  const response = await request.post(path, { data });
  return { status: response.status(), body: await response.json() };
};

/** A fresh 5-minute, no-increment ladder room held by one guest. */
const quickMatch = async (
  request: APIRequestContext,
  name: string,
  clientId: string,
) => {
  const result = await post(request, "/api/chess/rooms", {
    name,
    timeControlMinutes: 5,
    incrementSeconds: 0,
    quickMatch: true,
    clientId,
  });
  const roomId = result.body?.snapshot?.roomId;
  if (roomId) CREATED_ROOMS.add(roomId);
  return result;
};

const pairUp = async (
  request: APIRequestContext,
  white: { name: string; clientId: string },
  black: { name: string; clientId: string },
) => {
  const first = await quickMatch(request, white.name, white.clientId);
  const second = await quickMatch(request, black.name, black.clientId);
  const roomId = first.body?.snapshot?.roomId;
  expect(roomId, `${white.name} did not get a room`).toBeTruthy();
  expect(second.body?.snapshot?.roomId).toBe(roomId);
  expect(first.body.session.color).toBe("white");
  expect(second.body.session.color).toBe("black");
  return {
    roomId: roomId as string,
    whiteToken: first.body.session.token,
    whiteSession: first.body.session as unknown,
    blackToken: second.body.session.token,
  };
};

const playMove = async (
  request: APIRequestContext,
  roomId: string,
  token: string,
  from: string,
  to: string,
) => {
  const played = await post(request, `/api/chess/rooms/${roomId}/move`, {
    token,
    from,
    to,
  });
  expect(played.status, `${from}${to} should be legal`).toBe(200);
};

/**
 * Builds a mid-game room straight in the database, never through the API.
 *
 * The web process now plays an active room in memory and only mirrors writes
 * out, so a room the API ever served answers polls from that memory and a
 * planted clock would be ignored. Inserting the row keeps the room unknown to
 * the process: polls run the database's own read paths, which is what these
 * tests hold to account — the drained clock the server hands over, and the
 * verdict it settles.
 */
const plantMidGameRoom = async (request: APIRequestContext, stamp: string) => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "content-type": "application/json",
  };
  const roomId = `ocd-${stamp}`;
  CREATED_ROOMS.add(roomId);
  const inserted = await fetch(`${url}/rest/v1/games`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      room_id: roomId,
      status: "active",
      fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      pgn: "1. e4 e5",
      turn: "white",
      white_player_id: `g:ocd-w-${stamp}`,
      black_player_id: `g:ocd-b-${stamp}`,
      white_player: { id: `g:ocd-w-${stamp}`, name: "Skew-White" },
      black_player: { id: `g:ocd-b-${stamp}`, name: "Skew-Black" },
      white_time_ms: 300000,
      black_time_ms: 300000,
      time_control_ms: 300000,
      increment_ms: 0,
      active_since: new Date().toISOString(),
      last_move: { from: "e7", to: "e5", san: "e5" },
      move_count: 2,
      version: 2,
    }),
  });
  expect(inserted.ok, "planting the mid-game room should succeed").toBe(true);
  await fetch(`${url}/rest/v1/game_moves`, {
    method: "POST",
    headers,
    body: JSON.stringify([
      {
        room_id: roomId,
        ply: 1,
        from_square: "e2",
        to_square: "e4",
        san: "e4",
        white_time_ms: 299000,
        black_time_ms: 300000,
      },
      {
        room_id: roomId,
        ply: 2,
        from_square: "e7",
        to_square: "e5",
        san: "e5",
        white_time_ms: 299000,
        black_time_ms: 297000,
      },
    ]),
  });
  for (const seat of ["white", "black"]) {
    await fetch(`${url}/rest/v1/rpc/create_game_session`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_token: `ocd-${seat}-${stamp}`,
        p_room_id: roomId,
        p_player_id: `g:ocd-${seat === "white" ? "w" : "b"}-${stamp}`,
        p_player_name: seat === "white" ? "Skew-White" : "Skew-Black",
        p_color: seat,
        p_client_id: `g:ocd-${seat === "white" ? "w" : "b"}-${stamp}`,
      }),
    });
  }
  return {
    roomId,
    whiteToken: `ocd-white-${stamp}`,
    whiteSession: {
      token: `ocd-white-${stamp}`,
      playerId: `g:ocd-w-${stamp}`,
      color: "white",
      name: "Skew-White",
    },
    blackToken: `ocd-black-${stamp}`,
  };
};

/**
 * Hands the white seat CLOCK_BUDGET_MS and starts its clock now.
 *
 * The anchor is stamped from the test runner's clock, which here is the same host
 * as the local Postgres, so runner time and database time agree — the skew under
 * test is the browser's, not anything on the server side.
 *
 * The version is bumped with the patch on purpose: a raw write leaves it alone,
 * and a poll whose clientVersion still matches would be answered with a 304 and
 * never carry the patched clock to the room at all.
 */
const giveWhiteFreshClock = async (roomId: string) => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "content-type": "application/json",
  };
  const current = await fetch(
    `${url}/rest/v1/games?select=version&room_id=eq.${roomId}`,
    { headers },
  );
  const [row] = (await current.json()) as Array<{ version: number }>;
  expect(row?.version, "the room row should exist").toBeTruthy();
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      white_time_ms: CLOCK_BUDGET_MS,
      active_since: new Date().toISOString(),
      version: row.version + 1,
    }),
  });
  expect(response.ok, "patching the clock should succeed").toBe(true);
};

/** One server-side read of the room, the same read the browser's poll makes. */
const readRoom = async (
  request: APIRequestContext,
  roomId: string,
  token: string,
) => {
  const response = await request.get(`/api/chess/rooms/${roomId}`, {
    headers: { "x-room-token": token },
  });
  return (await response.json()) as {
    snapshot?: {
      status: string;
      winner: string | null;
      whiteTimeMs: number;
    };
  };
};

/**
 * Reads the white bar continuously until the result card appears.
 *
 * Returns every second count the bar showed, in order, plus whether the card
 * arrived at all — the caller decides what an honest bar must have shown.
 */
const sampleWhiteClockUntilResult = async (page: Page) => {
  const clock = page.getByTestId("own-clock");
  const modal = page.getByTestId("game-over-modal");
  const samples: number[] = [];
  for (let index = 0; index < 300; index += 1) {
    if (await modal.isVisible().catch(() => false)) {
      return { samples, modalSeen: true };
    }
    const text = (await clock.innerText().catch(() => "")).replace(/\s+/g, "");
    const seconds = Number.parseFloat(text);
    if (Number.isFinite(seconds)) samples.push(seconds);
    await page.waitForTimeout(120);
  }
  return { samples, modalSeen: false };
};

const plantWhiteSeat = async (
  page: Page,
  roomId: string,
  session: unknown,
) => {
  await page.goto("/");
  await page.evaluate(
    ([room, planted]) => {
      localStorage.clear();
      localStorage.setItem(
        `realtime-chess-session:${room}`,
        JSON.stringify({ roomId: room, session: planted }),
      );
    },
    [roomId, session] as [string, unknown],
  );
  await page.goto(`/online?room=${roomId}`);
  // The room is live: both opening moves have been played and this seat's bar is
  // on the screen.
  await expect(page.getByTestId("move-list")).toContainText("e5", {
    timeout: 30_000,
  });
  await expect(page.getByTestId("own-clock")).toBeVisible();
};

/**
 * Pays the room pages' compile tax on a throwaway room, before any clock under
 * test runs.
 *
 * The patched clock is stamped before the room is ever served and its budget
 * starts at that stamp, so everything the real visit will compile has to be
 * compiled already. A visit is the only way to do that: the page shell alone
 * does not load the room view. A throwaway room with a full five minutes on
 * the clock is planted, visited until its bar is on the screen, and left.
 */
const warmRoomPages = async (page: Page, request: APIRequestContext) => {
  const { roomId, whiteSession } = await plantMidGameRoom(
    request,
    `${Date.now()}-warm`,
  );
  await plantWhiteSeat(page, roomId, whiteSession);
  await expect(page.getByTestId("own-clock")).toBeVisible();
  await page.goto("about:blank");
};

const assertHonestFlagFall = async (
  roomId: string,
  whiteToken: string,
  request: APIRequestContext,
  page: Page,
) => {
  // Let the browser see the patched row before any bar reading counts: a snapshot
  // still carrying the full five minutes is honest whatever it shows. The patch
  // itself was stamped by the caller, before the room was ever served — once a
  // room is held in memory, the process's own clock is the one that runs it and
  // a later patch would be ignored.
  await expect
    .poll(async () => (await readRoom(request, roomId, whiteToken)).snapshot?.whiteTimeMs ?? 999_999, {
      timeout: 10_000,
      intervals: [250],
    })
    .toBeLessThanOrEqual(CLOCK_BUDGET_MS + 500);

  const { samples, modalSeen } = await sampleWhiteClockUntilResult(page);

  // The verdict itself was always the server's to make, and it is right: the seat
  // ran out of time and lost. What these assertions guard is the number that was
  // on the bar while the card said so.
  expect(modalSeen, "the result card must arrive").toBe(true);
  await expect(page.getByTestId("game-over-title-lost")).toBeVisible();

  // The bar must actually have drained to zero: a bar still showing one, four or
  // more seconds the moment the card lands is the lie this suite exists on.
  const reachedTruth = samples.some((seconds) => seconds <= TRUTH_FLOOR_S);
  expect(
    reachedTruth,
    `the bar should have reached 00.00 before the card; saw ${samples
      .slice(-14)
      .join(", ")}`,
  ).toBe(true);

  // And once it has, no later reading before the card may jump back above what an
  // honest bar could show: the clock only ever counts down from the truth it has
  // already reached.
  const truthIndex = samples.findIndex((seconds) => seconds <= TRUTH_FLOOR_S);
  const afterTruth = samples.slice(truthIndex + 1);
  const liars = afterTruth.filter((seconds) => seconds > HONEST_CEILING_S);
  expect(
    liars,
    `after reaching the truth the bar went back up: ${liars.join(", ")}`,
  ).toEqual([]);

  // The database's own verdict, read back independently of anything the page shows.
  const finished = await readRoom(request, roomId, whiteToken);
  expect(finished.snapshot?.status).toBe("timeout");
  expect(finished.snapshot?.winner).toBe("black");
};

test.describe("online clock display", () => {
  test("a browser a few seconds behind the server never shows time that is gone", async ({
    browser,
    request,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    // Held before any page script runs, so the whole room — including the clock —
    // runs on a browser clock that sits SKEW_MS behind the server's.
    await page.clock.install({ time: Date.now() - SKEW_MS });

    try {
      await warmRoomPages(page, request);
      const stamp = `${Date.now()}`;
      const { roomId, whiteToken, whiteSession } = await plantMidGameRoom(
        request,
        stamp,
      );
      // CLOCK_BUDGET_MS, starting now, and this seat never moves again. Stamped
      // before the room is ever served: the first poll reads the patched clock.
      await giveWhiteFreshClock(roomId);
      await plantWhiteSeat(page, roomId, whiteSession);
      await assertHonestFlagFall(roomId, whiteToken, request, page);
    } finally {
      await context.close();
    }
  });

  test("a browser whose clock agrees with the server still drains honestly", async ({
    browser,
    request,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    try {
      await warmRoomPages(page, request);
      const stamp = `${Date.now()}`;
      const { roomId, whiteToken, whiteSession } = await plantMidGameRoom(
        request,
        stamp,
      );
      // CLOCK_BUDGET_MS, starting now, and this seat never moves again. Stamped
      // before the room is ever served: the first poll reads the patched clock.
      await giveWhiteFreshClock(roomId);
      await plantWhiteSeat(page, roomId, whiteSession);
      await assertHonestFlagFall(roomId, whiteToken, request, page);
    } finally {
      await context.close();
    }
  });
});
