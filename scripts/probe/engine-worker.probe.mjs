/**
 * Probes the engine in a real browser worker — the one place its Emscripten
 * integration actually lives.
 *
 * Serves `public/engine/` statically and tries every way of starting the glue as
 * a worker, reading back which one answers `uciok` and then finishes a search.
 */
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(process.cwd(), "public", "engine");
const probeRoot = resolve(process.cwd(), "scripts", "probe");
const FILES = [
  ["_probe.html", probeRoot],
  ["_shim.js", probeRoot],
  ["stockfish-19-lite-single.js", root],
  ["stockfish-19-lite-single.wasm", root],
];
const contents = new Map(
  await Promise.all(FILES.map(async ([name, dir]) => [name, await readFile(join(dir, name))]))
);

const server = createServer((req, res) => {
  const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  const name =
    pathname === "/" ? "_probe.html" : pathname.replace(/^\/engine\//, "").replace(/^\/+/, "");
  const body = contents.get(name);
  if (!body) {
    res.writeHead(404);
    res.end("no");
    return;
  }
  if (name.endsWith(".wasm")) res.writeHead(200, { "content-type": "application/wasm" });
  else if (name.endsWith(".js")) res.writeHead(200, { "content-type": "text/javascript" });
  else res.writeHead(200, { "content-type": "text/html" });
  res.end(body);
});
await new Promise((resolve) => server.listen(0, resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const page = await browser.newPage();
page.on("console", (msg) => console.log(`[page ${msg.type()}]`, msg.text()));
page.on("worker", (worker) => {
  console.log("[worker] url", worker.url());
  worker.on("close", () => console.log("[worker] closed"));
});
await page.goto(url);
await page.waitForFunction(() => document.title === "probe-done", { timeout: 120000 });
const probe = await page.evaluate(() => window.__probe);
console.log(JSON.stringify(probe.results, null, 2));
if (probe.results.filter((entry) => entry.state === "ok").length === 0) {
  console.error("no worker variant completed a search");
  console.error(JSON.stringify(probe.lines, null, 2));
  process.exit(1);
}
await browser.close();
server.close();
