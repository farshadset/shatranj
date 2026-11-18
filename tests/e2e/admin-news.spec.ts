import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { requireDataApi } from "./data-api-guard";

test.beforeAll(requireDataApi);

/**
 * End-to-end cover for the administrator's news desk.
 *
 * The desk is the only place publication is decided, and its filters now live in the
 * database rather than in the browser. These tests seed a handful of rows with a unique
 * key prefix, drive the real UI and API, and delete only what they created.
 */

const env = (key: string): string => {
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

const supabase = () => {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SECRET_KEY") || env("SUPABASE_SERVICE_ROLE_KEY");
  return { url, key, headers: { apikey: key, Authorization: `Bearer ${key}` } };
};

const token = `e2e-news-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
const prefix = `https://e2e.example/${token}/`;
const keys = {
  a: `${prefix}a`,
  b: `${prefix}b`,
  c: `${prefix}c`,
  d: `${prefix}d`,
};

const daysAgo = (days: number): string =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const row = (
  key: string,
  title: string,
  titleOriginal: string,
  publishedAt: string,
  approvedAt: string | null,
  sourceId: string,
) => ({
  key,
  title,
  title_original: titleOriginal,
  summary: `خلاصهٔ آزمایشی ${token} برای بررسی میز خبر.`,
  link: `https://e2e.example/article/${token}-${key.slice(-1)}`,
  source_id: sourceId,
  source_name: sourceId === "chessbase" ? "ChessBase" : "Chess.com",
  source_label: sourceId === "chessbase" ? "ChessBase" : "Chess.com",
  source_accent: "#22d3ee",
  published_at: publishedAt,
  image_url: null,
  approved_at: approvedAt,
});

test.beforeAll(async () => {
  const { url, headers } = supabase();
  if (!url || !headers.apikey) return;
  const response = await fetch(`${url}/rest/v1/news_articles`, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify([
      row(keys.a, `ققنوس ${token} الف`, `E2E story A ${token}`, daysAgo(4), null, "chess-com"),
      row(keys.d, `ققنوس ${token} دال`, `E2E story D ${token}`, daysAgo(3), null, "chessbase"),
      row(keys.b, `ققنوس ${token} ب`, `E2E story B ${token}`, daysAgo(2), daysAgo(2), "chess-com"),
      row(
        keys.c,
        `E2E untranslated story ${token}`,
        `E2E untranslated story ${token}`,
        daysAgo(1),
        null,
        "chess-com",
      ),
    ]),
  });
  expect(response.ok, await response.text()).toBe(true);
});

test.afterAll(async () => {
  const { url, headers } = supabase();
  if (!url || !headers.apikey) return;
  await fetch(
    `${url}/rest/v1/news_articles?key=like.${encodeURIComponent(prefix)}*`,
    { method: "DELETE", headers },
  );
});

const signIn = async (page: Page) => {
  const password = env("ADMIN_PASSWORD");
  test.skip(!password, "ADMIN_PASSWORD is not set in .env.local");
  const response = await page.request.post("/api/admin/session", {
    data: { password },
  });
  expect(response.ok()).toBe(true);
};

const approvedAtOf = async (key: string): Promise<string | null> => {
  const { url, headers } = supabase();
  const response = await fetch(
    `${url}/rest/v1/news_articles?key=eq.${encodeURIComponent(key)}&select=approved_at`,
    { headers },
  );
  const rows = (await response.json()) as Array<{ approved_at: string | null }>;
  return rows[0]?.approved_at ?? null;
};

const setApproved = async (key: string, value: string | null) => {
  const { url, headers } = supabase();
  await fetch(
    `${url}/rest/v1/news_articles?key=eq.${encodeURIComponent(key)}`,
    {
      method: "PATCH",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ approved_at: value }),
    },
  );
};

/** Every test starts from the same archive: B published, the other three drafts. */
const resetSeedState = async () => {
  await Promise.all([
    setApproved(keys.a, null),
    setApproved(keys.d, null),
    setApproved(keys.b, daysAgo(2)),
    setApproved(keys.c, null),
  ]);
};

const deskRows = (page: Page) =>
  page.locator('article[data-testid^="news-desk-row-"]');

test("search, source and status narrow the archive without losing rows", async ({
  page,
}) => {
  await signIn(page);
  await resetSeedState();
  await page.goto("/admin/news");

  await expect(page.getByTestId("news-desk")).toBeVisible();
  await page.getByTestId("news-desk-search").fill(token);
  await expect(deskRows(page)).toHaveCount(4);

  await page.getByTestId("news-desk-search").fill(`${token} الف`);
  await expect(deskRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`news-desk-row-${keys.a}`)).toBeVisible();

  await page.getByRole("button", { name: "پاک کردن جستجو" }).click();
  await expect(deskRows(page)).toHaveCount(4);

  await page.getByTestId("news-desk-status-published").click();
  await expect(deskRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`news-desk-row-${keys.b}`)).toBeVisible();

  await page.getByTestId("news-desk-status-draft").click();
  await expect(deskRows(page)).toHaveCount(3);
  await expect(page.getByTestId(`news-desk-row-${keys.c}`)).toBeVisible();

  await page.getByTestId("news-desk-status-all").click();
  await page.getByTestId("news-desk-source").selectOption("chessbase");
  await expect(deskRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`news-desk-row-${keys.d}`)).toBeVisible();

  await page.getByTestId("news-desk-source").selectOption("");
  await expect(deskRows(page)).toHaveCount(4);

  await page.getByTestId("news-desk-sort").selectOption("oldest");
  await expect(deskRows(page).first()).toHaveAttribute(
    "data-testid",
    `news-desk-row-${keys.a}`,
  );
});

test("a single tick and a bulk tick publish only what they should", async ({
  page,
}) => {
  await signIn(page);
  await resetSeedState();
  await page.goto("/admin/news");
  await page.getByTestId("news-desk-search").fill(token);
  await expect(deskRows(page)).toHaveCount(4);

  // The reader's feed drops untranslated rows, so publishing one would be a tick that
  // changed nothing a reader could see.
  await expect(page.getByTestId(`news-desk-toggle-${keys.c}`)).toBeDisabled();

  await page.getByTestId(`news-desk-toggle-${keys.a}`).click();
  await expect
    .poll(() => approvedAtOf(keys.a), { timeout: 20_000 })
    .not.toBeNull();

  await page.getByTestId("news-desk-status-draft").click();
  await expect(deskRows(page)).toHaveCount(2);

  await page.getByTestId("news-desk-select-all").check();
  await expect(page.getByTestId("news-desk-bulk")).toBeVisible();
  await expect(page.getByTestId("news-desk-bulk-publish")).toContainText("(۱)");
  await page.getByTestId("news-desk-bulk-publish").click();

  await expect
    .poll(() => approvedAtOf(keys.d), { timeout: 20_000 })
    .not.toBeNull();
  await expect.poll(() => approvedAtOf(keys.c), { timeout: 20_000 }).toBeNull();

  await page.getByTestId("news-desk-status-published").click();
  await expect(deskRows(page)).toHaveCount(3);
  await page.getByTestId("news-desk-select-all").check();
  await expect(page.getByTestId("news-desk-bulk-unpublish")).toContainText(
    "(۳)",
  );
  await page.getByTestId("news-desk-bulk-unpublish").click();

  for (const key of [keys.a, keys.b, keys.d]) {
    await expect.poll(() => approvedAtOf(key), { timeout: 20_000 }).toBeNull();
  }
});

test("the API pages and sorts the filtered archive", async ({ page }) => {
  await signIn(page);
  await resetSeedState();

  const oldest = await page.request.get(
    `/api/admin/news?q=${encodeURIComponent(token)}&limit=1&offset=1&sort=oldest`,
  );
  expect(oldest.ok()).toBe(true);
  const pageTwo = (await oldest.json()) as {
    articles: Array<{ id: string }>;
    total: number;
    limit: number;
    offset: number;
    sources: Array<{ id: string }>;
  };
  expect(pageTwo.total).toBe(4);
  expect(pageTwo.limit).toBe(1);
  expect(pageTwo.offset).toBe(1);
  expect(pageTwo.articles).toHaveLength(1);
  expect(pageTwo.articles[0].id).toBe(keys.d);
  expect(pageTwo.sources.map((source) => source.id)).toContain("fide");

  const drafts = await page.request.get(
    `/api/admin/news?q=${encodeURIComponent(token)}&status=draft&limit=24`,
  );
  expect(drafts.ok()).toBe(true);
  const draftPage = (await drafts.json()) as {
    articles: Array<{ id: string; isTranslated: boolean }>;
    total: number;
  };
  expect(draftPage.total).toBe(3);
  expect(draftPage.articles.map((article) => article.id)).toContain(keys.c);
  expect(
    draftPage.articles.find((article) => article.id === keys.c)?.isTranslated,
  ).toBe(false);
});
