#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REPORT_DIR="${REPORT_DIR:-$ROOT/tests/load/reports}"
BASE_URL="${BASE_URL:-http://127.0.0.1:3001}"
PROFILE_USERNAME="${PROFILE_USERNAME:-loadtest_target}"
PROFILE_USERNAMES="${PROFILE_USERNAMES:-}"
DURATION="${DURATION:-2m}"
RAW_JSON="${RAW_JSON:-0}"
CONTINUE_ON_FAIL="${CONTINUE_ON_FAIL:-0}"
BODY_CHECKS="${BODY_CHECKS:-0}"
MONITOR="${MONITOR:-1}"

RATES=("$@")
if [ "${#RATES[@]}" -eq 0 ]; then
  RATES=(10 50 100)
fi

if ! command -v k6 >/dev/null 2>&1; then
  echo "k6 is not installed. Install it with: brew install k6" >&2
  exit 1
fi

if [ -z "${SUPABASE_DB_URL:-}" ] && [ -f "$ROOT/.env.local" ]; then
  SUPABASE_DB_URL="$(sed -n 's/^SUPABASE_DB_URL=//p' "$ROOT/.env.local" | head -1)"
  export SUPABASE_DB_URL
fi

mkdir -p "$REPORT_DIR"

if [ "${KEEP_REPORTS:-0}" != "1" ]; then
  rm -f "$REPORT_DIR"/*-summary.json "$REPORT_DIR"/*-raw.json "$REPORT_DIR"/*-resources.json
fi

for rate in "${RATES[@]}"; do
  echo "==> ${rate} HTTP req/s for ${DURATION} (${PROFILE_USERNAMES:-$PROFILE_USERNAME} @ ${BASE_URL})"

  monitor_pid=""
  if [ "$MONITOR" != "0" ] && command -v lsof >/dev/null 2>&1; then
    BASE_URL="$BASE_URL" REPORT_DIR="$REPORT_DIR" RATE="$rate" \
      SUPABASE_DB_URL="${SUPABASE_DB_URL:-}" \
      node "$ROOT/tests/load/monitor.mjs" &
    monitor_pid=$!
  fi

  set +e
  if [ "$RAW_JSON" = "1" ]; then
    BASE_URL="$BASE_URL" \
      PROFILE_USERNAME="$PROFILE_USERNAME" \
      PROFILE_USERNAMES="$PROFILE_USERNAMES" \
      BODY_CHECKS="$BODY_CHECKS" \
      TARGET_RPS="$rate" \
      DURATION="$DURATION" \
      REPORT_DIR="$REPORT_DIR" \
      ALLOW_NON_LOCAL="${ALLOW_NON_LOCAL:-0}" \
      k6 run --out "json=$REPORT_DIR/${rate}rps-raw.json" "$ROOT/tests/load/visitor.js"
  else
    BASE_URL="$BASE_URL" \
      PROFILE_USERNAME="$PROFILE_USERNAME" \
      PROFILE_USERNAMES="$PROFILE_USERNAMES" \
      BODY_CHECKS="$BODY_CHECKS" \
      TARGET_RPS="$rate" \
      DURATION="$DURATION" \
      REPORT_DIR="$REPORT_DIR" \
      ALLOW_NON_LOCAL="${ALLOW_NON_LOCAL:-0}" \
      k6 run "$ROOT/tests/load/visitor.js"
  fi
  status=$?
  set -e

  if [ -n "$monitor_pid" ]; then
    kill -TERM "$monitor_pid" 2>/dev/null || true
    wait "$monitor_pid" 2>/dev/null || true
  fi

  if [ "$status" -ne 0 ]; then
    echo "k6 exited ${status} for ${rate} RPS (threshold failure or test error)." >&2
    if [ "$CONTINUE_ON_FAIL" != "1" ]; then
      echo "Stopping before the next rate. Set CONTINUE_ON_FAIL=1 to run the rest." >&2
      node "$ROOT/tests/load/summarize.mjs" "$REPORT_DIR" || true
      exit "$status"
    fi
  fi
done

node "$ROOT/tests/load/summarize.mjs" "$REPORT_DIR"
