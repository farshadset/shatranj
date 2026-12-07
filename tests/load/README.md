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

Between actions the script sleeps for a random 2–5 seconds. When
`PROFILE_USERNAMES` lists several seeded profiles, each visit picks one at
random so all requests do not hit the same row and the same warm cache.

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

## Seed read-only targets

The targets need a rating and category history, otherwise the profile-rating
route returns an empty row and the test is not representative.

```bash
./tests/load/seed.sh
```

This only writes to a local database. It upserts 24 profiles
(`loadtest_target`, `loadtest_target_2` … `loadtest_target_24`), each with a
rating and 45 days of history in every category. It is safe to run again, and
it prints the `PROFILE_USERNAMES` value to paste into the run command.

## Run

```bash
# all three rates, 2 minutes each
BASE_URL=http://127.0.0.1:3001 \
PROFILE_USERNAMES=loadtest_target,loadtest_target_2,loadtest_target_3 \
./tests/load/run.sh

# one rate
BASE_URL=http://127.0.0.1:3001 PROFILE_USERNAME=loadtest_target TARGET_RPS=10 \
  DURATION=2m k6 run tests/load/visitor.js

# correctness mode: read and validate every response body at a low rate
BASE_URL=http://127.0.0.1:3001 PROFILE_USERNAMES=... BODY_CHECKS=1 \
  DURATION=1m ./tests/load/run.sh 10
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
| `PROFILE_USERNAME` | `loadtest_target` | one seeded public profile |
| `PROFILE_USERNAMES` | empty | comma-separated profiles; one is picked per visit |
| `TARGET_RPS` | `10` | HTTP requests per second |
| `DURATION` | `2m` | per-rate test duration |
| `BODY_CHECKS` | `0` | `1` reads and validates response bodies (use at low RPS) |
| `MONITOR` | `1` | `0` disables the CPU/RSS/DB resource sampler |
| `SAMPLE_MS` | `2000` | resource sample interval |
| `MONITOR_DOCKER` | `1` | `0` skips `docker stats` for the local Supabase containers |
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
- body-check failures when `BODY_CHECKS=1`
- `actualRequestRate` is the load window; `k6MeasuredRateIncludingGracefulStop`
  is counted by k6 over the whole run including `gracefulStop`, so it is lower
  by design

The resource sampler writes `<rate>rps-resources.json` next to it:

- server process CPU (`ps` cputime deltas, so it is not a lifetime average) and RSS
- `pg_stat_activity` active/total/waiting connection peaks
- `docker stats` CPU/memory peaks for `supabase_db_*` and `supabase_rest_*`

After the loop, `summarize.mjs` prints the latency, CPU, RSS and database
columns in one Markdown table and exits non-zero if any rate failed. Set
`RAW_JSON=1` to also keep the full per-request k6 JSON (large above 100 RPS).

## Thresholds

```
http_req_duration: p(95) < 500ms, p(99) < 1000ms
http_req_failed:   rate < 1%
```

A threshold failure is a result, not a script error: k6 exits `99`. The runner
stops before the next rate by default. This is intentional; do not climb to 100
RPS after 10 RPS has already failed. Climbing past the knee on purpose is a
different run: set `CONTINUE_ON_FAIL=1` and keep `KEEP_REPORTS=1`.

## How to read this test

This is a **read-only API/SSR capacity test**, not a full browser test. It does
not execute JavaScript, load images/fonts/models, open the chess doorbell, or
send any write. That makes it safe to repeat and useful for finding the
database/API ceiling, but it will not catch client-side regressions.

The profile-rating route is the expensive part: it reads the profile row, then
calls category-rating, rating-history, and profile-view RPCs. Those three are
now issued in parallel (they all depend only on the rating key), so the route
costs two sequential database waits instead of four. The club overview likewise
runs the list, member, rating and leader reads together.

Two caveats that make results optimistic:

- `responseType: 'none'` throws the body away, so `0.00%` means "no HTTP error",
  not "the body was correct". Run `BODY_CHECKS=1` at 10 RPS once to cover that.
- Profiles are seeded and reused; a production visit hits a colder, wider set of
  rows. `PROFILE_USERNAMES` rotates 24 of them, which is better than one but
  still not a cold cache.
- The seeded club ranking has one club with one member. `/api/clubs` can read up
  to 300 clubs plus their members and leaders, so on a site with a real
  leaderboard that step costs more than it does here.

The interesting numbers are relative, not absolute. On the local production
build (2-minute runs except 1000, 24 profiles, all resources sampled):

| RPS | p95 | p99 | Node CPU peak | RSS peak | Postgres CPU peak | PostgREST CPU peak | Result |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 10 (body checks) | 16ms | 18ms | 18% | 144MB | 5% | 3% | PASS |
| 50 | 15ms | 17ms | 36% | 152MB | 9% | 10% | PASS |
| 100 | 15ms | 20ms | 49% | 171MB | 40% | 15% | PASS |
| 200 | 15ms | 34ms | 57% | 194MB | 12% | 24% | PASS |
| 500 | 11ms | 48ms | 70% | 345MB | 19% | 24% | PASS |
| 800 | 13ms | 36ms | 90% | 386MB | 24% | 33% | PASS |
| 1000 | 1451ms | 5196ms | 137% | 752MB | 40% | 513% | FAIL |

Body checks at 10 RPS read all 1223 response bodies: 0 failed.

The knee is between 800 and 1000 HTTP RPS (~133 and ~167 visits/s). At 800 the
server still has headroom; at 1000 PostgREST is saturated (its pool is 10
connections, CPU at 513%) and 1.96% of requests fail while Node's tail grows to
seconds. That is a laptop with the database on `127.0.0.1`; it says nothing
about Arvan, where nginx, TLS, the 2 vCPU/2GB limit and network latency are in
the path. Use a staging origin with its own database and the shipped image for
that question.

The parallel-RPC change is measurable on this harness. The same 500 RPS run on
the previous build (both warm, same profiles) had p99 220ms, Node CPU peak 98%
and profile-rating/leaderboard-api p99 of 450/403ms. After issuing the
independent reads together: p99 48ms, Node CPU peak 70%, and 59/32ms on those
two steps.

The runner deletes old `*-summary.json` / `*-raw.json` / `*-resources.json`
files in the report directory before a new run so the table only reflects that
run. Set `KEEP_REPORTS=1` to keep history.
