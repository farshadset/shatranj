# Realtime Chess Arena

A high-performance full-stack realtime chess web app with:

- **Next.js frontend** (UI and pages)
- **Go backend** (realtime chess API + SSE)

## Features

- Realtime room-based multiplayer using Server-Sent Events (SSE)
- Create / join game rooms with shareable links
- Legal move validation and game-state engine (checkmate, draw, timeout, resignation)
- Built-in chess clocks with configurable base time + increment
- Live move list, last-move highlight, and player status panels
- Responsive board UX with clean dark theme

## Tech Stack

- **Frontend**: Next.js 14, React 18, TypeScript, Tailwind CSS
- **Backend**: Go 1.22+ (`go-server/`) using `github.com/notnil/chess`
- **Realtime transport**: SSE (`text/event-stream`)
- **Process manager**: PM2 (two processes: web + api)
- **Reverse proxy**: Nginx

## Quick Start (local)

Install JS dependencies:

```bash
npm install
```

Fetch the Maia model and the ONNX Runtime (see [Maia bot](#maia-bot) — without
these the app runs but the bot never moves):

```bash
npm run model:quantize   # builds public/models/maia3-int8.onnx; needs Python
npm run assets:fetch
```

Run frontend:

```bash
npm run dev
```

Run Go API in another terminal:

```bash
npm run go:run
```

Frontend: `http://localhost:3000`  
Go API: `http://localhost:4000`

## Environment

Copy template:

```bash
cp .env.example .env.production.local
```

Important vars:

```bash
PORT=3000
NEXT_PUBLIC_CHESS_API_BASE_URL=https://api.your-domain.ir

GO_CHESS_PORT=4000
CHESS_STORE_MODE=memory
CHESS_ROOM_STORE_MAX_ROOMS=500
CHESS_ROOM_STORE_TTL_MS=21600000
```

## API Surface (Go backend)

- `POST /api/chess/rooms` — create room
- `GET /api/chess/rooms/:roomId` — get latest snapshot
- `POST /api/chess/rooms/:roomId/join` — join as player or spectator
- `POST /api/chess/rooms/:roomId/move` — submit move
- `POST /api/chess/rooms/:roomId/resign` — resign game
- `GET /api/chess/rooms/:roomId/events` — subscribe to realtime events (SSE)
- `GET /api/health` — health and runtime details

## Deployment (ParsPack Startup)

Ready deployment artifacts:

- `ecosystem.config.cjs`
- `deployment/parspack/nginx-realtime-chess.conf`
- `deployment/parspack/DEPLOYMENT.md`
- `deployment/parspack/bootstrap.sh` (one-command Ubuntu bootstrap)
- `deployment/parspack/docker-bundle.sh` (build/export Docker offline bundle)
- `docker-compose.yml` + `docker/*` (web/api/gateway containers)

For your current testing target (around 10 concurrent users), this architecture is suitable on a modest VPS.

## Docker offline bundle (for Iran-access VPS)

When your server cannot access international registries, build/export Docker images on your local machine:

```bash
bash deployment/parspack/docker-bundle.sh
```

This creates `docker-dist.tar.gz`. Upload to server and run:

```bash
tar -xzf docker-dist.tar.gz
cd docker-dist
bash run-on-server.sh
```

## Maia bot

The bot opponent is Maia, a neural network that predicts the move a human of a
given strength would play. It is a single forward pass per move, so it plays like a
person rather than like an engine told to lose.

### Model assets are not in version control

Four binaries are required and all four are fetched rather than vendored:

| Path | Size | Source |
| --- | --- | --- |
| `public/models/maia3.onnx` | 45MB | Maia weights, GPL-3.0-or-later |
| `public/models/maia3-int8.onnx` | 25MB | **built here** — see below |
| `public/ort/ort-wasm-simd-threaded.wasm` | 11MB | copied from `onnxruntime-web` |
| `public/ort/ort-wasm-simd-threaded.asyncify.wasm` | 25MB | copied from `onnxruntime-web` |

`npm run assets:fetch` places the ones it can. The runtime is copied out of
`node_modules` so its version always matches the installed package; pointing at a
hand-pinned URL would let the two drift apart. The `asyncify` pair is the WebGPU
runtime — note the name, not `jsep`, which is what older onnxruntime releases called
it and which 404s against 1.23.

The model is deliberately not committed. Git keeps every version of a file
permanently, so vendoring it would put both its weight and its GPL-3.0 licence
into this repository forever, and a copyleft obligation does not go away by being
indirectly redistributed.

If the assets are missing the app still builds and every other feature works, but
games against the bot show a board the opponent never moves on. All four paths are
served with a one-year immutable cache header, since they change only when the app
does — see `next.config.js`.

### The int8 model is built, not fetched

**Run `npm run model:quantize` before `npm run assets:fetch` on any machine that
deploys.** The other three binaries are copies; this one is this repository's own
quantization of the float16 weights, so there is nothing upstream to fetch it from
and `assets:fetch` will stop with a `MISSING` line for it.

It needs Python: `pip install onnx onnxruntime==1.23.2 chess`. The pin matters — a
newer quantizer writes graphs the shipped runtime will not load. If the machine has
no Python, set `MAIA_INT8_MODEL_URL` to a copy built elsewhere instead.

Skipping it is not a broken deploy. The engine falls back to the float16 weights on
the CPU and the bot plays, just 20MB larger and slower to load than it needs to be.
`assets:fetch` reports the miss and exits non-zero so it cannot pass unnoticed.

What the step buys, measured over 150 positions at ratings 1100–1900:

| | size | same move | mean policy TVD |
| --- | --- | --- | --- |
| float16 | 45.7MB | — | — |
| int8 | 25.1MB | 98% | 0.030 |

The script prints those numbers and refuses to call the build shippable outside
them, so a change to the weights that genuinely costs the bot its strength shows up
as a failing command rather than as a weaker opponent nobody notices.

### Which weights a player downloads

The engine asks the device once whether it has a GPU and picks accordingly, so a
player downloads one model and never the other:

- **WebGPU** — the float16 weights. A GPU reads them natively and the forward pass
  is fast enough that the bot feels like it is thinking.
- **CPU** — the int8 weights. 25MB instead of 45MB, and what a CPU should be asked
  to read.

Measured in headless Chromium on an M-series Mac, per move: 47–138ms on the GPU
path, 118–243ms on the CPU path.

### Strength levels

Maia takes a rating as an input, so one model covers every level. The levels are
1100 / 1300 / 1500 / 1700 / 1900, the band the model was trained on.

The strength is stored on the game row (`games.bot_rating`) and read back by the
client, rather than resolved in the browser. That is what keeps the rating shown on
the board and the rating passed to the model as the same number; a client-side
value would let the two disagree, and would not survive a reload or a shared link.

`npm run bot:calibrate` measures what each level actually achieves, by playing it
against a ladder of handicapped Stockfish opponents. The ladder is what makes the
number meaningful — a score against one unknown opponent does not translate to an
Elo. Re-run it after changing the level list, and treat the output as a measurement
with a confidence interval rather than as an exact figure.

### Anti-cheat

**Read this before trusting anything in `src/lib/chess/anti-cheat`.** The system is
disarmed and, as it stands, could not warn a player even if it were armed. That is a
statement about the current state, not a plan, and it is stated here because the code
gives the opposite impression: `SignalSet` has six keys and `detectSignals` returns six
booleans, so it reads as a working six-signal detector.

Run `npm run anti-cheat:status` for the current state against the live database.

What is actually there:

| signal | state |
| --- | --- |
| `playedAboveLevel` | enabled and validated. Compares a game to the player's own history. |
| `newAccount` | enabled, never validated. Describes the account, not the play. |
| `timeIgnoresComplexity` | enabled, never validated. Produced no data when measured. |
| `steadyThinking` | disabled. Cannot be calibrated from the available data. |
| `engineLikeAccuracy` | disabled. Does not separate. |
| `bimodalPlay` | disabled. Does not separate. |

Only `playedAboveLevel` is backed by measurement, and it stays silent until a player has
`min_baseline_samples` games on record (currently 5). Two of the three enabled signals
must agree before anything is said, and one of those cannot currently reach a decision,
so the warning path is unreachable. `thresholds.probe` checks that this has not been
quietly loosened.

#### What real games established

These were measured against real player-games with logged cheating, not against the
synthetic corpus in `calibrate.ts`:

- An **absolute** quality threshold is chance, not caution. At one fixed cut, a quarter
  of honest games and a quarter of cheating games were flagged.
- A threshold no player can reach is **dead**, not safe. Two of the original thresholds
  sat outside the range human play produces at all, and the detector reported zero
  detections while appearing to work.
- **Only the within-player comparison separated.** Judging a game against the player's
  own history, rather than against a fixed level, is the one approach the data supports.
- Honest players already take the engine's first choice about **35%** of the time, so
  engine agreement has far less power than it is usually assumed to.
- **Think time does not track legal move count at all.** Across 19,203 real three-minute
  games the median correlation is 0.01 and half of honest games are negative. Human
  think time in a no-increment game is set by tension and by the clock, not by how many
  moves exist.

The synthetic corpus in `calibrate.ts` is retained for exercising the pipeline, but it
must not be used to justify a threshold: it draws each simulated player's own moves from
the engine's own move list, so honest and assisted play overlap by construction.

#### Why the three disabled signals are off

Not because they were judged too noisy, but because no measurement has shown they
separate anything, and the only corpus available records timing while displaying the
engine's move on screen, which contaminates the very thing it would measure. Re-enabling
any of them requires games from this application with unprompted timing, which is why
the activation gate demands clean games first.

#### Reading the code

`capability.ts` states the above in one place, and both this section and `status.ts` are
written from it, so the documentation and the running system cannot drift apart.
