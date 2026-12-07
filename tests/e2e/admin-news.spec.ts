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

const bodyRow = async (key: string, title: string, blocks: unknown[]) => {
  const { url, headers } = supabase();
  return fetch(`${url}/rest/v1/news_article_bodies?on_conflict=key`, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Prefer: "return=minimal,resolution=merge-duplicates",
    },
    body: JSON.stringify([
      {
        key,
        title_fa: title,
        blocks_fa: blocks,
        hero_image: null,
        byline: null,
        published_at: daysAgo(4),
        source: "e2e",
        previous_title_fa: null,
        previous_blocks_fa: null,
      },
    ]),
  });
};

const patchBody = async (key: string, value: Record<string, unknown>) => {
  const { url, headers } = supabase();
  return fetch(`${url}/rest/v1/news_article_bodies?key=eq.${encodeURIComponent(key)}`, {
    method: "PATCH",
    headers: {
      ...headers,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(value),
  });
};

const deleteBody = async (key: string) => {
  const { url, headers } = supabase();
  await fetch(`${url}/rest/v1/news_article_bodies?key=eq.${encodeURIComponent(key)}`, {
    method: "DELETE",
    headers,
  });
};

/**
 * The original (scraped/translated) body, in the table the body store uses when a
 * database is configured. Written through the REST API rather than the filesystem:
 * bodies follow the article list into Supabase, so a file on disk is no longer what
 * the article page reads.
 */
const writeOriginalBody = async (key: string, title: string, text: string) => {
  const { url, headers } = supabase();
  const response = await fetch(
    `${url}/rest/v1/news_article_originals?on_conflict=key`,
    {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        Prefer: "return=minimal,resolution=merge-duplicates",
      },
      body: JSON.stringify([
        {
          key,
          body: {
            scrapedAt: new Date().toISOString(),
            title,
            heroImage: null,
            blocks: [{ type: "paragraph", text }],
            byline: null,
            publishedAt: daysAgo(4),
          },
          hero_image: null,
        },
      ]),
    },
  );
  expect(response.ok, await response.text()).toBe(true);
};

const removeOriginalBody = async (key: string) => {
  const { url, headers } = supabase();
  await fetch(
    `${url}/rest/v1/news_article_originals?key=eq.${encodeURIComponent(key)}`,
    { method: "DELETE", headers },
  );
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

test("select all results selects every matching row, not only this page", async ({
  page,
}) => {
  await signIn(page);
  await resetSeedState();
  await page.goto("/admin/news");
  await page.getByTestId("news-desk-search").fill(token);
  await expect(deskRows(page)).toHaveCount(4);

  const selectAllResults = page.getByTestId("news-desk-select-all-results");
  await expect(selectAllResults).toBeEnabled();
  await selectAllResults.click();

  await expect(page.getByTestId("news-desk-bulk")).toContainText(
    "۴ انتخاب‌شده",
  );
  await expect(selectAllResults).toBeChecked();
  await expect(page.getByTestId("news-desk-bulk-publish")).toContainText("(۲)");

  await page.getByTestId("news-desk-bulk-publish").click();
  await expect.poll(() => approvedAtOf(keys.a), { timeout: 20_000 }).not.toBeNull();
  await expect.poll(() => approvedAtOf(keys.d), { timeout: 20_000 }).not.toBeNull();
  await expect.poll(() => approvedAtOf(keys.c), { timeout: 20_000 }).toBeNull();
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

test("the DeepSeek panel starts a rewrite from a row", async ({ page }) => {
  await signIn(page);
  await resetSeedState();

  await page.route("**/api/admin/deepseek/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        enabled: true,
        running: true,
        loggedIn: true,
        error: null,
      }),
    }),
  );

  let job: {
    id: string;
    status: "running" | "done";
    total: number;
    done: number;
    failed: number;
    currentKey: string | null;
    currentTitle: string | null;
    step: string;
    results: Array<{ key: string; title: string; ok: boolean }>;
    error: string | null;
    startedAt: string;
    finishedAt: string | null;
  } | null = null;

  await page.route("**/api/admin/news/rewrite/status**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ job }),
    }),
  );

  const posted: string[][] = [];
  await page.route("**/api/admin/news/rewrite", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const payload = route.request().postDataJSON() as { keys: string[] };
    posted.push(payload.keys);
    job = {
      id: "e2e-deepseek-job",
      status: "running",
      total: payload.keys.length,
      done: 0,
      failed: 0,
      currentKey: payload.keys[0] ?? null,
      currentTitle: "ققنوس",
      step: "در حال بازنویسی متن",
      results: [],
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    await route.fulfill({
      status: 202,
      contentType: "application/json",
      body: JSON.stringify({ job }),
    });
  });

  await page.goto("/admin/news");
  await page.getByTestId("news-desk-search").fill(token);
  await expect(deskRows(page)).toHaveCount(4);
  await expect(page.getByTestId("news-desk-deepseek")).toBeVisible();
  await expect(page.getByTestId("news-desk-deepseek-status")).toHaveText(
    "آماده",
  );

  await page.getByTestId(`news-desk-deepseek-row-${keys.a}`).click();
  await expect.poll(() => posted).toEqual([[keys.a]]);
  await expect(page.getByTestId("news-desk-deepseek-job")).toContainText(
    "در حال بازنویسی متن",
  );

  job = {
    ...job!,
    status: "done",
    done: 1,
    currentKey: null,
    currentTitle: null,
    step: "تمام شد",
    results: [{ key: keys.a, title: "ققنوس", ok: true }],
    finishedAt: new Date().toISOString(),
  };
  await expect(page.getByTestId("news-desk-deepseek-job")).toContainText(
    "تمام شد",
    { timeout: 10_000 },
  );
});

test("the DeepSeek card opens the debug browser on the first click", async ({
  page,
}) => {
  let launched = false;
  await signIn(page);
  await page.route("**/api/admin/deepseek/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        enabled: false,
        running: false,
        loggedIn: false,
        error: null,
      }),
    }),
  );
  await page.route("http://127.0.0.1:9223/health", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    }),
  );
  await page.route("http://127.0.0.1:9223/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        enabled: true,
        running: true,
        loggedIn: true,
        error: null,
      }),
    }),
  );
  await page.route("http://127.0.0.1:9223/launch", (route) => {
    launched = true;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        alreadyRunning: false,
        launched: true,
        port: 9222,
        path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      }),
    });
  });

  await page.goto("/admin/news");
  await expect(page.getByTestId("news-desk-deepseek")).toBeVisible();
  await expect(page.getByTestId("news-desk-deepseek-status")).toHaveText(
    "وصل نیست",
  );

  await page.getByTestId("news-desk-deepseek-connect").click();
  await expect(page.getByTestId("news-desk-deepseek-status")).toHaveText(
    "آماده",
  );
  expect(launched).toBe(true);

  const stored = await page.evaluate(() =>
    localStorage.getItem("chillichess.deepseek.bridge.v1"),
  );
  expect(stored).toContain('"url":"http://127.0.0.1:9223"');
  expect(stored).toContain('"token":""');

  await page.reload();
  await expect(page.getByTestId("news-desk-deepseek-status")).toHaveText(
    "آماده",
  );
  await expect(
    page.getByTestId("news-desk-deepseek-connect-form"),
  ).toHaveCount(0);

  await page.getByTestId("news-desk-deepseek-settings").click();
  await page.getByTestId("news-desk-deepseek-disconnect").click();
  await expect(page.getByTestId("news-desk-deepseek-status")).toHaveText(
    "وصل نیست",
  );
  expect(
    await page.evaluate(() =>
      localStorage.getItem("chillichess.deepseek.bridge.v1"),
    ),
  ).toBeNull();
});

test("clicking a news card opens this site's article page", async ({ page }) => {
  await signIn(page);
  await page.goto("/admin/news");

  const card = page.getByTestId(`news-desk-row-${keys.a}`);
  await expect(card).toBeVisible();
  await card.locator("h3").click();

  await expect(page).toHaveURL(/\/news\/[^/?#]+$/);
  await expect(page.getByTestId("news-article-page")).toBeVisible();
});

test("the article version switcher counts the original and rewritten versions", async ({
  page,
}) => {
  await signIn(page);
  await resetSeedState();
  await deleteBody(keys.a);

  const originalTitle = `Original E2E story A ${token}`;
  const previousTitle = `نسخهٔ پیشین ${token}`;
  const currentTitle = `نسخهٔ تازه ${token}`;
  const originalText = `Original English body for ${token}.`;
  const previousText = `متن نسخهٔ پیشین ${token}.`;
  const currentText = `متن نسخهٔ تازه ${token}.`;

  await writeOriginalBody(keys.a, originalTitle, originalText);

  try {
    await page.goto("/admin/news");
    await page.getByTestId(`news-desk-row-${keys.a}`).locator("h3").click();
    await expect(page.getByTestId("news-article-page")).toBeVisible();
    await expect(page.getByTestId("news-article-version-count")).toHaveText("۱");
    await expect(page.getByTestId("news-article-title")).toHaveText(originalTitle);

    const inserted = await bodyRow(keys.a, currentTitle, [
      { type: "paragraph", text: currentText },
    ]);
    expect(inserted.ok, await inserted.text()).toBe(true);
    await page.reload();
    await expect(page.getByTestId("news-article-version-count")).toHaveText("۲");
    await expect(page.getByTestId("news-article-title")).toHaveText(currentTitle);

    const patched = await patchBody(keys.a, {
      previous_title_fa: previousTitle,
      previous_blocks_fa: [{ type: "paragraph", text: previousText }],
    });
    expect(patched.ok, await patched.text()).toBe(true);
    await page.reload();
    await expect(page.getByTestId("news-article-version-count")).toHaveText("۳");
    await expect(page.getByTestId("news-article-title")).toHaveText(currentTitle);

    await page.getByTestId("news-article-version-prev").click();
    await expect(page.getByTestId("news-article-title")).toHaveText(previousTitle);
    await expect(page.getByTestId("news-article-body")).toContainText(previousText);

    await page.getByTestId("news-article-version-prev").click();
    await expect(page.getByTestId("news-article-title")).toHaveText(originalTitle);
    await expect(page.getByTestId("news-article-body")).toContainText(originalText);
    await expect(page.getByTestId("news-article-body")).toHaveAttribute("dir", "ltr");

    await page.getByTestId("news-article-version-next").click();
    await expect(page.getByTestId("news-article-title")).toHaveText(previousTitle);
    await page.getByTestId("news-article-version-next").click();
    await expect(page.getByTestId("news-article-title")).toHaveText(currentTitle);
  } finally {
    await removeOriginalBody(keys.a);
    await deleteBody(keys.a);
  }
});
