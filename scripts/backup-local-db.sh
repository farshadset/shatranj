#!/usr/bin/env bash
# Full local Supabase dump, verified by restoring it into a scratch database.
#
# The hosted project has its own encrypted offsite backup (deploy/backup-supabase.sh).
# This is the laptop's local stack only, because `db:local:reset` and a mistaken
# restore have wiped local test data before. It keeps the last dumps in
# ~/chillichess-backups-local (override with LOCAL_BACKUP_DIR), mode 600.
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=.env.local
[ -r "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }

env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | head -1 | tr -d '"'
}

SUPABASE_URL="$(env_value SUPABASE_URL)"
SUPABASE_DB_URL="$(env_value SUPABASE_DB_URL)"
[ -n "$SUPABASE_URL" ] || { echo "SUPABASE_URL missing from $ENV_FILE" >&2; exit 1; }
[ -n "$SUPABASE_DB_URL" ] || { echo "SUPABASE_DB_URL missing from $ENV_FILE" >&2; exit 1; }

api_host="${SUPABASE_URL#*://}"
api_host="${api_host%%/*}"
case "$api_host" in
  127.0.0.1|127.0.0.1:*|localhost|localhost:*|\[::1\]|\[::1\]:*) ;;
  *)
    echo "refusing to back up: SUPABASE_URL is $SUPABASE_URL, not the local stack." >&2
    exit 1
    ;;
esac

db_host="${SUPABASE_DB_URL#*://}"
db_host="${db_host##*@}"
db_host="${db_host%%/*}"
db_host="${db_host%%:*}"
case "$db_host" in
  127.0.0.1|localhost|::1|\[::1\]) ;;
  *)
    echo "refusing to back up: SUPABASE_DB_URL points at $db_host, not the local database." >&2
    exit 1
    ;;
esac

BACKUP_DIR="${LOCAL_BACKUP_DIR:-$HOME/chillichess-backups-local}"
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/chillichess-local-${stamp}.dump"
temp_db="chillichess_verify_$$_$(date +%s)"
temp_url="$(printf '%s' "$SUPABASE_DB_URL" | sed "s#/[^/]*\$#/$temp_db#")"

count_rows() {
  local url="$1" table="$2"
  if [ "$(psql "$url" -XAtc "select to_regclass('public.$table') is not null;")" != "t" ]; then
    echo "absent"
    return
  fi
  psql "$url" -XAtc "select count(*) from public.$table;"
}

cleanup() {
  psql "$SUPABASE_DB_URL" -Xq -v ON_ERROR_STOP=0 \
    -c "drop database if exists \"$temp_db\" with (force);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "dumping local database to $file"
pg_dump "$SUPABASE_DB_URL" \
  --format=custom \
  --compress=9 \
  --no-owner \
  --no-privileges \
  --schema=public \
  --file="$file"
chmod 600 "$file"
pg_restore --list "$file" >/dev/null

psql "$SUPABASE_DB_URL" -X -v ON_ERROR_STOP=1 -q \
  -c "create database \"$temp_db\";"
psql "$temp_url" -X -v ON_ERROR_STOP=1 -q \
  -c "drop schema public cascade; create schema auth; create table auth.users (id uuid primary key);" >/dev/null
pg_restore \
  -d "$temp_url" \
  --no-owner \
  --no-privileges \
  --no-comments \
  --disable-triggers \
  --exit-on-error \
  "$file"

summary=""
for table in games profiles club_hub_clubs club_hub_members; do
  source_count="$(count_rows "$SUPABASE_DB_URL" "$table")"
  restored_count="$(count_rows "$temp_url" "$table")"
  if [ "$source_count" != "$restored_count" ]; then
    echo "restore verification failed for $table: source=$source_count restored=$restored_count" >&2
    exit 1
  fi
  summary="${summary}${summary:+ }${table}=${restored_count}"
done

if command -v sha256sum >/dev/null; then
  checksum="$(sha256sum "$file" | awk '{print $1}')"
else
  checksum="$(shasum -a 256 "$file" | awk '{print $1}')"
fi
size="$(wc -c <"$file" | tr -d ' ')"
ln -sfn "$(basename "$file")" "$BACKUP_DIR/latest.dump"

echo "local backup ok: $file"
echo "size=${size} bytes sha256=${checksum}"
echo "restore verified: ${summary}"
