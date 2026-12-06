#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REPORT_DIR="${REPORT_DIR:-$ROOT/tests/load/reports}"
BASE_URL="${BASE_URL:-http://127.0.0.1:3001}"
PROFILE_USERNAME="${PROFILE_USERNAME:-loadtest_target}"
DURATION="${DURATION:-2m}"
RAW_JSON="${RAW_JSON:-0}"
CONTINUE_ON_FAIL="${CONTINUE_ON_FAIL:-0}"

RATES=("$@")
if [ "${#RATES[@]}" -eq 0 ]; then
  RATES=(10 50 100)
fi

if ! command -v k6 >/dev/null 2>&1; then
  echo "k6 is not installed. Install it with: brew install k6" >&2
  exit 1
fi

mkdir -p "$REPORT_DIR"

if [ "${KEEP_REPORTS:-0}" != "1" ]; then
  rm -f "$REPORT_DIR"/*-summary.json "$REPORT_DIR"/*-raw.json
fi

for rate in "${RATES[@]}"; do
  echo "==> ${rate} HTTP req/s for ${DURATION} (${PROFILE_USERNAME} @ ${BASE_URL})"

  set +e
  if [ "$RAW_JSON" = "1" ]; then
    BASE_URL="$BASE_URL" \
      PROFILE_USERNAME="$PROFILE_USERNAME" \
      TARGET_RPS="$rate" \
      DURATION="$DURATION" \
      REPORT_DIR="$REPORT_DIR" \
      ALLOW_NON_LOCAL="${ALLOW_NON_LOCAL:-0}" \
      k6 run --out "json=$REPORT_DIR/${rate}rps-raw.json" "$ROOT/tests/load/visitor.js"
  else
    BASE_URL="$BASE_URL" \
      PROFILE_USERNAME="$PROFILE_USERNAME" \
      TARGET_RPS="$rate" \
      DURATION="$DURATION" \
      REPORT_DIR="$REPORT_DIR" \
      ALLOW_NON_LOCAL="${ALLOW_NON_LOCAL:-0}" \
      k6 run "$ROOT/tests/load/visitor.js"
  fi
  status=$?
  set -e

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
