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

**The Arvan server never builds. Build the image on the laptop first, ship the image,
and let the server only load and run it.** The rule the user has asked three times
now, in these words: «اول بیلد کن، بعد ایمیجش را دیپلوی کن تا به هاست فشار نیاید». The
Arvan ekon has 2GB RAM and one core; a Next.js build on it starves the live site.

1. Build the amd64 image locally (`chillichess-web:amd64`):

   ```bash
   SUPA_URL=$(grep '^NEXT_PUBLIC_SUPABASE_URL=' .env.production | cut -d= -f2-)
   SUPA_KEY=$(grep '^NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=' .env.production | cut -d= -f2-)
   RECAPTCHA_KEY=$(grep '^NEXT_PUBLIC_RECAPTCHA_SITE_KEY=' .env.production | cut -d= -f2-)
   docker buildx build --platform linux/amd64 -f docker/web.Dockerfile \
     --build-arg NEXT_PUBLIC_SUPABASE_URL="$SUPA_URL" \
     --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$SUPA_KEY" \
     --build-arg NEXT_PUBLIC_RECAPTCHA_SITE_KEY="$RECAPTCHA_KEY" \
     --build-arg NEXT_PUBLIC_CHESS_API_BASE_URL= \
     -t chillichess-web:amd64 --load .
   ```

2. Ship the image, not the source. With a registry (none configured yet — the
   eventual path is `deploy/arvan/build-image.sh` with `IMAGE=`), push and the
   server pulls. Without one, transfer the image over SSH:

   ```bash
   docker save chillichess-web:amd64 | gzip | ssh root@193.176.243.70 \
     'gunzip | docker load && docker tag chillichess-web:amd64 chillichess-web:local'
   ```

   The laptop-to-Arvan uplink has failed a 360MB transfer once; `docker save |
   gzip` halves it, and the rsync's source side can wait for a good network — a
   tiny asset patch (`docker cp` into the running container + purge) is the
   fallback used once.
3. On the server, make sure `.env.production` has `WEB_IMAGE=chillichess-web:local`,
   then `CHESS_STACK=arvan deploy/up.sh` — with `WEB_IMAGE` set it skips the build
   and (re)starts the loaded image. Rsync the source (`deploy/sync-to-server.sh
   root@193.176.243.70`) only to keep the checkout aligned; it must not become the
   build step again.

**The site lives only on Arvan; the laptop never hosts it.** chillichess.ir is a
Cloudflare zone in DNS-only mode: the apex and `www` are plain A records to the
Arvan ekon (`193.176.243.70`, nginx on 80 and 443). Visitors connect to Arvan
directly — the Cloudflare proxy was removed because the edge is throttled or
filtered on Iranian ISPs, and without it the site only opened behind a VPN.
HTTPS on the origin is a Let's Encrypt cert at `/etc/chillichess/certs/`
(copied from `/etc/letsencrypt/live/chillichess.ir/` by the renewal hook in
`/etc/letsencrypt/renewal-hooks/deploy/`). If the record is ever re-proxied,
the site goes dark for Iranian visitors again. The laptop's cloudflared
`chilligame` tunnel once served `origin.chillichess.ir` — those ingress lines
are removed, and no chillichess ingress may return. The laptop stack
(OrbStack, `deploy/up.sh`) is for local verification only and must not face
the public internet. If `https://chillichess.ir/` ever answers from the laptop,
DNS/tunnel has drifted — fix it before anything else.

DB migrations go before the app deploy, in this order:

```bash
# 1. test locally (supabase/migrations/<new>.sql)
npm run db:local:reset && npm test
# 2. apply to the hosted project, then refresh the local dump
scripts/apply-migration.py supabase/migrations/<new>.sql   # or the Supabase MCP tools
scripts/dump-remote-schema.py && npm run db:local:reset
# 3. build on the laptop and ship the image (steps 1-3 of this section)
```

Nothing caches the home page HTML any more: the Cloudflare proxy that used to
hold it for 5 minutes is gone (DNS-only records), and nginx proxies HTML
straight through. A deploy is visible on the next load.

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

**Merge-enabled imported games move the stored rating.** `recomputeMergedRatings`
(`src/lib/sync/rating-merge.ts`) runs after a merge toggle, an import, a catch-up, a
refresh or an unlink. It takes the provider's current rating as-is — imported results
are never replayed through our Elo — keeps the site-only movement above 1200 as an
offset, and writes `profiles`, `player_category_ratings` and the `imported:` history
points through `apply_rating_merge`. The site-only baseline lives in
`player_rating_merge_adjustments`; never infer it from `profiles.rating` while the
merge is on. `scripts/recompute-merged-ratings.mts` backfills accounts that had the
toggle on before persistence existed.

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

**Browser errors are collected now, not just logged.** `src/lib/telemetry/client.ts`
posts errors, failed API calls and rage/dead clicks to `/api/telemetry`, which stores
them in `client_events`; `/admin/errors` groups them by fingerprint. The beacon is
bounded, deduplicated and fire-and-forget, and `prune_client_events` keeps 30 days via
the prune cron. A new event name must also be added to the route's `NAMES` whitelist,
or it is accepted and dropped.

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
