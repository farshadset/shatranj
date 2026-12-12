#!/usr/bin/env bash
# Point this checkout at the local Supabase stack instead of the hosted project.
#
# Every E2E suite writes rooms to a shared database. Against the hosted free-tier
# project that is what took the Data API down for five hours with PGRST002 and pinned
# the CPU at 90%. The local stack runs the same schema (supabase/migrations) on this
# machine, so the tests are the same tests and the hosted project is never touched.
#
# Usage:  scripts/use-local-supabase.sh on    # switch .env.local to localhost
#         scripts/use-local-supabase.sh off   # switch back to the hosted project
#         scripts/use-local-supabase.sh       # show which one is active
set -euo pipefail

cd "$(dirname "$0")/.."

# `supabase status` shells out to the container runtime, and on macOS that binary is
# not on PATH unless the app has been opened at least once. Without it every key
# comes back empty and .env.local is written blank — which fails much later, in the
# tests, as an authentication error that looks nothing like this.
for bin in "/Applications/OrbStack.app/Contents/MacOS/bin" "$HOME/.orbstack/bin" \
           "/Applications/Docker.app/Contents/Resources/bin" "/opt/homebrew/bin"; do
  [ -d "$bin" ] && PATH="$bin:$PATH"
done
export PATH

ENV_FILE=.env.local
BACKUP=.env.local.hosted

local_keys() {
  # `-E`, not `\|`: macOS ships BSD sed, which has no alternation in a basic regex,
  # so the GNU-style pattern matches nothing and every key comes back empty.
  npx supabase status -o env 2>/dev/null \
    | sed -E -n 's/^(SERVICE_ROLE_KEY|ANON_KEY|PUBLISHABLE_KEY)=(.*)$/\1=\2/p' \
    | tr -d '"'
}

case "${1:-}" in
  on)
    [ -f "$BACKUP" ] || cp "$ENV_FILE" "$BACKUP"
    url="$(npx supabase status -o env 2>/dev/null | sed -n 's/^API_URL="\(.*\)"$/\1/p')"
    db="$(npx supabase status -o env 2>/dev/null | sed -n 's/^DB_URL="\(.*\)"$/\1/p')"
    # The player-session cookie is signed with this secret. Without it, local logins
    # succeed but every cookie-guarded write (clubs, discounts) returns NO_SESSION.
    secret="$(sed -n 's/^AUTH_SESSION_SECRET=//p' "$ENV_FILE" 2>/dev/null | head -1)"
    [ -n "$secret" ] || secret="$(openssl rand -hex 32)"
    # The admin panel is closed when this is unset. A local-only value keeps the
    # panel and its tests usable without copying the hosted password onto the
    # laptop; once generated it survives every on/off switch.
    admin="$(sed -n 's/^ADMIN_PASSWORD=//p' "$ENV_FILE" 2>/dev/null | head -1)"
    [ -n "$admin" ] || admin="$(openssl rand -hex 16)"
    {
      echo "SUPABASE_URL=$url"
      echo "NEXT_PUBLIC_SUPABASE_URL=$url"
      echo "SUPABASE_SERVICE_ROLE_KEY=$(local_keys | sed -n 's/^SERVICE_ROLE_KEY=//p')"
      echo "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$(local_keys | sed -n 's/^PUBLISHABLE_KEY=//p')"
      echo "SUPABASE_DB_URL=$db"
      echo "AUTH_SESSION_SECRET=$secret"
      echo "ADMIN_PASSWORD=$admin"
      # Development-only: the clubs API lets a guest act as a shared local
      # profile so club creation can be tried without an account. The code also
      # requires the Supabase URL to be local, and `off` drops the flag.
      echo "ALLOW_GUEST_CLUBS=1"
    } > "$ENV_FILE"
    echo "switched to the local stack at $url"
    echo "hosted values kept in $BACKUP"
    ;;
  off)
    [ -f "$BACKUP" ] || { echo "no $BACKUP to restore"; exit 1; }
    mv "$BACKUP" "$ENV_FILE"
    echo "switched back to the hosted project"
    ;;
  *)
    if rg -q '127\.0\.0\.1:54321' "$ENV_FILE"; then
      echo "active: LOCAL (127.0.0.1:54321)"
    else
      echo "active: HOSTED"
    fi
    ;;
esac
