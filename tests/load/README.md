# Visitor load test (k6)

Measures the read-only capacity of an **anonymous visitor** who opens the home
page, looks at another player's profile, checks the club ranking, and leaves.
No game, login, WebSocket, or write request is part of the flow.

**Run it against localhost or a staging stack with its own test database. Never
against the production site.** `visitor.js` refuses the known production hosts
(`chillichess.ir`, `www.chillichess.ir`, `193.176.243.70`) and refuses any
non-local host unless `ALLOW_NON_LOCAL=1` is set explicitly.

## What one visit does

The pages are client components, so a plain page GET returns the shell. The
database work happens in the APIs the browser calls after hydration. The script
requests both so the test measures the real read path:

1. `GET /` — home page
2. `GET /profile/<PROFILE_USERNAME>` — profile page
3. `GET /api/profile?action=friends&username=<PROFILE_USERNAME>&viewer=loadtest_visitor` — profile facts
4. `GET /api/profile/rating?username=<PROFILE_USERNAME>` — rating cards and history (the heaviest read)
5. `GET /clubs` — club ranking page (there is no separate player leaderboard route)
6. `GET /api/clubs` — club ranking data

Between actions the script sleeps for a random 2–5 seconds.

`/clubs/war` is deliberately not used: its GET calls `getWarState`, which can
create or advance war rows. This test stays read-only.

## RPS is HTTP requests per second, not k6 iterations

One visit is six HTTP requests. k6's `constant-arrival-rate` counts iterations,
so the script sets:

```
iterations/minute = TARGET_RPS * 60 / 6
```

`TARGET_RPS=10` means roughly 10 HTTP requests/s, not 10 visits/s. If you
wanted 100 visits/s the server would see roughly 600 HTTP requests/s, which is
a different and much more aggressive test. Do not silently change this
denominator; update `REQUESTS_PER_ITERATION` if the flow changes.

## Prerequisites

```bash
brew install k6                 # macOS; on Linux use your package manager
npm run db:local:status         # must say LOCAL
npm run db:local                # start the local stack if it is down
npm run dev                     # or a production build on another port
```

## Seed a read-only target

The target needs a rating and category history, otherwise the profile-rating
route returns an empty row and the test is not representative.

```bash
./tests/load/seed.sh
```

This only writes to a local database. It upserts `loadtest_target` and 45 days
of history in each category. It is safe to run again.

## Run

```bash
# all three rates, 2 minutes each (the requested test)
BASE_URL=http://127.0.0.1:3001 PROFILE_USERNAME=loadtest_target ./tests/load/run.sh

# one rate
BASE_URL=http://127.0.0.1:3001 PROFILE_USERNAME=loadtest_target TARGET_RPS=10 \
  DURATION=2m k6 run tests/load/visitor.js
```

For a staging host:

```bash
BASE_URL=https://staging.example.com \
ALLOW_NON_LOCAL=1 \
PROFILE_USERNAME=loadtest_target \
./tests/load/run.sh
```

Allowlist the test machine's IP in the WAF before the first run, otherwise the
error rate measures the WAF, not the application.

Useful environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `http://127.0.0.1:3001` | target origin |
| `PROFILE_USERNAME` | `loadtest_target` | seeded public profile |
| `TARGET_RPS` | `10` | HTTP requests per second |
| `DURATION` | `2m` | per-rate test duration |
| `ALLOW_NON_LOCAL` | `0` | required for a staging hostname |
| `RAW_JSON` | `0` | `1` also writes k6's full JSON stream |
| `CONTINUE_ON_FAIL` | `0` | `1` continues after a failed rate |
| `REPORT_DIR` | `tests/load/reports` | output directory |

## Output

Each run writes `tests/load/reports/<rate>rps-summary.json` with:

- actual request count and request rate
- p95/p99 latency and error rate
- each threshold's pass/fail
- overall pass/fail

After the loop, `summarize.mjs` prints a Markdown table and exits non-zero if
any rate failed. Set `RAW_JSON=1` to also keep the full per-request k6 JSON
(large at 100 RPS).

## Thresholds

```
http_req_duration: p(95) < 500ms, p(99) < 1000ms
http_req_failed:   rate < 1%
```

A threshold failure is a result, not a script error: k6 exits `99`. The runner
stops before the next rate by default. This is intentional; do not climb to 100
RPS after 10 RPS has already failed.

## How to read this test

This is a **read-only API/SSR capacity test**, not a full browser test. It does
not execute JavaScript, load images/fonts/models, open the chess doorbell, or
send any write. That makes it safe to repeat and useful for finding the
database/API ceiling, but it will not catch client-side regressions.

The profile-rating route is the expensive part: it reads the profile row and
calls category-rating, rating-history, and profile-view RPCs. At 100 HTTP RPS
that is roughly 400 database round trips per second before the other endpoints.
On a 2 vCPU / 2 GB origin with a remote database, treat 100 RPS as a stress
ceiling, not a safe production load. Start at 10, verify the database's CPU and
connection count, then decide whether 50 is justified. A browser-level smoke
test at low concurrency is the better tool for checking how the page feels.

The runner deletes old `*-summary.json` / `*-raw.json` files in the report
directory before a new run so the table only reflects that run. Set
`KEEP_REPORTS=1` to keep history.
