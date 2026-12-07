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
          'encrypted', :'encrypted'::boolean,
          'encrypted_size', :'encrypted_size'::bigint,
          'encrypted_checksum', :'encrypted_checksum',
          'encrypted_file', :'encrypted_file'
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
    -v encrypted="$encrypted" \
    -v encrypted_size="$encrypted_size" \
    -v encrypted_checksum="$encrypted_checksum" \
    -v encrypted_file="$encrypted_file"
}

run_backup() {
  local stamp name size checksum offsite games profiles
  local encrypted_size=0 encrypted_checksum="" encrypted_file=""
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

  CURRENT_STAGE="offsite copy"
  offsite="none"
  if [ -n "$OFFSITE_REMOTE" ]; then
    [ -n "$encrypted_file" ] || die "refusing to upload an unencrypted dump"
    remote_root="${OFFSITE_REMOTE%/}"
    archive_name="$(basename "$ENCRYPTED_FILE")"
    remote_path="${remote_root}/daily/${year}/${month}/${day}/${archive_name}"
    rclone copyto "$ENCRYPTED_FILE" "$remote_path"
    offsite="rclone:${remote_path}"
    if [ "$day" = "01" ]; then
      rclone copyto "$ENCRYPTED_FILE" \
        "${remote_root}/monthly/${year}/${month}/${archive_name}"
    fi
    if [ "$month" = "01" ] && [ "$day" = "01" ]; then
      rclone copyto "$ENCRYPTED_FILE" \
        "${remote_root}/yearly/${year}/${archive_name}"
    fi
  elif [ -n "${BACKUP_OFFSITE_RSYNC:-}" ]; then
    command -v rsync >/dev/null || die "BACKUP_OFFSITE_RSYNC is set but rsync is not installed"
    rsync -az --partial "${encrypted_file:-$BACKUP_FILE}" "$BACKUP_OFFSITE_RSYNC"
    offsite="rsync:${BACKUP_OFFSITE_RSYNC}"
  fi

  CURRENT_STAGE="record"
  finish_backup "$size" "$checksum" "$offsite" "$games" "$profiles" \
    "$encrypted_size" "$encrypted_checksum" "$encrypted_file"

  CURRENT_STAGE="retention"
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name 'chillichess-*.dump' -o -name 'chillichess-*.dump.age' \) \
    -mtime +"$RETENTION_DAYS" -delete

  log "backup ok: $name (${size} bytes, games=${games}, profiles=${profiles}, offsite=${offsite})"
}

run_restore_test() {
  local source source_id source_path expected_games expected_profiles
  local name container restored_games restored_profiles duration

  CURRENT_STAGE="find backup"
  source="$(db_value "select id || '|' || file_path || '|' ||
      coalesce(details->>'games', '') || '|' ||
      coalesce(details->>'profiles', '')
    from public.backup_runs
    where kind = 'backup'
      and status = 'succeeded'
      and file_path is not null
    order by finished_at desc
    limit 1;")"
  [ -n "$source" ] || die "no successful backup to restore"
  IFS='|' read -r source_id source_path expected_games expected_profiles <<<"$source"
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

  if [ -n "$expected_games" ] && [ "$expected_games" != "$restored_games" ]; then
    die "games count mismatch: backup says $expected_games, restored $restored_games"
  fi
  if [ -n "$expected_profiles" ] && [ "$expected_profiles" != "$restored_profiles" ]; then
    die "profiles count mismatch: backup says $expected_profiles, restored $restored_profiles"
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
          'expected_profiles', :'expected_profiles'
        )
    where id = :'id'::uuid;" \
    -v id="$RUN_ID" \
    -v source_id="$source_id" \
    -v duration="$duration" \
    -v path="$source_path" \
    -v games="$restored_games" \
    -v profiles="$restored_profiles" \
    -v expected_games="$expected_games" \
    -v expected_profiles="$expected_profiles"

  cleanup_restore
  trap - EXIT
  log "restore test ok: games=$restored_games profiles=$restored_profiles"
}

case "$KIND" in
  backup) run_backup ;;
  restore_test) run_restore_test ;;
  *) die "unknown backup kind: $KIND" ;;
esac
