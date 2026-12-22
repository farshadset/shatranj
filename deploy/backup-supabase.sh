#!/usr/bin/env bash
# Supabase dump (daily by default), age-encrypted offsite copy, and a monthly restore test.
#
# Runs on the Arvan host, not in the web container: it needs the database password and
# a disk that survives the container, and `pg_dump` should not compete with a request
# for the web process. The admin panel only queues rows in `backup_runs`; this script
# claims them, and also creates the scheduled daily/monthly rows itself.
#
# The age private key must never be on this host. Only the public recipient belongs in
# BACKUP_AGE_RECIPIENT; the offsite bucket is therefore useless to anyone who steals
# the server or its credentials.
#
# The Postgres dump covers every table in `public`, but the avatars live in Supabase
# Storage. A full snapshot of that bucket is taken on every run and travels with the
# dump: Storage keeps only the current object, so an overwritten face would otherwise
# be gone from every copy at once.
#
# Install once after the server is set up:
#   ssh root@<ip> 'bash /opt/chillichess/deploy/arvan/install-backup.sh'
#
# Manual run:
#   /opt/chillichess/deploy/backup-supabase.sh
set -Eeuo pipefail
# The dump carries every profile and game: keep new files root-only.
umask 077

ROOT="${CHILLICHESS_ROOT:-/opt/chillichess}"
ENV_FILE="${BACKUP_ENV_FILE:-$ROOT/.env.backup}"

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() { log "error: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root"
[ -r "$ENV_FILE" ] || die "missing $ENV_FILE (copy deploy/arvan/env.backup.example and fill it)"
# Read the operator's settings before applying defaults: setting PG_IMAGE and
# BACKUP_DIR above this line silently ignored BACKUP_PG_IMAGE and BACKUP_DIR.
# shellcheck disable=SC1090
set -a
. "$ENV_FILE"
set +a

PG_IMAGE="${BACKUP_PG_IMAGE:-postgres:17-alpine}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
RESTORE_DAY="${BACKUP_RESTORE_TEST_DAY:-1}"
LOCK_FILE="${BACKUP_LOCK_FILE:-/var/lock/chillichess-backup.lock}"
OFFSITE_REMOTE="${BACKUP_RCLONE_REMOTE:-}"
STORAGE_BUCKET="${BACKUP_STORAGE_BUCKET:-profile-avatars}"
# The web env holds SUPABASE_URL and the service key. Reading them from there keeps
# one source of truth; BACKUP_SUPABASE_* in .env.backup wins when set.
WEB_ENV_FILE="${BACKUP_WEB_ENV_FILE:-$ROOT/.env.production}"
AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
BACKUP_INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
case "$BACKUP_INTERVAL_HOURS" in
  ''|*[!0-9]*) die "BACKUP_INTERVAL_HOURS must be a whole number" ;;
esac
[ "$BACKUP_INTERVAL_HOURS" -gt 0 ] || die "BACKUP_INTERVAL_HOURS must be at least 1"

: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is not set in $ENV_FILE}"
command -v docker >/dev/null || die "docker is not installed"
command -v flock >/dev/null || die "flock is not installed"
command -v sha256sum >/dev/null || die "sha256sum is not installed"
if [ -n "$OFFSITE_REMOTE" ]; then
  [ -n "$AGE_RECIPIENT" ] || die "BACKUP_AGE_RECIPIENT is required when BACKUP_RCLONE_REMOTE is set"
  command -v rclone >/dev/null || die "BACKUP_RCLONE_REMOTE is set but rclone is not installed"
fi
if [ -n "$AGE_RECIPIENT" ]; then
  command -v age >/dev/null || die "BACKUP_AGE_RECIPIENT is set but age is not installed"
fi

exec 9>"$LOCK_FILE"
flock -n 9 || { log "another backup run holds the lock"; exit 0; }

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

web_env_value() {
  [ -r "$WEB_ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$WEB_ENV_FILE" | head -1 | sed -e "s/^['\"]//" -e "s/['\"]$//"
}

psql_db() {
  docker run --rm --network host -i "$PG_IMAGE" \
    psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 "$@"
}

db_value() {
  # -q suppresses the command tag (`INSERT 0 1`) that -t leaves on stdout for a
  # statement with RETURNING; without it the claimed id is followed by that tag and
  # every later `where id = :'id'::uuid` fails.
  psql_db -qAtc "$1"
}

db_exec() {
  local sql="$1"
  shift
  psql_db "$@" -f - <<<"$sql"
}

reap_stale() {
  # A killed script leaves a `running` row behind, and the unique index would then
  # refuse every future daily row for that kind. Two hours is longer than any dump or
  # restore test this script has taken; a row older than that is dead, not busy.
  db_exec "update public.backup_runs
    set status = 'failed',
        finished_at = now(),
        error = coalesce(error, 'stale running row reaped before a new run')
    where status = 'running'
      and started_at < now() - interval '2 hours';" >/dev/null
}

claim_requested() {
  db_value "update public.backup_runs
    set status = 'running', started_at = now()
    where id = (
      select id from public.backup_runs
      where status = 'requested'
      order by requested_at
      limit 1
      for update skip locked
    )
    returning id || '|' || kind;"
}

claim_scheduled() {
  # One dump per BACKUP_INTERVAL_HOURS. The interval is the recovery point
  # objective: at most this much history is lost if the database dies. The
  # default stays 24 hours; a smaller value buys a tighter RPO without the
  # hosted plan's paid point-in-time recovery, at the cost of more dumps.
  db_value "insert into public.backup_runs (kind, status, started_at)
    select 'backup', 'running', now()
    where not exists (
      select 1 from public.backup_runs
      where kind = 'backup'
        and status in ('requested', 'running')
    )
    and not exists (
      select 1 from public.backup_runs
      where kind = 'backup'
        and status = 'succeeded'
        and finished_at >= now() - make_interval(hours => $BACKUP_INTERVAL_HOURS)
    )
    and not exists (
      select 1 from public.backup_runs
      where kind = 'backup'
        and status = 'failed'
        and finished_at >= now() - interval '1 hour'
    )
    returning id || '|' || kind;"
}

claim_monthly_restore() {
  [ "$((10#$(date -u +%d)))" = "$((10#$RESTORE_DAY))" ] || return 0
  db_value "insert into public.backup_runs (kind, status, started_at)
    select 'restore_test', 'running', now()
    where not exists (
      select 1 from public.backup_runs
      where kind = 'restore_test'
        and status in ('requested', 'running')
    )
    and not exists (
      select 1 from public.backup_runs
      where kind = 'restore_test'
        and status = 'succeeded'
        and finished_at >= now() - interval '30 days'
    )
    returning id || '|' || kind;"
}

RUN_ID=""
START_MS=0
CURRENT_STAGE="startup"

record_failure() {
  local message="$1"
  [ -n "$RUN_ID" ] || return 0
  local duration=$(( $(date +%s%3N) - START_MS ))
  db_exec "update public.backup_runs
    set status = 'failed',
        finished_at = now(),
        duration_ms = :duration,
        error = :'error'
    where id = :'id'::uuid;" \
    -v id="$RUN_ID" \
    -v duration="$duration" \
    -v error="$message" || true
}

die() {
  log "error: $*" >&2
  set +e
  record_failure "$*"
  exit 1
}

on_error() {
  local code=$?
  trap - ERR
  set +e
  record_failure "failed at ${CURRENT_STAGE} (exit ${code})"
  log "failed at ${CURRENT_STAGE} (exit ${code})"
  exit "$code"
}
trap on_error ERR

reap_stale

claim="$(claim_requested)"
if [ -z "$claim" ]; then
  claim="$(claim_scheduled)"
fi
if [ -z "$claim" ]; then
  claim="$(claim_monthly_restore)"
fi
if [ -z "$claim" ]; then
  log "nothing to do"
  exit 0
fi

RUN_ID="${claim%%|*}"
KIND="${claim##*|}"
START_MS="$(date +%s%3N)"
log "claimed ${KIND} ${RUN_ID}"

finish_backup() {
  local size="$1" checksum="$2" offsite="$3" games="$4" profiles="$5"
  local encrypted_size="$6" encrypted_checksum="$7" encrypted_file="$8"
  local storage_objects="$9" storage_bytes="${10}" storage_file="${11}"
  local storage_error="${12}"
  local hub_clubs="${13}" hub_members="${14}"
  local duration=$(( $(date +%s%3N) - START_MS ))
  local encrypted="false"
  [ -n "$encrypted_file" ] && encrypted="true"
  db_exec "update public.backup_runs
    set status = 'succeeded',
        finished_at = now(),
        duration_ms = :duration,
        size_bytes = :size,
        checksum_sha256 = :'checksum',
        file_path = :'path',
        offsite = :'offsite',
        error = null,
        details = jsonb_build_object(
          'games', :'games',
          'profiles', :'profiles',
          'club_hub_clubs', nullif(:'hub_clubs', '')::bigint,
          'club_hub_members', nullif(:'hub_members', '')::bigint,
          'encrypted', :'encrypted'::boolean,
          'encrypted_size', :'encrypted_size'::bigint,
          'encrypted_checksum', :'encrypted_checksum',
          'encrypted_file', :'encrypted_file',
          'storage_objects', :'storage_objects'::bigint,
          'storage_size', :'storage_size'::bigint,
          'storage_file', :'storage_file',
          'storage_error', nullif(:'storage_error', '')
        )
    where id = :'id'::uuid;" \
    -v id="$RUN_ID" \
    -v duration="$duration" \
    -v size="$size" \
    -v checksum="$checksum" \
    -v path="$BACKUP_FILE" \
    -v offsite="$offsite" \
    -v games="$games" \
    -v profiles="$profiles" \
    -v hub_clubs="$hub_clubs" \
    -v hub_members="$hub_members" \
    -v encrypted="$encrypted" \
    -v encrypted_size="$encrypted_size" \
    -v encrypted_checksum="$encrypted_checksum" \
    -v encrypted_file="$encrypted_file" \
    -v storage_objects="$storage_objects" \
    -v storage_size="$storage_bytes" \
    -v storage_file="$storage_file" \
    -v storage_error="$storage_error"
}

# Snapshots the avatar bucket. Best effort: a Storage failure must not cost the
# database backup, so it is logged and recorded in the run's details instead of
# aborting. The list API is the only way to enumerate objects, and it needs the
# service key; each object is then downloaded through the same API.
sync_storage() {
  local stamp="$1"
  STORAGE_FILE=""
  STORAGE_OBJECTS=0
  STORAGE_BYTES=0
  STORAGE_ERROR=""
  local url key dir page count name offset=0
  url="${BACKUP_SUPABASE_URL:-$(web_env_value SUPABASE_URL)}"
  key="${BACKUP_SUPABASE_SERVICE_KEY:-$(web_env_value SUPABASE_SERVICE_ROLE_KEY)}"
  if [ -z "$url" ] || [ -z "$key" ]; then
    STORAGE_ERROR="SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not found in $WEB_ENV_FILE"
    log "storage snapshot skipped: $STORAGE_ERROR"
    return 0
  fi
  if ! command -v curl >/dev/null || ! command -v jq >/dev/null; then
    STORAGE_ERROR="curl or jq is not installed"
    log "storage snapshot skipped: $STORAGE_ERROR"
    return 0
  fi

  dir="$BACKUP_DIR/storage-$stamp"
  rm -rf "$dir"
  mkdir -p "$dir"
  # The list API is one level at a time: a directory comes back as an entry with
  # no id and the files under it only when listed with that directory as the
  # prefix. Walk the tree with a queue rather than assuming avatars stay flat.
  local -a prefixes=("")
  local prefix entry kind full
  while [ "${#prefixes[@]}" -gt 0 ]; do
    prefix="${prefixes[0]}"
    prefixes=("${prefixes[@]:1}")
    offset=0
    while :; do
      if ! page="$(curl -fsS --max-time 60 -X POST \
        "$url/storage/v1/object/list/$STORAGE_BUCKET" \
        -H "apikey: $key" -H "Authorization: Bearer $key" \
        -H "Content-Type: application/json" \
        -d "{\"prefix\":\"$prefix\",\"limit\":1000,\"offset\":$offset}")"; then
        STORAGE_ERROR="listing failed at $prefix (offset $offset)"
        break 2
      fi
      count="$(printf '%s' "$page" | jq 'length')"
      [ "$count" -gt 0 ] || break
      while IFS=$'\t' read -r kind entry; do
        [ -n "$entry" ] || continue
        if [ "$kind" = "folder" ]; then
          prefixes+=("$prefix$entry/")
          continue
        fi
        full="$prefix$entry"
        mkdir -p "$dir/$(dirname "$full")"
        if ! curl -fsS --max-time 120 \
          -H "apikey: $key" -H "Authorization: Bearer $key" \
          "$url/storage/v1/object/$STORAGE_BUCKET/$full" -o "$dir/$full"; then
          STORAGE_ERROR="download failed: $full"
          break 3
        fi
      done < <(printf '%s' "$page" | jq -r \
        '.[] | [(if .id == null then "folder" else "file" end), .name] | @tsv')
      offset=$((offset + count))
    done
  done

  if [ -z "$STORAGE_ERROR" ]; then
    STORAGE_OBJECTS="$(find "$dir" -type f | wc -l | tr -d ' ')"
    STORAGE_BYTES="$(du -sk "$dir" | awk '{print $1 * 1024}')"
    if ! tar -C "$dir" -czf "$BACKUP_DIR/chillichess-storage-$stamp.tar.gz" .; then
      STORAGE_ERROR="tar failed"
    fi
  fi
  rm -rf "$dir"
  if [ -n "$STORAGE_ERROR" ]; then
    rm -f "$BACKUP_DIR/chillichess-storage-$stamp.tar.gz"*
    log "storage snapshot failed: $STORAGE_ERROR"
    return 0
  fi

  if [ -n "$AGE_RECIPIENT" ]; then
    if ! age -r "$AGE_RECIPIENT" \
      -o "$BACKUP_DIR/chillichess-storage-$stamp.tar.gz.age" \
      "$BACKUP_DIR/chillichess-storage-$stamp.tar.gz"; then
      STORAGE_ERROR="encrypt failed"
    else
      rm -f "$BACKUP_DIR/chillichess-storage-$stamp.tar.gz"
    fi
  fi
  if [ -n "$STORAGE_ERROR" ]; then
    rm -f "$BACKUP_DIR/chillichess-storage-$stamp.tar.gz"*
    log "storage snapshot failed: $STORAGE_ERROR"
    return 0
  fi
  if [ -n "$AGE_RECIPIENT" ]; then
    STORAGE_FILE="$BACKUP_DIR/chillichess-storage-$stamp.tar.gz.age"
  else
    STORAGE_FILE="$BACKUP_DIR/chillichess-storage-$stamp.tar.gz"
  fi
  log "storage snapshot: ${STORAGE_OBJECTS} objects, ${STORAGE_BYTES} bytes"
}

run_backup() {
  local stamp name size checksum offsite games profiles
  local hub_clubs="" hub_members="" hub_log=""
  local encrypted_size=0 encrypted_checksum="" encrypted_file=""
  STORAGE_FILE=""
  STORAGE_OBJECTS=0
  STORAGE_BYTES=0
  STORAGE_ERROR=""
  local year month day remote_root remote_path archive_name
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  year="${stamp:0:4}"
  month="${stamp:4:2}"
  day="${stamp:6:2}"
  name="chillichess-${stamp}.dump"
  BACKUP_FILE="$BACKUP_DIR/$name"
  ENCRYPTED_FILE=""

  CURRENT_STAGE="dump"
  log "dumping $name"
  docker run --rm --network host -v "$BACKUP_DIR:/backups" "$PG_IMAGE" \
    pg_dump "$SUPABASE_DB_URL" \
    --format=custom \
    --compress=9 \
    --no-owner \
    --no-privileges \
    --schema=public \
    --file="/backups/$name"

  CURRENT_STAGE="verify dump"
  docker run --rm -v "$BACKUP_DIR:/backups:ro" "$PG_IMAGE" \
    pg_restore --list "/backups/$name" >/dev/null

  CURRENT_STAGE="measure"
  size="$(stat -c%s "$BACKUP_FILE")"
  checksum="$(sha256sum "$BACKUP_FILE" | awk '{print $1}')"
  games="$(db_value "select count(*) from public.games;")"
  profiles="$(db_value "select count(*) from public.profiles;")"
  # The club hub migrations ship separately from this script, so these tables
  # do not exist on every deployment yet. When they do, their counts travel in
  # details so the monthly restore test proves they came back as well.
  if [ "$(db_value "select to_regclass('public.club_hub_clubs') is not null;")" = "t" ]; then
    hub_clubs="$(db_value "select count(*) from public.club_hub_clubs;")"
  fi
  if [ "$(db_value "select to_regclass('public.club_hub_members') is not null;")" = "t" ]; then
    hub_members="$(db_value "select count(*) from public.club_hub_members;")"
  fi
  if [ -n "$hub_clubs" ]; then
    hub_log=", club_hub_clubs=${hub_clubs}, club_hub_members=${hub_members}"
  fi

  if [ -n "$AGE_RECIPIENT" ]; then
    CURRENT_STAGE="encrypt"
    ENCRYPTED_FILE="${BACKUP_FILE}.age"
    age -r "$AGE_RECIPIENT" -o "$ENCRYPTED_FILE" "$BACKUP_FILE"
    chmod 600 "$ENCRYPTED_FILE"
    head -c 21 "$ENCRYPTED_FILE" | grep -q '^age-encryption.org/v1' \
      || die "age did not produce a valid header"
    encrypted_size="$(stat -c%s "$ENCRYPTED_FILE")"
    encrypted_checksum="$(sha256sum "$ENCRYPTED_FILE" | awk '{print $1}')"
    encrypted_file="$ENCRYPTED_FILE"
    log "encrypted ${name}.age (${encrypted_size} bytes)"
  fi

  CURRENT_STAGE="storage snapshot"
  sync_storage "$stamp"

  CURRENT_STAGE="offsite copy"
  offsite="none"
  if [ -n "$OFFSITE_REMOTE" ]; then
    [ -n "$encrypted_file" ] || die "refusing to upload an unencrypted dump"
    remote_root="${OFFSITE_REMOTE%/}"
    archive_name="$(basename "$ENCRYPTED_FILE")"
    remote_path="${remote_root}/daily/${year}/${month}/${day}/${archive_name}"
    # One function for both archives: the storage snapshot follows the dump into
    # the daily prefix (and the monthly/yearly ones), so the bucket's lifecycle
    # rules cover it too.
    upload() {
      local source="$1" name
      name="$(basename "$source")"
      rclone copyto "$source" "${remote_root}/daily/${year}/${month}/${day}/${name}"
      if [ "$day" = "01" ]; then
        rclone copyto "$source" "${remote_root}/monthly/${year}/${month}/${name}"
      fi
      if [ "$month" = "01" ] && [ "$day" = "01" ]; then
        rclone copyto "$source" "${remote_root}/yearly/${year}/${name}"
      fi
    }
    upload "$ENCRYPTED_FILE"
    offsite="rclone:${remote_path}"
    if [ -n "$STORAGE_FILE" ]; then
      [ -n "$AGE_RECIPIENT" ] || die "refusing to upload an unencrypted storage snapshot"
      upload "$STORAGE_FILE"
    fi
  elif [ -n "${BACKUP_OFFSITE_RSYNC:-}" ]; then
    command -v rsync >/dev/null || die "BACKUP_OFFSITE_RSYNC is set but rsync is not installed"
    rsync -az --partial "${encrypted_file:-$BACKUP_FILE}" "$BACKUP_OFFSITE_RSYNC"
    if [ -n "$STORAGE_FILE" ]; then
      rsync -az --partial "$STORAGE_FILE" "$BACKUP_OFFSITE_RSYNC"
    fi
    offsite="rsync:${BACKUP_OFFSITE_RSYNC}"
  fi

  CURRENT_STAGE="record"
  finish_backup "$size" "$checksum" "$offsite" "$games" "$profiles" \
    "$encrypted_size" "$encrypted_checksum" "$encrypted_file" \
    "$STORAGE_OBJECTS" "$STORAGE_BYTES" "$STORAGE_FILE" "$STORAGE_ERROR" \
    "$hub_clubs" "$hub_members"

  CURRENT_STAGE="retention"
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name 'chillichess-*.dump' -o -name 'chillichess-*.dump.age' \
       -o -name 'chillichess-storage-*.tar.gz' -o -name 'chillichess-storage-*.tar.gz.age' \) \
    -mtime +"$RETENTION_DAYS" -delete

  log "backup ok: $name (${size} bytes, games=${games}, profiles=${profiles}${hub_log}, offsite=${offsite})"
}

run_restore_test() {
  local source source_id source_path expected_games expected_profiles
  local expected_hub_clubs expected_hub_members
  local name container restored_games restored_profiles duration
  local restored_hub_clubs="" restored_hub_members="" hub_log=""

  CURRENT_STAGE="find backup"
  source="$(db_value "select id || '|' || file_path || '|' ||
      coalesce(details->>'games', '') || '|' ||
      coalesce(details->>'profiles', '') || '|' ||
      coalesce(details->>'club_hub_clubs', '') || '|' ||
      coalesce(details->>'club_hub_members', '')
    from public.backup_runs
    where kind = 'backup'
      and status = 'succeeded'
      and file_path is not null
    order by finished_at desc
    limit 1;")"
  [ -n "$source" ] || die "no successful backup to restore"
  IFS='|' read -r source_id source_path expected_games expected_profiles \
    expected_hub_clubs expected_hub_members <<<"$source"
  [ -f "$source_path" ] || die "backup file is missing: $source_path"
  name="$(basename "$source_path")"

  container="chillichess-restore-$$"
  cleanup_restore() { docker rm -f "$container" >/dev/null 2>&1 || true; }
  trap cleanup_restore EXIT

  CURRENT_STAGE="start postgres"
  docker run --rm -d --name "$container" \
    -e POSTGRES_PASSWORD=restore-test \
    -v "$BACKUP_DIR:/backups:ro" \
    "$PG_IMAGE" >/dev/null

  local ready=0
  for _ in $(seq 1 30); do
    if docker exec "$container" pg_isready -U postgres >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 2
  done
  [ "$ready" = "1" ] || die "temporary postgres did not start"

  CURRENT_STAGE="prepare restore"
  docker exec "$container" createdb -U postgres restore_test
  # `createdb` makes a default `public` schema, and the dump also contains
  # `CREATE SCHEMA public`; pg_restore then fails on the duplicate before it creates
  # a single table. Dropping the empty default leaves the dump to create it.
  #
  # The dump carries profiles.auth_user_id -> auth.users. The temporary database is
  # plain Postgres, so the referenced table has to exist in the database being
  # restored into, even though the auth rows themselves are outside this public-only
  # backup. Creating it in `postgres` instead was a real bug: pg_restore targets
  # `restore_test`, and the foreign key failed there.
  docker exec "$container" psql -U postgres -d restore_test -v ON_ERROR_STOP=1 -c \
    "drop schema public cascade; create schema auth; create table auth.users (id uuid primary key);" \
    >/dev/null

  CURRENT_STAGE="restore"
  # No --clean: `restore_test` was just created, and `--clean` on an empty database
  # fails before the first table exists (it tries to drop triggers on tables it has
  # not created yet). The real restore path drops into a database that already has
  # the schema and can use --clean.
  docker exec "$container" pg_restore \
    -U postgres \
    -d restore_test \
    --no-owner \
    --no-privileges \
    --no-comments \
    --disable-triggers \
    --exit-on-error \
    "/backups/$name"

  CURRENT_STAGE="verify restored rows"
  restored_games="$(docker exec "$container" psql -U postgres -d restore_test -Atc \
    "select count(*) from public.games;")"
  restored_profiles="$(docker exec "$container" psql -U postgres -d restore_test -Atc \
    "select count(*) from public.profiles;")"
  if [ "$(docker exec "$container" psql -U postgres -d restore_test -Atc \
    "select to_regclass('public.club_hub_clubs') is not null;")" = "t" ]; then
    restored_hub_clubs="$(docker exec "$container" psql -U postgres -d restore_test -Atc \
      "select count(*) from public.club_hub_clubs;")"
  fi
  if [ "$(docker exec "$container" psql -U postgres -d restore_test -Atc \
    "select to_regclass('public.club_hub_members') is not null;")" = "t" ]; then
    restored_hub_members="$(docker exec "$container" psql -U postgres -d restore_test -Atc \
      "select count(*) from public.club_hub_members;")"
  fi

  if [ -n "$expected_games" ] && [ "$expected_games" != "$restored_games" ]; then
    die "games count mismatch: backup says $expected_games, restored $restored_games"
  fi
  if [ -n "$expected_profiles" ] && [ "$expected_profiles" != "$restored_profiles" ]; then
    die "profiles count mismatch: backup says $expected_profiles, restored $restored_profiles"
  fi
  if [ -n "$expected_hub_clubs" ] && [ "$expected_hub_clubs" != "$restored_hub_clubs" ]; then
    die "club_hub_clubs count mismatch: backup says $expected_hub_clubs, restored $restored_hub_clubs"
  fi
  if [ -n "$expected_hub_members" ] && [ "$expected_hub_members" != "$restored_hub_members" ]; then
    die "club_hub_members count mismatch: backup says $expected_hub_members, restored $restored_hub_members"
  fi
  if [ -n "$restored_hub_clubs" ]; then
    hub_log=" club_hub_clubs=$restored_hub_clubs club_hub_members=$restored_hub_members"
  fi

  duration=$(( $(date +%s%3N) - START_MS ))
  CURRENT_STAGE="record"
  db_exec "update public.backup_runs
    set status = 'succeeded',
        finished_at = now(),
        duration_ms = :duration,
        size_bytes = (select size_bytes from public.backup_runs where id = :'source_id'::uuid),
        file_path = :'path',
        source_run_id = :'source_id'::uuid,
        error = null,
        details = jsonb_build_object(
          'games', :'games',
          'profiles', :'profiles',
          'expected_games', :'expected_games',
          'expected_profiles', :'expected_profiles',
          'club_hub_clubs', nullif(:'hub_clubs', '')::bigint,
          'club_hub_members', nullif(:'hub_members', '')::bigint,
          'expected_club_hub_clubs', nullif(:'expected_hub_clubs', '')::bigint,
          'expected_club_hub_members', nullif(:'expected_hub_members', '')::bigint
        )
    where id = :'id'::uuid;" \
    -v id="$RUN_ID" \
    -v source_id="$source_id" \
    -v duration="$duration" \
    -v path="$source_path" \
    -v games="$restored_games" \
    -v profiles="$restored_profiles" \
    -v hub_clubs="$restored_hub_clubs" \
    -v hub_members="$restored_hub_members" \
    -v expected_games="$expected_games" \
    -v expected_profiles="$expected_profiles" \
    -v expected_hub_clubs="$expected_hub_clubs" \
    -v expected_hub_members="$expected_hub_members"

  cleanup_restore
  trap - EXIT
  log "restore test ok: games=$restored_games profiles=$restored_profiles${hub_log}"
}

case "$KIND" in
  backup) run_backup ;;
  restore_test) run_restore_test ;;
  *) die "unknown backup kind: $KIND" ;;
esac
