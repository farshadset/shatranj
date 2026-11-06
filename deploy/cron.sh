#!/bin/sh
# Scheduled jobs for a self-hosted deployment, in place of Vercel's `crons`.
#
#   analyse  every 15 minutes   drains a small batch of the anti-cheat queue
#   prune    every 6 hours      closes games that ran out of time or were abandoned
#
# Vercel Hobby could only run these once a day, which is why `vercel.json` has them at
# 03:00 and 04:17. Off Vercel there is no such limit, and a queue drained every quarter
# of an hour means a cheat warning reaches the player while the game is still fresh.
#
# A failed call is logged and retried on the next tick; it never stops the loop.
set -u

: "${CRON_SECRET:?CRON_SECRET is not set}"
: "${TARGET:?TARGET is not set}"

call() {
  name="$1"; path="$2"
  code=$(curl -sS -o /tmp/out -w '%{http_code}' --max-time 330 \
    -H "Authorization: Bearer ${CRON_SECRET}" "${TARGET}${path}" 2>/tmp/err) || true
  echo "$(date -u +%FT%TZ) ${name} -> ${code:-000} $(head -c 300 /tmp/out 2>/dev/null) $(head -c 200 /tmp/err 2>/dev/null)"
}

# Let the web container finish starting before the first call.
sleep 20
tick=0
while true; do
  call analyse /api/chess/analyse
  # 24 ticks of 15 minutes is six hours.
  if [ $((tick % 24)) -eq 0 ]; then
    call prune /api/chess/prune
  fi
  tick=$((tick + 1))
  sleep 900
done
