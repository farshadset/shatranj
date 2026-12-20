import { expect, test } from "@playwright/test";

import { requireDataApi } from "./data-api-guard";

test.beforeAll(requireDataApi);

const BASE = "http://127.0.0.1:3001";
const CREATED_ROOMS = new Set<string>();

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
      if (name?.trim() === key) {
        return rest
          .join("=")
          .trim()
          .replace(/^["']|["']$/g, "");
      }
    }
  } catch {
    // no .env.local
  }
  return "";
};

const cleanupRooms = async () => {
  const roomIds = [...CREATED_ROOMS];
  if (roomIds.length === 0) return;
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const filter = `room_id=in.(${roomIds.join(",")})`;
  for (const table of ["game_moves", "game_chat", "game_sessions", "games"]) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: "DELETE", headers });
  }
  CREATED_ROOMS.clear();
};

test.afterEach(cleanupRooms);

const post = async <T>(path: string, data: unknown): Promise<{ status: number; body: T }> =>
  fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  }).then(async (response) => ({
    status: response.status,
    body: (await response.json()) as T,
  }));

test("an arena spectator sees the result, arena and close actions, and the close X", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const created = await post<{
    snapshot: { roomId: string };
    session: { token: string };
  }>("/api/chess/rooms", {
    name: `SpecWhite${stamp}`,
    timeControlMinutes: 5,
    incrementSeconds: 0,
    clientId: `g:spec-w-${stamp}`,
  });
  expect(created.status).toBe(200);
  const roomId = created.body.snapshot.roomId;
  CREATED_ROOMS.add(roomId);

  const joined = await post<{ session: { token: string } }>(
    `/api/chess/rooms/${roomId}/join`,
    {
      name: `SpecBlack${stamp}`,
      clientId: `g:spec-b-${stamp}`,
    },
  );
  expect(joined.status).toBe(200);

  for (const [token, from, to] of [
    [created.body.session.token, "e2", "e4"],
    [joined.body.session.token, "e7", "e5"],
  ] as const) {
    const move = await post(`/api/chess/rooms/${roomId}/move`, {
      token,
      from,
      to,
    });
    expect(move.status).toBe(200);
  }

  const spectatorToken = `spec-token-${stamp}`;
  const spectatorId = `spectator-${stamp}`;
  const spectatorName = "تماشاچی";
  const url = supabaseEnv("SUPABASE_URL");
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY");
  const sessionResponse = await fetch(`${url}/rest/v1/rpc/create_game_session`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      p_token: spectatorToken,
      p_room_id: roomId,
      p_player_id: spectatorId,
      p_player_name: spectatorName,
      p_color: null,
      p_client_id: "",
    }),
  });
  expect(sessionResponse.ok, await sessionResponse.text()).toBe(true);
  const spectatorSession = {
    token: spectatorToken,
    playerId: spectatorId,
    color: null,
    name: spectatorName,
  };

  const context = await browser.newContext();
  const page = await context.newPage();
  const arenaId = `arena-spectator-${stamp}`;
  try {
    await page.goto(`${BASE}/`);
    await page.evaluate(
      ({ roomId, session, arenaId }) => {
        localStorage.setItem(
          `realtime-chess-session:${roomId}`,
          JSON.stringify({ roomId, session }),
        );
        localStorage.setItem(
          `chillichess-arena-room:${roomId}`,
          JSON.stringify({
            arenaId,
            matchId: `match-${arenaId}`,
            arenaTitle: "آزمون تماشاچی",
            roomId,
            savedAt: Date.now(),
          }),
        );
      },
      { roomId, session: spectatorSession, arenaId },
    );
    await page.goto(`${BASE}/online?room=${roomId}`);
    await expect(page.getByTestId("chess-square-e2")).toBeVisible({
      timeout: 60_000,
    });

    const resigned = await post(`/api/chess/rooms/${roomId}/resign`, {
      token: created.body.session.token,
    });
    expect(resigned.status).toBe(200);

    const modal = page.getByTestId("game-over-modal");
    await expect(modal).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("game-over-title-blackWon")).toHaveText(
      "برد سیاه",
    );
    await expect(
      page.getByTestId("game-over-spectator-arena-btn"),
    ).toHaveText("آرنا");
    await expect(
      page.getByTestId("game-over-spectator-close-btn"),
    ).toHaveText("بستن");
    await expect(page.getByTestId("game-over-close-btn")).toBeVisible();
    await expect(page.getByTestId("game-over-arena-next-btn")).toHaveCount(0);
    await expect(page.getByTestId("game-over-rematch-btn")).toHaveCount(0);
    await expect(page.getByTestId("game-over-new-game-btn")).toHaveCount(0);

    await page.getByTestId("game-over-close-btn").click();
    await expect(modal).toBeHidden();

    await page.reload();
    await expect(modal).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("game-over-spectator-close-btn").click();
    await expect(modal).toBeHidden();

    await page.reload();
    await expect(modal).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("game-over-spectator-arena-btn").click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/arena" && url.searchParams.get("arenaId") === arenaId,
      { timeout: 60_000 },
    );
  } finally {
    await context.close();
  }
});
