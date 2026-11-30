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

const roomStatus = async (roomId: string, token: string): Promise<string> => {
  const response = await fetch(`${BASE}/api/chess/rooms/${roomId}`, {
    headers: { "x-room-token": token },
  });
  const body = (await response.json()) as { snapshot?: { status?: string } };
  return body.snapshot?.status ?? "";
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

test("an accepted rematch follows both seats, and the old URL follows it after a reload", async ({
  browser,
}) => {
  const stamp = Date.now();
  const created = await post<RoomResponse>("/api/chess/rooms", {
    name: `RematchWhite${stamp}`,
    timeControlMinutes: 5,
    incrementSeconds: 0,
    clientId: `g:rematch-w-${stamp}`,
  });
  const oldRoomId = created.body.snapshot.roomId;
  CREATED_ROOMS.add(oldRoomId);
  const joined = await post<RoomResponse>(`/api/chess/rooms/${oldRoomId}/join`, {
    name: `RematchBlack${stamp}`,
    clientId: `g:rematch-b-${stamp}`,
  });
  const white = created.body.session;
  const black = joined.body.session;

  const whiteContext = await browser.newContext();
  const blackContext = await browser.newContext();
  try {
    const whitePage = await openSeat(whiteContext, oldRoomId, white);
    const blackPage = await openSeat(blackContext, oldRoomId, black);

    const resign = await post(`/api/chess/rooms/${oldRoomId}/resign`, {
      token: white.token,
    });
    expect(resign.status, JSON.stringify(resign.body)).toBe(200);
    await expect
      .poll(() => roomStatus(oldRoomId, white.token), { timeout: 30_000 })
      .not.toBe("active");

    const offer = await post(`/api/chess/rooms/${oldRoomId}/rematch`, {
      token: black.token,
    });
    expect(offer.status, JSON.stringify(offer.body)).toBe(200);

    const accepted = await post<RoomResponse>(
      `/api/chess/rooms/${oldRoomId}/rematch/accept`,
      { token: white.token },
    );
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const newRoomId = accepted.body.snapshot.roomId;
    expect(newRoomId).not.toBe(oldRoomId);
    CREATED_ROOMS.add(newRoomId);

    // The accepting side is moved by the accept response. The offering side is
    // still polling the finished room and must follow the pointer instead of
    // treating the moved session as a lost seat.
    await expect(blackPage).toHaveURL(new RegExp(newRoomId), { timeout: 60_000 });
    await expect(blackPage.getByTestId("chess-square-e2")).toBeVisible({
      timeout: 60_000,
    });
    await expect(whitePage).toHaveURL(new RegExp(newRoomId), { timeout: 60_000 });

    // A reload of the old URL still carries the old room's stored session. The
    // bootstrap path has to resolve the pointer before it decides the seat is gone.
    await blackPage.goto(`${BASE}/online?room=${oldRoomId}`);
    await expect(blackPage).toHaveURL(new RegExp(newRoomId), { timeout: 60_000 });
    await expect(blackPage.getByTestId("chess-square-e2")).toBeVisible({
      timeout: 60_000,
    });
  } finally {
    await whiteContext.close();
    await blackContext.close();
  }
});
