#!/usr/bin/env bash
# Refuse to run against the hosted database.
#
# The E2E suites create rooms, sessions and moves. Against the hosted free-tier
# project that is an outage, not a slow test run: it has taken the Data API down
# for five hours with PGRST002, pinned a core at 90%, and left 482 games open
# with an expired clock. This script makes that a refusal rather than a rule
# somebody has to remember.
#
# Called by `npm test` and `npm run test:e2e`. To work against the hosted project
# deliberately — deploying, or checking production — run the suites with
# `SKIP_HOSTED_DB_GUARD=1`, or point .env.local at it with `npm run db:local:off`.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ "${SKIP_HOSTED_DB_GUARD:-}" = "1" ]; then
  echo "hosted-database guard skipped by SKIP_HOSTED_DB_GUARD=1 — the tests WILL hit the hosted project"
  exit 0
fi

URL="$(sed -n 's/^SUPABASE_URL=//p' .env.local 2>/dev/null | tr -d '"' | head -1)"
PROJECT_URL="$(sed -n 's/^NEXT_PUBLIC_SUPABASE_URL=//p' .env.local 2>/dev/null | tr -d '"' | head -1)"

for value in "$URL" "$PROJECT_URL"; do
  # Matched on the host with any port: the patterns below anchor on the host, and a
  # value like `http://127.0.0.1:54321` neither starts with `127.0.0.1` nor equals it
  # once the port is still attached.
  host="${value#*://}"
  host="${host%%/*}"
  case "$host" in
    ""|127.0.0.1|127.0.0.1:*|localhost|localhost:*|0.0.0.0|0.0.0.0:*|\[::1\]|\[::1\]:*) ;;
    *)
      cat >&2 <<EOF

Refusing to run: .env.local points at the hosted Supabase project ($value).

The tests write rooms to whatever database they are given. Against the hosted
project that has taken the whole Data API down before — PGRST002 and 503 on
every endpoint, a PostgREST backend crash-looping, and hundreds of games left
open with an expired clock.

Point this checkout at the local stack instead:

  npm run db:local:status   # is it up?
  npm run db:local           # start it if not
  npm run db:local:on        # point .env.local at it

See AGENTS.md.

To go to the hosted project on purpose (deploying, or verifying production):

  npm run db:local:off
  SKIP_HOSTED_DB_GUARD=1 npm test

EOF
      exit 1
      ;;
  esac
done

# Local, so say so. A test run that quietly stops being a local run is the failure
# mode this file exists to prevent, so the confirmation is printed every time.
echo "database: local (${URL:-unset}) — the hosted project will not be touched"
