#!/bin/sh
# Scheduled jobs for a self-hosted deployment, in place of Vercel's `crons`.
#
#   analyse  every 15 minutes   drains a small batch of the anti-cheat queue
#   prune    every 6 hours      closes games that ran out of time or were abandoned
#   classroom every 15 minutes  closes classes whose coach has been gone a while
#   imports  every minute       queues due daily catch-ups, then runs one import
#
# Vercel Hobby could only run these once a day, which is why `vercel.json` has them at
# 03:00 and 04:17. Off Vercel there is no such limit, and a queue drained every quarter
# of an hour means a cheat warning reaches the player while the game is still fresh.
#
# The import worker is separate because an import can take longer than the interval the
# other ticks keep: its request is one long read-and-write, and running it on the
# 15-minute clock would delay analyse and prune behind it. A request cut off by its
# timeout leaves the job `running`; the next claim closes it as stale.
#
# A failed call is logged and retried on the next tick; it never stops the loop.
set -u

: "${CRON_SECRET:?CRON_SECRET is not set}"
: "${TARGET:?TARGET is not set}"

call() {
  name="$1"; path="$2"; limit="${3:-330}"
  code=$(curl -sS -o "/tmp/out.${name}" -w '%{http_code}' --max-time "${limit}" \
    -H "Authorization: Bearer ${CRON_SECRET}" "${TARGET}${path}" 2>"/tmp/err.${name}") || true
  echo "$(date -u +%FT%TZ) ${name} -> ${code:-000} $(head -c 300 "/tmp/out.${name}" 2>/dev/null) $(head -c 200 "/tmp/err.${name}" 2>/dev/null)"
}

# The import worker answers a POST and works through the queued jobs, so it gets a
# long timeout of its own instead of borrowing the ticks' five minutes.
dispatch_import() {
  code=$(curl -sS -o /tmp/out.imports -w '%{http_code}' --max-time 1750 \
    -X POST -H "Authorization: Bearer ${CRON_SECRET}" "${TARGET}/api/sync/jobs" \
    2>/tmp/err.imports) || true
  echo "$(date -u +%FT%TZ) imports -> ${code:-000} $(head -c 300 /tmp/out.imports 2>/dev/null) $(head -c 200 /tmp/err.imports 2>/dev/null)"
}

# Let the web container finish starting before the first call.
sleep 20
(
  while true; do
    dispatch_import
    sleep 60
  done
) &
tick=0
while true; do
  call analyse /api/chess/analyse
  # A classroom holds a long-poll per student and has no result to preserve, so it
  # is reclaimed on the small tick instead of waiting for the six-hourly game sweep.
  call classroom /api/classroom/prune
  # 24 ticks of 15 minutes is six hours.
  if [ $((tick % 24)) -eq 0 ]; then
    call prune /api/chess/prune
  fi
  tick=$((tick + 1))
  sleep 900
done
