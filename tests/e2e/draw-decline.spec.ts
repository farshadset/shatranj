import { test, expect, type BrowserContext } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { requireDataApi } from "./data-api-guard";

test.beforeAll(requireDataApi);

const BASE = "http://127.0.0.1:3001";
const CREATED_ROOMS = new Set<string>();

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
test.afterAll(cleanupRooms);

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

const roomSnapshot = async (roomId: string, token: string) => {
  const response = await fetch(`${BASE}/api/chess/rooms/${roomId}`, {
    headers: { "x-room-token": token },
  });
  const body = (await response.json()) as {
    snapshot?: { drawOffer?: unknown; rematchOffer?: unknown; status?: string };
  };
  return body.snapshot ?? {};
};

const openSeat = async (
  context: BrowserContext,
  roomId: string,
  session: Session,
) => {
  const page = await context.newPage();
  await page.goto(`${BASE}/`);
  await page.evaluate(
    ({ roomId, session }) => {
      localStorage.setItem(
        `realtime-chess-session:${roomId}`,
        JSON.stringify({ roomId, session }),
      );
    },
    { roomId, session },
  );
  await page.goto(`${BASE}/online?room=${roomId}`);
  await expect(page.getByTestId("chess-square-e2")).toBeVisible({
    timeout: 60_000,
  });
  return page;
};

const startTwoSeatGame = async (browser: import("@playwright/test").Browser) => {
  const stamp = Date.now();
  const created = await post<RoomResponse>("/api/chess/rooms", {
    name: `DeclineWhite${stamp}`,
    timeControlMinutes: 5,
    incrementSeconds: 0,
    clientId: `g:decline-w-${stamp}`,
  });
  const roomId = created.body.snapshot.roomId;
  CREATED_ROOMS.add(roomId);
  const joined = await post<RoomResponse>(`/api/chess/rooms/${roomId}/join`, {
    name: `DeclineBlack${stamp}`,
    clientId: `g:decline-b-${stamp}`,
  });
  const whiteContext = await browser.newContext();
  const blackContext = await browser.newContext();
  const whitePage = await openSeat(whiteContext, roomId, created.body.session);
  const blackPage = await openSeat(blackContext, roomId, joined.body.session);
  // The first move stops the opening countdown. Without it the room can abort
  // while a test waits for a draw or rematch prompt, which is a different finish.
  const firstMove = await post(`/api/chess/rooms/${roomId}/move`, {
    token: created.body.session.token,
    from: "e2",
    to: "e4",
  });
  if (firstMove.status !== 200) {
    throw new Error(`first move failed: ${firstMove.status} ${JSON.stringify(firstMove.body)}`);
  }
  return {
    roomId,
    white: created.body.session,
    black: joined.body.session,
    whitePage,
    blackPage,
    close: async () => {
      await whiteContext.close();
      await blackContext.close();
    },
  };
};

test("a draw decline that never reaches the server keeps the offer on screen", async ({
  browser,
}) => {
  const game = await startTwoSeatGame(browser);
  try {
    const offered = await post(`/api/chess/rooms/${game.roomId}/draw`, {
      token: game.white.token,
    });
    expect(offered.status, JSON.stringify(offered.body)).toBe(200);

    const prompt = game.blackPage.getByText(/پیشنهاد مساوی/);
    await expect(prompt).toBeVisible({ timeout: 30_000 });

    let failOnce = true;
    await game.blackPage.route("**/api/chess/rooms/*/draw/decline", async (route) => {
      if (!failOnce) {
        await route.continue();
        return;
      }
      failOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "PERSISTENCE_UNAVAILABLE",
            message: "The game database is unavailable.",
          },
        }),
      });
    });

    await game.blackPage.getByRole("button", { name: "خیر" }).click();

    // The prompt comes back with the failure, because the server still holds the
    // offer and a 304 poll would never mention it again.
    await expect(prompt).toBeVisible({ timeout: 15_000 });
    await expect(game.blackPage.getByTestId("app-toast-message")).toContainText(
      "رد درخواست مساوی",
    );

    await game.blackPage.getByRole("button", { name: "خیر" }).click();
    await expect(prompt).toHaveCount(0);

    await expect
      .poll(async () => (await roomSnapshot(game.roomId, game.black.token)).drawOffer, {
        timeout: 30_000,
      })
      .toBeUndefined();
  } finally {
    await game.close();
  }
});

test("a rematch decline that never reaches the server keeps the offer on screen", async ({
  browser,
}) => {
  const game = await startTwoSeatGame(browser);
  try {
    const resigned = await post(`/api/chess/rooms/${game.roomId}/resign`, {
      token: game.white.token,
    });
    expect(resigned.status, JSON.stringify(resigned.body)).toBe(200);
    await expect
      .poll(async () => (await roomSnapshot(game.roomId, game.black.token)).status, {
        timeout: 30_000,
      })
      .not.toBe("active");

    // The result card stays open; the rematch prompt must sit above it and stay
    // clickable without dismissing the card first.
    await expect(game.whitePage.getByTestId("game-over-close-btn")).toBeVisible({
      timeout: 30_000,
    });

    const offered = await post(`/api/chess/rooms/${game.roomId}/rematch`, {
      token: game.black.token,
    });
    expect(offered.status, JSON.stringify(offered.body)).toBe(200);

    const prompt = game.whitePage.getByText(
      "حریف درخواست بازی مجدد را دارد. می‌پذیرید؟",
      { exact: true },
    );
    await expect(prompt).toBeVisible({ timeout: 30_000 });

    let failOnce = true;
    await game.whitePage.route(
      "**/api/chess/rooms/*/rematch/decline",
      async (route) => {
        if (!failOnce) {
          await route.continue();
          return;
        }
        failOnce = false;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "PERSISTENCE_UNAVAILABLE",
              message: "The game database is unavailable.",
            },
          }),
        });
      },
    );

    await game.whitePage.getByRole("button", { name: "خیر" }).click();

    await expect(prompt).toBeVisible({ timeout: 15_000 });
    await expect(game.whitePage.getByTestId("app-toast-message")).toContainText(
      "رد درخواست بازی مجدد",
    );

    await game.whitePage.getByRole("button", { name: "خیر" }).click();
    await expect(prompt).toHaveCount(0);
    await expect(game.whitePage.getByTestId("game-over-close-btn")).toBeVisible();

    await expect
      .poll(async () => (await roomSnapshot(game.roomId, game.white.token)).rematchOffer, {
        timeout: 30_000,
      })
      .toBeUndefined();
  } finally {
    await game.close();
  }
});
