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

## The laptop's VPN is toggled by hand. Ask for the right state.

The server and the site are domestic; the build toolchain is foreign. The two halves
need opposite VPN states, and getting it wrong looks like an outage:

- **VPN on** (the user turns it on): `npm install`, `docker build` /
  `deploy/arvan/build-image.sh` (base images come from Docker Hub), Playwright
  browser downloads, anything reaching GitHub. With the VPN off, Docker Hub answers
  `403 Forbidden` from an Iranian address.
- **VPN off**: `ssh root@193.176.243.70`, `deploy/sync-to-server.sh`,
  `deploy/arvan/verify.sh`, curling `https://chillichess.ir`, and ArvanCloud panel
  or API calls. With the VPN on, the server accepts TCP on 22/80/443 but never sends
  a byte — no SSH banner, no HTTP response, while `ping` still replies. That is the
  VPN swallowing the traffic, not a dead server: check `ping` first and ask the user
  to turn the VPN off before concluding anything about the server.

A deploy needs both states in one sitting: build the image with the VPN on, then ask
for it to be turned off to ship and verify. When in doubt, ask the user to toggle and
say which state you need and why.

**The site must be reachable from inside Iran and outside it.** Nothing may be fetched
from a foreign-only service at runtime (no CDN fonts, no third-party scripts, no
external API on page load); everything lives in the image. A working site from the
laptop proves little — verify with the VPN off (the domestic path) and remember the
friend-in-Iran reports are the other half of the picture.

## Deploying

**The Arvan server never builds. Build the image on the laptop first, ship the image,
and let the server only load and run it.** The rule the user has asked three times
now, in these words: «اول بیلد کن، بعد ایمیجش را دیپلوی کن تا به هاست فشار نیاید». The
Arvan ekon has 2 vCPU and 2GB RAM; a Next.js build on it starves the live site.

1. Build the amd64 web and gateway images locally:

   ```bash
   deploy/arvan/build-image.sh --local
   ```

   This makes `chillichess-web:amd64` and `chillichess-gateway:amd64`. The gateway
   image carries nginx plus the precompressed `/models`, `/ort` and `/engine` files
   under `/srv/assets`, so those tens of megabytes are served without touching Node.
   A registry build (`IMAGE=... deploy/arvan/build-image.sh`) pushes both a web tag
   and a matching `<repo>-gateway:<tag>`.

2. Ship the images, not the source:

   ```bash
   docker save chillichess-web:amd64 chillichess-gateway:amd64 | gzip | ssh root@193.176.243.70 \
     'gunzip | docker load && docker tag chillichess-web:amd64 chillichess-web:local \
      && docker tag chillichess-gateway:amd64 chillichess-gateway:local'
   ```

   The laptop-to-Arvan uplink has failed a 360MB transfer once; `docker save |
   gzip` halves it, and the rsync's source side can wait for a good network — a
   tiny asset patch (`docker cp` into the running container + purge) is the
   fallback used once.
3. On the server, make sure `.env.production` has
   `WEB_IMAGE=chillichess-web:local` and `GATEWAY_IMAGE=chillichess-gateway:local`,
   then `CHESS_STACK=arvan deploy/up.sh`. It refuses to continue without
   `WEB_IMAGE`, and the Arvan compose file has no `build:` section at all. Rsync the
   source (`deploy/sync-to-server.sh root@193.176.243.70`) only to keep the checkout
   aligned; it must not become the build step again.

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

**The club flag pole must always end exactly on the members box.** In
`src/components/clubs/club-detail-page.tsx` the pole is a stretched strip whose height
is a calc that cancels its negative top margin and adds everything between the header
row and the members box's top edge: nothing below `lg` (the members heading is
`hidden lg:flex` and the royale wrapper has no top margin on mobile), and 64px at `lg`
(24px wrapper margin + 28px heading row + 12px heading margin), divided by the 1.1356
scale. The pole tip must touch the box, never overlap it and never leave a gap. So any
change to the heading's visibility, the heading margin, or the margins around the
members box must change the calc in the same commit — and vice versa. The page is
locked to `theme = 'royale'`; the non-royale branch adds `mt-8` to its section, so
enabling another theme needs a matching offset or the pole will fall short by 32px.
Verify by measuring, not by eye: `pole.getBoundingClientRect().bottom` must equal
`[data-club-layer="members-card"]`'s `top` at 390px, 700px and 1280px.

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
npm run dev:fresh      # stops the listener on :3001, removes .next, starts dev
npm run dev:doctor     # reports server CPU/RSS and .next size without touching them
```

A dev server left running for days can also wedge its webpack watcher. On 2026-12-05
the process sat at 120-180% CPU in `fs.readdir` with no request in flight, and warm
pages queued behind it: `/` took 2.9s and `/bot` 10.9s, against 111ms and 28ms after a
clean restart. `dev:doctor` is the quick check; `dev:fresh` is the fix.

**A long-lived request needs its own timeout and its own visibility rule.** In
`deploy/arvan/nginx.conf`, `/api/sync/jobs` is the only route allowed to hold an
upstream socket for half an hour (the cron import); the analyse, prune, bot-stars and
room-analysis and history-analysis routes get six minutes, the live review three,
every other API call 120 seconds and every page 60. A new route that legitimately
outlives that gets its own exact `location =` (or a regex for a dynamic path); never
raise the `/api/` blanket again. In the browser, polling goes through `src/hooks/use-visible-poll.ts`,
and the chess doorbell (`subscribeToRoom`) folds its held request while its tab is
hidden while keeping the short poll that proves the seat is alive. The classroom
doorbell is the exception: its 15-second answer is the participant heartbeat, and a
hidden tab that stopped it would be pruned after two minutes.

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

**Build passes now.** `npm run build` completed on 2026-12-05 (with
`ALLOW_LOCAL_SUPABASE_BUILD=1`, because this checkout points at the local stack). The old note about
`src/components/__tests__` was stale: `tsconfig.json` excludes that directory, so
neither `next build` nor `tsc --noEmit` typechecks those tests. `tsc --noEmit` and
`npm run lint` (ESLint flat config; `next lint` was removed in Next 16) pass with
warnings. eslint-config-next@16 pulls in eslint-plugin-react-hooks v7, whose new
`set-state-in-effect`, `refs`, `purity`, `immutability`, `preserve-manual-memoization`
and `use-memo` rules are kept at warn in `eslint.config.mjs` for now. A failing build
is a change, not the baseline.

## Conventions

- No comments that restate the code. A comment earns its place by explaining *why* —
  what breaks otherwise, what was tried, what the number means.
- `console.info`/`console.warn` in the chess room are deliberate breadcrumbs; they
  have been load-bearing more than once.
- Tests that need a database skip when it is unavailable
  (`tests/e2e/data-api-guard.ts`) rather than failing. That is why a wall of identical
  timeouts never appears.
- Every user-writable string that other people can see (chat, usernames, player names,
  club names and descriptions, classroom names and titles) goes through
  `src/lib/moderation/chat-filter.ts` on the server. A new field that skips it is a new
  way to publish what the list exists to stop: add the call site to the list at the top
  of that file and a case to `tests/e2e/chat-filter-pure.spec.ts`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
