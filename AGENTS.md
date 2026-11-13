# AGENTS.md

Instructions for anyone working on this repository, human or otherwise.

## Test against the local Supabase stack. Never against the hosted project.

**This is the single most important rule in this file.**

The E2E suites write rooms, sessions and moves to a database. Pointed at the hosted
free-tier project, that is not a slow test suite — it is an outage. It has already
happened once and it cost five hours:

- every endpoint returned `PGRST002` with a 503, so the site was down
- PostgREST was crash-looping: 148 catalog-introspection calls per 25 seconds,
  44% of one core, on a database of 22 MB
- 348 new connections per second
- 482 games were left `active` with an expired clock, because nothing was ever
  going to close them

### Before you run anything

```bash
npm run db:local:status     # is the local stack up?
npm run db:local            # no? start it
npm run db:local:on         # point .env.local at it
npm test                    # the guard refuses to run against the hosted project
```

`npm test` fails immediately if `.env.local` points at the hosted project. That is
deliberate: the guard is the rule, this file is the explanation.

### Getting back to the hosted project

Only when you are deploying or verifying against production:

```bash
npm run db:local:off
```

The hosted values are kept in `.env.local.hosted` (git-ignored). Never commit either
file.

### The stack

`supabase start` — the official local stack: Postgres, PostgREST, GoTrue, Storage,
Realtime. It needs a container runtime; on macOS that is OrbStack.

```bash
export PATH="/Applications/OrbStack.app/Contents/MacOS/bin:$PATH"
npx supabase start
```

Its schema is `supabase/migrations/000_remote_schema.sql`, extracted from the hosted
project so the local database is the same database the site runs on. After changing
the hosted schema, regenerate it — see "Refreshing the local schema" below.

### Regenerating the local schema

The dump is generated, not hand-edited. It needs the CLI's access token, never the
database password:

```bash
npx supabase login
scripts/dump-remote-schema.py
npm run db:local:reset        # recreate the local database and apply it
```

## Deploying

**Build first, then deploy the built image — never a source-only push.** The rule the
user has asked twice now for:

1. `npm run build` (or `deploy/up.sh`, which builds the `chillichess-web:local` image
   and starts it). Verify it: `curl -s http://127.0.0.1:3000/api/health`.
2. Only then `deploy/sync-to-server.sh root@<ip>` for a server target, or
   `CHESS_STACK=arvan deploy/sync-to-server.sh` for Arvan — each of those builds on
   the server, so never treat the rsync alone as "deployed".

DB migrations go before the app deploy, in this order:

```bash
# 1. test locally (supabase/migrations/<new>.sql)
npm run db:local:reset && npm test
# 2. apply to the hosted project, then refresh the local dump
scripts/apply-migration.py supabase/migrations/<new>.sql   # or the Supabase MCP tools
scripts/dump-remote-schema.py && npm run db:local:reset
# 3. build and deploy the image (step 1 of this section)
```

Cloudflare edge-caches the home page HTML for 5 minutes (a Cache Rule in zone
`chillichess.ir`; the HTML carries no per-user data — all personalization is
client-side). After a deploy, returning visitors can see the old page for up to
5 minutes; purge the cache for `https://chillichess.ir/` if a change must land
immediately. Building the image on the server is not viable either — 2GB RAM,
and the uplink from the laptop has been too slow for a 360MB image transfer; a
tiny asset patch (`docker cp` into the running container + purge) is the
fallback used once, with the full-image deploy to follow when the network
allows.

Migration file names must have unique numeric prefixes — the CLI derives
`supabase_migrations.version` from the prefix and `001_a.sql` vs `001_b.sql` collide
and break `supabase db reset`. Date-prefixed names (`YYYYMMDD_topic.sql`) avoid this.

## Other things that will bite you

**`prune_abandoned_rooms` deletes rows; `close_stale_games` closes them.** A game that
ran out of time is a result, and results are history. Use the second one.

**Bot games have no clock.** `clocksAfterMove` returns the stored times untouched and
`settleExpiredTimeout` returns before reading them, so a bot game's `time_control_ms`
is a column value and never a deadline. Any logic that infers "this game is over
because its clock ran out" is wrong for `opponent_is_bot = true`, and has been wrong
before in exactly that way.

**`playerId` is minted per room.** `createRoom` calls `randomUUID()` every time, so
there is no player identity to find a player's games by. `game_sessions.client_id` is
the only identity that survives a reload.

**Bot games are resumed, not restarted.** `/api/chess/bot-games/open` lists this
browser's unfinished bot games and the ladder offers them back, because nothing was
lost by closing the tab. Choosing another opponent closes the previous game.

**`.next` goes stale and silently serves old code.** It has twice made a change look
like it "did not happen" — including a function that was never called looking exactly
like a function that was never wired up. When a change you can see in the file appears
not to run:

```bash
lsof -ti:3001 | xargs kill -9; rm -rf .next && npm run dev
```

**Do not swallow errors that look harmless.** `closePreviousBotGames` returned 0 on
failure for a while, which was indistinguishable from never being called. If something
must not stop the request, log it.

**Run suites one at a time.** `playwright.config.ts` sets `workers: 1` because they
share one database. A suite that walks away from a held request leaves a transaction
open; `tests/e2e/room-cleanup.ts` is what stops those accumulating.

**Never discard uncommitted changes — this has already cost a day of UI work.**
`git checkout -- <file>`, `git restore`, `git restore --source=... <file>` and
`git clean` all delete work the user has done and not yet committed. Running them on
`src/components/home/home-shell.tsx` once destroyed hours of real UI work, and it
could only be rescued hours later from a hot-update chunk inside `.next`. Before any
command that can throw files away, ask the user explicitly. To save work, snapshot it:

```bash
npm run snapshot                # stages everything (nothing is discarded) and commits
npm run snapshot -- "message"   # snapshot with a message
```

Run it at the end of any session that changed files, and before starting anything
risky. It only ever adds; ignored files (`.env*.local`, `/engine`) stay out.

**Build is currently broken on files unrelated to any change**: the test files under
`src/components/__tests__` and the anti-cheat `*.probe.ts` entry points, plus stale
generated types for `white_deviation` / `black_deviation`. `tsc --noEmit` and
`next lint` are the checks that currently pass. Do not read a failing `npm run build`
as something you broke.

## Conventions

- No comments that restate the code. A comment earns its place by explaining *why* —
  what breaks otherwise, what was tried, what the number means.
- `console.info`/`console.warn` in the chess room are deliberate breadcrumbs; they
  have been load-bearing more than once.
- Tests that need a database skip when it is unavailable
  (`tests/e2e/data-api-guard.ts`) rather than failing. That is why a wall of identical
  timeouts never appears.
