import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(process.cwd(), "public");
const server = createServer(async (req, res) => {
  const path = req.url.split("?")[0].split("#")[0];
  try {
    const body = await readFile(join(root, path === "/" ? "engine/_probe.html" : path.slice(1)));
    if (path.endsWith(".wasm")) res.writeHead(200, { "content-type": "application/wasm" });
    else if (path.endsWith(".js")) res.writeHead(200, { "content-type": "text/javascript" });
    else res.writeHead(200, { "content-type": "text/html" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("no");
  }
});
await new Promise((r) => server.listen(0, r));
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);

await page.evaluate(async () => {
  window.__out = { info: [], multipv: 0, ok: false };
  const out = window.__out;
  const w = new Worker('/engine/stockfish-19-lite-single.js');
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('uci timeout')), 40000);
    w.onmessage = (e) => {
      if (String(e.data).startsWith('uciok')) { clearTimeout(t); resolve(); }
    };
    w.postMessage('uci');
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('search timeout')), 60000);
    w.onmessage = (e) => {
      const line = String(e.data);
      if (line.startsWith('info')) {
        out.info.push(line.slice(0, 160));
        const m = line.match(/ multipv (\d+)/);
        if (m) out.multipv = Math.max(out.multipv, Number(m[1]));
      }
      if (line.startsWith('bestmove')) { clearTimeout(t); out.ok = true; resolve(); }
    };
    w.postMessage('setoption name MultiPV value 4');
    w.postMessage('position fen r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
    w.postMessage('go depth 12');
  });
  await w.terminate();
});
const out = await page.evaluate(() => window.__out);
console.log(JSON.stringify({ ok: out.ok, multipv: out.multipv, depth12: out.info.filter(l => l.includes('depth 12')) }, null, 1));
await browser.close();
server.close();
process.exit(0);
