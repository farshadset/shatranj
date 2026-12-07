#!/usr/bin/env bash
set -euo pipefail

DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"

case "$DB_URL" in
  *127.0.0.1*|*localhost*|*\[::1\]*) ;;
  *)
    echo "Refusing to seed a non-local database: $DB_URL" >&2
    exit 1
    ;;
esac

if ! command -v psql >/dev/null 2>&1; then
  echo "psql is required (brew install postgresql or use the Supabase CLI's psql)." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$SCRIPT_DIR/seed-profile.sql"

PROFILE_LIST="loadtest_target"
for i in $(seq 2 24); do
  PROFILE_LIST="$PROFILE_LIST,loadtest_target_$i"
done
echo ""
echo "seeded 24 profiles."
echo "Run with: PROFILE_USERNAMES='$PROFILE_LIST' ./tests/load/run.sh"
