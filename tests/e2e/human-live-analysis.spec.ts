import { test, expect, type Page } from "@playwright/test";
import { Chess } from "chess.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { requireDataApi } from "./data-api-guard";
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from "./helpers/google-account";

test.beforeAll(requireDataApi);

// The analysis page spends engine time, which now needs an account verified
// through Google. The room seats stay guests; only the page's identity is the
// account, which is exactly the split the real page has.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, "ana");
});

test.afterAll(async () => {
  await cleanupGoogleAccounts();
});

/**
 * A human game is analysed while it is played, and shown only afterwards.
 *
 * The live pass exists so the review is ready when the game ends: the browser's
 * engine judges each move as it lands, keeps the answers beside the reader, and the
 * analysis page builds the review from them instead of asking the server. A device
 * that cannot run the engine asks the server to fill the same table, and the server
 * returns no evaluation: only the cache is warmed. While the game is running the
 * result must not be visible — a human game's bar stays off — so the same cache is a
 * review cache and not a hint.
 *
 * The seats are created through the API rather than through two pages because only
 * one side of this test needs a browser: the point is what that browser caches while
 * the moves arrive, not how the opponent's page looks.
 */

const BASE = "http://127.0.0.1:3001";
const CREATED_ROOMS = new Set<string>();

/** Playwright does not load .env.local, so cleanup needs it explicitly. */
const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim();
  if (fromProcess) return fromProcess;
  try {
    const contents = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
    for (const line of contents.split("\n")) {
      const [name, ...rest] = line.trim().split("=");
      if (name?.trim() === key) {
        return rest.join("=").trim().replace(/^["']|["']$/g, "");
      }
    }
  } catch {
    // No .env.local; cleanup degrades to a no-op.
  }
  return "";
};

test.afterEach(async () => {
  const roomIds = [...CREATED_ROOMS];
  if (roomIds.length === 0) return;
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const filter = `room_id=in.(${roomIds.join(",")})`;
  for (const table of ["game_moves", "game_chat", "game_sessions", "games"]) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, {
      method: "DELETE",
      headers,
    });
  }
  CREATED_ROOMS.clear();
});

interface Session {
  token: string;
  color: "white" | "black";
}

interface RoomResponse {
  snapshot: { roomId: string; status: string };
  session: Session;
}

const post = async <T>(path: string, data: unknown): Promise<{ status: number; body: T }> =>
  fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  }).then(async (response) => ({
    status: response.status,
    body: (await response.json()) as T,
  }));

const cachedAnswerCount = (page: Page) =>
  page.evaluate(() => {
    const raw = localStorage.getItem("chillichess.engine-answers.v1");
    return raw ? Object.keys(JSON.parse(raw)).length : 0;
  });

const admin = () => {
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}` } };
};

const deleteServerAnswer = async (fen: string) => {
  const client = admin();
  if (!client) return;
  await fetch(
    `${client.url}/rest/v1/engine_answers?fen=eq.${encodeURIComponent(fen)}&engine_depth=eq.8`,
    { method: "DELETE", headers: client.headers },
  );
};

const serverAnswerDepths = async (fen: string): Promise<number[]> => {
  const client = admin();
  if (!client) return [];
  const response = await fetch(
    `${client.url}/rest/v1/engine_answers?select=engine_depth&fen=eq.${encodeURIComponent(fen)}`,
    { headers: client.headers },
  );
  if (!response.ok) return [];
  const rows = (await response.json()) as Array<{ engine_depth: number }>;
  return rows.map((row) => row.engine_depth);
};

test("a human game caches live answers and reviews in the browser", async ({
  page,
}) => {
  const stamp = Date.now();
  const created = await post<RoomResponse>("/api/chess/rooms", {
    name: `LiveWhite${stamp}`,
    timeControlMinutes: 5,
    incrementSeconds: 0,
    clientId: `g:live-w-${stamp}`,
  });
  const roomId = created.body.snapshot.roomId;
  CREATED_ROOMS.add(roomId);
  const joined = await post<RoomResponse>(`/api/chess/rooms/${roomId}/join`, {
    name: `LiveBlack${stamp}`,
    clientId: `g:live-b-${stamp}`,
  });
  const white = created.body.session;
  const black = joined.body.session;

  let serverReviews = 0;
  await page.route("**/api/chess/rooms/*/analysis", async (route) => {
    serverReviews += 1;
    await route.continue();
  });

  // The room page reads its seat from local storage; writing the session before it
  // opens is how this one browser becomes White without going through the lobby.
  await page.goto("/");
  await page.evaluate(
    ({ roomId, session }) => {
      localStorage.setItem(
        `realtime-chess-session:${roomId}`,
        JSON.stringify({ roomId, session }),
      );
    },
    { roomId, session: white },
  );

  const firstMove = await post(`/api/chess/rooms/${roomId}/move`, {
    token: white.token,
    from: "e2",
    to: "e4",
  });
  expect(firstMove.status, JSON.stringify(firstMove.body)).toBe(200);

  await page.goto(`/online?room=${roomId}`);
  await expect(page.getByTestId("chess-square-e2")).toBeVisible({
    timeout: 60_000,
  });

  // The cache is filled, but the board shows nothing: a human game's evaluation is
  // only for the review that opens after it.
  await expect(page.getByTestId("evaluation-bar")).toHaveCount(0);
  await expect
    .poll(() => cachedAnswerCount(page), { timeout: 180_000, intervals: [1_000] })
    .toBeGreaterThanOrEqual(2);

  const secondMove = await post(`/api/chess/rooms/${roomId}/move`, {
    token: black.token,
    from: "e7",
    to: "e5",
  });
  expect(secondMove.status, JSON.stringify(secondMove.body)).toBe(200);
  await expect
    .poll(() => cachedAnswerCount(page), { timeout: 180_000, intervals: [1_000] })
    .toBeGreaterThanOrEqual(3);

  const resign = await post(`/api/chess/rooms/${roomId}/resign`, {
    token: white.token,
  });
  expect(resign.status).toBe(200);

  await expect
    .poll(
      async () => {
        const response = await fetch(`${BASE}/api/chess/rooms/${roomId}`, {
          headers: { "x-room-token": white.token },
        });
        const body = (await response.json()) as {
          snapshot: { status: string };
        };
        return body.snapshot.status;
      },
      { timeout: 30_000, intervals: [500] },
    )
    .not.toBe("active");

  await page.goto(`/analysis?room=${roomId}`);
  await expect(page.getByTestId("accuracy-overview")).toBeVisible({
    timeout: 180_000,
  });
  expect(serverReviews, "the browser review should not ask the server").toBe(0);
});

test("a human game without a browser engine warms the server review cache", async ({
  page,
}) => {
  const stamp = Date.now();
  const created = await post<RoomResponse>("/api/chess/rooms", {
    name: `FallbackWhite${stamp}`,
    timeControlMinutes: 5,
    incrementSeconds: 0,
    clientId: `g:fallback-w-${stamp}`,
  });
  const roomId = created.body.snapshot.roomId;
  CREATED_ROOMS.add(roomId);
  const joined = await post<RoomResponse>(`/api/chess/rooms/${roomId}/join`, {
    name: `FallbackBlack${stamp}`,
    clientId: `g:fallback-b-${stamp}`,
  });
  const white = created.body.session;

  // A rare enough first move that the after-position is not already in the local
  // cache from another test. Deleting its row is what makes the assertion below
  // prove the route searched it, rather than finding a row another suite wrote.
  const position = new Chess();
  position.move("a3");
  const afterFen = position.fen();
  await deleteServerAnswer(afterFen);

  await page.route("**/engine/**", (route) => route.abort());

  await page.goto("/");
  await page.evaluate(
    ({ roomId, session }) => {
      localStorage.setItem(
        `realtime-chess-session:${roomId}`,
        JSON.stringify({ roomId, session }),
      );
    },
    { roomId, session: white },
  );

  const firstMove = await post(`/api/chess/rooms/${roomId}/move`, {
    token: white.token,
    from: "a2",
    to: "a3",
  });
  expect(firstMove.status, JSON.stringify(firstMove.body)).toBe(200);

  // Register before the room opens: the live pass starts as soon as the board sees
  // the move, and waiting until after navigation could miss the response.
  const reviewResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/chess/rooms/${roomId}/live-review`),
    { timeout: 60_000 },
  );

  await page.goto(`/online?room=${roomId}`);
  await expect(page.getByTestId("chess-square-e2")).toBeVisible({
    timeout: 60_000,
  });

  const response = await reviewResponse;
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true, ply: 1, depth: 8 });

  // The route's job is the table, not the page: no evaluation may appear while the
  // game is running, and the position it searched must be stored at the free depth.
  await expect(page.getByTestId("evaluation-bar")).toHaveCount(0);
  await expect
    .poll(() => serverAnswerDepths(afterFen), {
      timeout: 60_000,
      intervals: [1_000],
    })
    .toContain(8);
});
