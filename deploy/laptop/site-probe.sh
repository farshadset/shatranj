#!/usr/bin/env bash
# Watches chillichess.ir from the laptop — the path a player actually takes.
#
# launchd runs it once a minute (ir.chillichess.site-probe.plist) and every run
# appends one line to ~/Library/Logs/chillichess-site-probe.log:
#
#   ok   code=200 dns=0.24 conn=0.06 tls=0.07 total=0.55
#   DOWN rc=28 code=000 dns=0.00 conn=0.00 tls=0.00 total=15.00 detail=...
#
# The server-side watchdog can only see the machine itself; a failure between
# the user and Arvan (DNS, routing, a blocked edge) shows up here and nowhere
# else. A gap in the log means the laptop slept or was offline.
#
# The knobs exist for the self-test only:
#   PROBE_URL=https://no-such-host.invalid PROBE_LOG=/tmp/probe.log ./site-probe.sh
set -u

URL=${PROBE_URL:-https://chillichess.ir/api/health}
LOG=${PROBE_LOG:-${HOME:-/Users/farshad}/Library/Logs/chillichess-site-probe.log}
MAX_BYTES=10485760

if [ -f "$LOG" ] && [ "$(stat -f%z "$LOG")" -gt "$MAX_BYTES" ]; then
  mv -f "$LOG" "$LOG.1"
fi

err=$(mktemp)
out=$(/usr/bin/curl -o /dev/null -sS --max-time 15 \
  -w '%{http_code} %{time_namelookup} %{time_connect} %{time_appconnect} %{time_total}' \
  "$URL" 2>"$err")
rc=$?
detail=$(tr '\n' ' ' <"$err")
rm -f "$err"

read -r code dns conn tls total <<<"$out"
stamp=$(/bin/date '+%F %T %z')

if [ "$rc" -eq 0 ] && [ "$code" = "200" ]; then
  printf '%s ok code=%s dns=%s conn=%s tls=%s total=%s\n' \
    "$stamp" "$code" "${dns:-?}" "${conn:-?}" "${tls:-?}" "${total:-?}" >>"$LOG"
else
  printf '%s DOWN rc=%s code=%s dns=%s conn=%s tls=%s total=%s\n' \
    "$stamp" "$rc" "${code:-000}" "${dns:-?}" "${conn:-?}" "${tls:-?}" "${total:-?}" >>"$LOG"
  [ -n "$detail" ] && printf '%s detail=%s\n' "$stamp" "$detail" >>"$LOG"
fi

exit 0
